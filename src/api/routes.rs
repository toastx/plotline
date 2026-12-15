//! HTTP routes, the internal-key gate and shared state.

use std::{net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    Router,
    extract::{ConnectInfo, Request, State},
    http::{
        HeaderValue, Method,
        header::{AUTHORIZATION, CONTENT_TYPE, RETRY_AFTER},
    },
    middleware::{self, Next},
    response::Response,
    routing::{get, post},
};
use moka::future::Cache;
use sqlx::PgPool;
use subtle::ConstantTimeEq;
use tower_http::{compression::CompressionLayer, cors::CorsLayer};

use crate::{
    api::{
        coingecko::CoinGecko,
        llm::Llm,
        news,
        preview::{self, Limiter},
        prices, stats,
    },
    auth::{self, Jwks},
    charts::handlers,
    config::Config,
    error::AppError,
    types::ChartData,
};

/// Shared handler state.
#[derive(Clone)]
pub struct AppState {
    pub config: Arc<Config>,
    pub cg: CoinGecko,
    pub db: Option<PgPool>,
    pub auth: Jwks,
    pub llm: Option<Llm>,
    pub limiter: Limiter,
    /// Random per process; keeps anonymous log tags unlinkable across restarts.
    pub anon_salt: Arc<str>,
    pub data: Cache<String, Arc<ChartData>>,
    /// Held while prices are fetched: one CoinGecko call per stale window, and ticks never overlap.
    pub price_flight: Arc<tokio::sync::Mutex<()>>,
}

impl AppState {
    pub fn new(config: Config, cg: CoinGecko, db: Option<PgPool>) -> anyhow::Result<Self> {
        Ok(Self {
            auth: Jwks::new(config.supabase_url.as_deref())?,
            llm: config.llm.as_ref().map(Llm::new).transpose()?,
            limiter: Limiter::new(),
            anon_salt: nanoid::nanoid!(16).into(),
            db,
            config: Arc::new(config),
            cg,
            data: Cache::builder()
                .max_capacity(1_000)
                .time_to_live(Duration::from_secs(60))
                .build(),
            price_flight: Arc::default(),
        })
    }

    /// The database, or 503 when `DATABASE_URL` is not configured.
    pub fn pool(&self) -> Result<&PgPool, AppError> {
        self.db
            .as_ref()
            .ok_or_else(|| AppError::UpstreamUnavailable("database is not configured".into()))
    }
}

/// `/healthz`, internal routes (no CORS) and browser routes (CORS for `PUBLIC_WEB_URL` only).
pub fn router(state: AppState) -> anyhow::Result<Router> {
    let cors = CorsLayer::new()
        .allow_origin(HeaderValue::from_str(&state.config.public_web_url)?)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([AUTHORIZATION, CONTENT_TYPE])
        .expose_headers([RETRY_AFTER])
        .max_age(Duration::from_secs(3_600));
    let internal = Router::new()
        .route("/internal/charts/{id}", get(handlers::internal_chart))
        .route("/internal/charts/{id}/data", get(handlers::internal_chart_data))
        .route_layer(middleware::from_fn_with_state(state.clone(), internal_gate));
    // CORS sits outside the gate so preflights (which carry no token) are answered first.
    // Free without an account: a valid token is a user, no token is an anonymous visitor
    // (rate limited per IP), a bad token is 401.
    let open = Router::new()
        .route("/v1/charts/preview", post(preview::preview))
        .route("/v1/charts/stats", post(stats::stats))
        .route("/v1/charts/news", post(news::news))
        .route("/v1/tokens/search", get(preview::token_search))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::optional_session_gate,
        ));
    let session = Router::new()
        .route("/v1/charts", post(handlers::create).get(handlers::list))
        .route("/v1/me", get(handlers::me))
        .route_layer(middleware::from_fn_with_state(state.clone(), auth::session_gate));
    let public = Router::new().route("/v1/prices", get(prices::prices));
    Ok(Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .merge(internal)
        .merge(open.merge(session).merge(public).layer(cors))
        .layer(CompressionLayer::new()) // a year of hourly candles is ~1 MB of JSON; gzip/br cut it ~5x
        .with_state(state))
}

/// Internal gate: `X-Internal-Key` must match either configured key (constant-time).
async fn internal_gate(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Result<Response, AppError> {
    let route = req.uri().path().to_owned();
    let presented = req.headers().get("x-internal-key").map(|v| v.as_bytes());
    let Some(presented) = presented else {
        tracing::warn!(%addr, route, "internal route without key");
        return Err(if req.headers().contains_key(AUTHORIZATION) {
            AppError::Forbidden
        } else {
            AppError::Unauthorized
        });
    };
    let cfg = &state.config;
    let next_ok = cfg
        .internal_api_key_next
        .as_deref()
        .map_or(0, |k| presented.ct_eq(k.as_bytes()).unwrap_u8());
    if (presented.ct_eq(cfg.internal_api_key.as_bytes()).unwrap_u8() | next_ok) != 1 {
        tracing::warn!(%addr, route, "internal route with bad key");
        return Err(AppError::Unauthorized);
    }
    tracing::Span::current().record("caller", "internal:web");
    Ok(next.run(req).await)
}

#[cfg(test)]
mod tests {
    use reqwest::{Client, Method};
    use serde_json::{Value, json};

    use crate::testutil::{BONK, DEV_USER, WALLET, reset_db, spawn_app, state_tweaked, state_with, test_state};

    const DEV: &str = "Bearer dev";
    const KEY: (&str, &str) = ("x-internal-key", "internal-secret");

    async fn app() -> (String, Client) {
        (spawn_app(test_state(true).await).await, Client::new())
    }

    async fn json_of(res: reqwest::Response) -> (u16, Value) {
        (res.status().as_u16(), res.json().await.unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn gates_return_401_and_403() {
        let (base, http) = app().await;
        let status = |m: Method, path: &str, hdr: Option<(&str, &str)>| {
            let mut r = http.request(m, format!("{base}{path}"));
            if let Some((k, v)) = hdr {
                r = r.header(k, v);
            }
            async move { r.send().await.expect("send").status() }
        };
        assert_eq!(status(Method::GET, "/healthz", None).await, 200);
        // session routes
        assert_eq!(status(Method::GET, "/v1/me", None).await, 401);
        assert_eq!(status(Method::GET, "/v1/me", Some(KEY)).await, 403);
        // no JWKS configured: a real-looking token is a 503, not a pass
        let abc = Some(("authorization", "Bearer abc"));
        assert_eq!(status(Method::GET, "/v1/me", abc).await, 503);
        // internal routes
        assert_eq!(status(Method::GET, "/internal/charts/demo", None).await, 401);
        let bad = Some(("x-internal-key", "nope"));
        assert_eq!(status(Method::GET, "/internal/charts/demo", bad).await, 401);
        let bearer = Some(("authorization", DEV));
        assert_eq!(status(Method::GET, "/internal/charts/demo", bearer).await, 403);
        for key in ["internal-secret", "internal-next"] {
            let hdr = Some(("x-internal-key", key));
            assert_eq!(status(Method::GET, "/internal/charts/demo", hdr).await, 200);
        }
    }

    #[tokio::test]
    async fn cors_applies_to_session_routes_only() {
        let (base, http) = app().await;
        let preflight = |path: &str, origin: &str| {
            http.request(Method::OPTIONS, format!("{base}{path}"))
                .header("origin", origin)
                .header("access-control-request-method", "POST")
                .header("access-control-request-headers", "authorization,content-type")
                .send()
        };
        let ok = preflight("/v1/charts", "https://plotline.test")
            .await
            .expect("preflight");
        assert!(ok.status().is_success());
        assert_eq!(ok.headers()["access-control-allow-origin"], "https://plotline.test");
        let allowed = ok.headers()["access-control-allow-headers"].to_str().expect("str");
        assert!(allowed.contains("authorization") && allowed.contains("content-type"));
        // Every response from a session route carries the header, errors included, or the
        // browser hides the JSON error from the UI.
        let origin = "https://plotline.test";
        let cors = |res: &reqwest::Response| {
            res.headers()
                .get("access-control-allow-origin")
                .map(|v| v.to_str().expect("str").to_owned())
        };
        let denied = http
            .get(format!("{base}/v1/me"))
            .header("origin", origin)
            .send()
            .await
            .expect("me");
        assert_eq!(denied.status(), 401);
        assert_eq!(cors(&denied).as_deref(), Some(origin));
        assert_eq!(denied.headers()["content-type"], "application/json");
        let forbidden = http
            .get(format!("{base}/v1/me"))
            .header("origin", origin)
            .header(KEY.0, KEY.1)
            .send()
            .await
            .expect("me");
        assert_eq!(
            (forbidden.status().as_u16(), cors(&forbidden).as_deref()),
            (403, Some(origin))
        );
        let unavailable = http
            .get(format!("{base}/v1/me"))
            .header("origin", origin)
            .header("authorization", DEV)
            .send()
            .await
            .expect("me");
        assert_eq!(
            (unavailable.status().as_u16(), cors(&unavailable).as_deref()),
            (503, Some(origin))
        );
        let preview = |body: &'static str| {
            http.post(format!("{base}/v1/charts/preview"))
                .header("origin", origin)
                .header("authorization", DEV)
                .header("content-type", "application/json")
                .body(body)
                .send()
        };
        let bad_spec = preview("{}").await.expect("400");
        assert_eq!(
            (bad_spec.status().as_u16(), cors(&bad_spec).as_deref()),
            (400, Some(origin))
        );
        let unknown = preview(r#"{"prompt":"$BONKK llm-down"}"#).await.expect("422");
        assert_eq!(
            (unknown.status().as_u16(), cors(&unknown).as_deref()),
            (422, Some(origin))
        );
        let junk = preview("not json").await.expect("junk");
        assert!(junk.status().is_client_error());
        assert_eq!(cors(&junk).as_deref(), Some(origin));
        let missing = http
            .get(format!("{base}/v1/nope"))
            .header("origin", origin)
            .send()
            .await
            .expect("404");
        assert_eq!(cors(&missing).as_deref(), Some(origin));
        // The header is fixed to our origin, so a browser on another origin is refused.
        let other = preflight("/v1/charts", "https://evil.test").await.expect("preflight");
        assert_eq!(other.headers()["access-control-allow-origin"], "https://plotline.test");
        let internal = http
            .get(format!("{base}/internal/charts/demo"))
            .header("origin", "https://plotline.test")
            .header(KEY.0, KEY.1)
            .send()
            .await
            .expect("internal");
        assert!(internal.headers().get("access-control-allow-origin").is_none());
    }

    #[tokio::test]
    async fn db_routes_are_503_without_a_database_but_demos_work() {
        let (base, http) = app().await;
        let get = |path: &str, auth: (&str, &str)| http.get(format!("{base}{path}")).header(auth.0, auth.1).send();
        for path in ["/v1/me", "/v1/charts"] {
            let (s, body) = json_of(get(path, ("authorization", DEV)).await.expect("get")).await;
            assert_eq!(s, 503, "{path}");
            assert_eq!(body["error"]["code"], "upstream_unavailable");
        }
        let (s, _) = json_of(get("/internal/charts/abc", KEY).await.expect("get")).await;
        assert_eq!(s, 503);
        let (s, data) = json_of(get("/internal/charts/demo/data", KEY).await.expect("get")).await;
        assert_eq!(s, 200);
        assert_eq!(data["series"].as_array().map(Vec::len), Some(2));
        // coin candles carry no volume, the volume lives in stats
        assert!(
            data["series"][1]["candles"]
                .as_array()
                .expect("candles")
                .iter()
                .all(|c| c[5] == 0.0)
        );
        assert!(data["stats"]["volume_24h"].as_f64().is_some_and(|v| v > 0.0));

        let (s, spec) = json_of(get("/internal/charts/demo-wallet", KEY).await.expect("get")).await;
        assert_eq!(s, 200);
        assert_eq!(spec["spec"]["wallet"]["token"], spec["spec"]["series"][0]["address"]);
        let (s, data) = json_of(get("/internal/charts/demo-wallet/data", KEY).await.expect("get")).await;
        assert_eq!(s, 200);
        assert_eq!(data["wallet"]["trades"].as_array().map(Vec::len), Some(2));
    }

    #[tokio::test]
    async fn preview_prompt_spec_and_errors() {
        let (base, http) = app().await;
        let post = |body: Value| {
            http.post(format!("{base}/v1/charts/preview"))
                .header("authorization", DEV)
                .json(&body)
                .send()
        };

        let prompt = json!({"prompt": "$BONK vs $ETH llm-down since Oct 3, dark"});
        let (s, body) = json_of(post(prompt).await.expect("post")).await;
        assert_eq!(s, 200, "{body}");
        assert_eq!(body["spec"]["series"][0]["address"], BONK);
        assert_eq!(body["spec"]["series"][1]["id"], "ethereum");
        assert_eq!(body["spec"]["theme"]["mode"], "dark");
        assert_eq!(body["data"]["series"].as_array().map(Vec::len), Some(2));
        assert_eq!(body["warnings"].as_array().map(Vec::len), Some(1));

        // an edited spec round-trips, wallet overlay included
        let mut spec = body["spec"].clone();
        spec["series"] = json!([body["spec"]["series"][0]]);
        spec["wallet"] = json!({"address": WALLET, "token": BONK});
        let (s, edited) = json_of(post(json!({"spec": spec})).await.expect("post")).await;
        assert_eq!(s, 200, "{edited}");
        let wallet = &edited["data"]["wallet"];
        assert_eq!(wallet["trades"].as_array().map(Vec::len), Some(2));
        assert_eq!(wallet["avg_buy_usd"], 0.11);
        assert_eq!(wallet["realized_pnl_usd"], 12.5);

        let (s, e) = json_of(post(json!({"prompt": "x", "spec": spec})).await.expect("post")).await;
        assert_eq!((s, e["error"]["code"].as_str()), (400, Some("invalid_spec")));
        let (s, e) = json_of(post(json!({"prompt": "$BONKK llm-down"})).await.expect("post")).await;
        assert_eq!((s, e["error"]["code"].as_str()), (422, Some("token_not_found")));
        assert_eq!(e["error"]["candidates"][0]["coingecko_id"], "bonk");
        assert_eq!(e["error"]["query"], "BONKK");

        // several unknown tokens: the first one in prompt order is reported
        let (s, e) = json_of(post(json!({"prompt": "$ZZZNOPE $BONKK llm-down"})).await.expect("post")).await;
        assert_eq!((s, e["error"]["query"].as_str()), (422, Some("ZZZNOPE")));
        assert!(e["error"].get("candidates").is_none());

        let res = http
            .get(format!("{base}/v1/tokens/search?q=bonk"))
            .header("authorization", DEV)
            .send()
            .await
            .expect("get");
        let (s, found) = json_of(res).await;
        assert_eq!(s, 200);
        assert_eq!(found["results"][0]["address"], BONK);
    }

    fn preview_post(http: &Client, base: &str) -> reqwest::RequestBuilder {
        http.post(format!("{base}/v1/charts/preview"))
            .header("origin", "https://plotline.test")
            .json(&json!({"prompt": "$BONK since Oct 3"}))
    }

    #[tokio::test]
    async fn anonymous_preview_and_search_work_with_cors_and_are_limited_per_ip() {
        let state = state_tweaked(|c, _| c.anon_preview_per_min = 3).await;
        let base = spawn_app(state).await;
        let http = Client::new();

        let ok = preview_post(&http, &base).send().await.expect("anon preview");
        assert_eq!(ok.status(), 200);
        assert_eq!(ok.headers()["access-control-allow-origin"], "https://plotline.test");
        let body: Value = ok.json().await.expect("json");
        assert_eq!(body["spec"]["series"][0]["address"], BONK);
        let search = http
            .get(format!("{base}/v1/tokens/search?q=bonk"))
            .send()
            .await
            .expect("anon search");
        assert_eq!(search.status(), 200);

        for _ in 0..2 {
            assert_eq!(preview_post(&http, &base).send().await.expect("preview").status(), 200);
        }
        let limited = preview_post(&http, &base).send().await.expect("429");
        assert_eq!(
            limited.headers()["access-control-allow-origin"],
            "https://plotline.test"
        );
        // a per-minute limit: its own code, and when to come back, in the body and the header
        let retry_header: u32 = limited.headers()["retry-after"]
            .to_str()
            .expect("str")
            .parse()
            .expect("secs");
        assert!((1..=60).contains(&retry_header));
        assert!(
            limited.headers()["access-control-expose-headers"]
                .to_str()
                .expect("str")
                .contains("retry-after")
        );
        let (s, e) = json_of(limited).await;
        assert_eq!((s, e["error"]["code"].as_str()), (429, Some("rate_limited")));
        assert_eq!(e["error"]["retry_after"], retry_header);
        assert!(
            e["error"]["message"]
                .as_str()
                .is_some_and(|m| m.contains("without an account"))
        );

        // the anonymous limit does not touch a signed-in user, who has their own budget
        let user = preview_post(&http, &base)
            .header("authorization", DEV)
            .send()
            .await
            .expect("user");
        assert_eq!(user.status(), 200);
        // search has its own anonymous budget, so previews being limited does not block it
        let search = http
            .get(format!("{base}/v1/tokens/search?q=bonk"))
            .send()
            .await
            .expect("anon search");
        assert_eq!(search.status(), 200);
    }

    #[tokio::test]
    async fn invalid_credentials_are_401_not_anonymous() {
        // a configured (empty) JWKS, so a token is verified instead of "auth not configured"
        let state = state_tweaked(|c, base| c.supabase_url = Some(base.to_owned())).await;
        let base = spawn_app(state).await;
        let http = Client::new();
        for auth in ["Bearer garbage", "Bearer ", "Basic abc", "Bearer a.b.c"] {
            let res = preview_post(&http, &base)
                .header("authorization", auth)
                .send()
                .await
                .expect("preview");
            assert_eq!(res.status(), 401, "{auth}");
            assert_eq!(res.headers()["access-control-allow-origin"], "https://plotline.test");
            let search = http
                .get(format!("{base}/v1/tokens/search?q=bonk"))
                .header("authorization", auth)
                .send()
                .await
                .expect("search");
            assert_eq!(search.status(), 401, "{auth}");
        }
        // the internal key is the wrong gate here too
        let res = preview_post(&http, &base)
            .header(KEY.0, KEY.1)
            .send()
            .await
            .expect("preview");
        assert_eq!(res.status(), 403);
        // no header at all is anonymous
        assert_eq!(preview_post(&http, &base).send().await.expect("anon").status(), 200);
    }

    #[tokio::test]
    async fn malformed_requests_use_the_error_envelope() {
        let (base, http) = app().await;
        let origin = "https://plotline.test";
        let spec = r#"{"v":1,"title":"t","series":[{"kind":"coin","id":"bonk","label":"B"}],
            "range":{"from":"2026-10-01T00:00:00Z","to":null}"#;
        let post = |content_type: Option<&'static str>, body: String| {
            let mut r = http
                .post(format!("{base}/v1/charts/preview"))
                .header("origin", origin)
                .header("authorization", DEV)
                .body(body);
            if let Some(ct) = content_type {
                r = r.header("content-type", ct);
            }
            r.send()
        };
        let json = Some("application/json");
        let cases = [
            (
                "unknown variant",
                json,
                format!(r#"{{"spec":{spec},"variant":"neon"}}}}"#),
                "unknown variant `neon`",
            ),
            ("malformed json", json, "{not json".to_owned(), "key must be a string"),
            (
                "missing content type",
                None,
                r#"{"prompt":"$BONK"}"#.to_owned(),
                "Content-Type",
            ),
            ("wrong type", json, r#"{"prompt":5}"#.to_owned(), "invalid type"),
            ("empty body", json, String::new(), "EOF"),
        ];
        for (name, ct, body, expect) in cases {
            let res = post(ct, body).await.expect(name);
            assert_eq!(res.headers()["access-control-allow-origin"], origin, "{name}");
            let (s, e) = json_of(res).await;
            assert_eq!(
                (s, e["error"]["code"].as_str()),
                (400, Some("invalid_spec")),
                "{name}: {e}"
            );
            let message = e["error"]["message"].as_str().expect("message");
            assert!(message.contains(expect), "{name}: {message}");
            assert!(!message.contains("Failed to"), "{name}: {message}");
            assert!(
                message.chars().count() <= 303 && e["error"]["req_id"].is_string(),
                "{name}"
            );
        }
        // the unknown-variant detail lists the valid ones and says where
        let res = post(json, format!(r#"{{"spec":{spec},"variant":"neon"}}}}"#))
            .await
            .expect("variant");
        let (_, e) = json_of(res).await;
        assert!(e["error"]["message"].as_str().expect("m").contains("`heat`"));

        // bad query strings on both routes that take one
        let query = |path: &str| {
            http.get(format!("{base}{path}"))
                .header("origin", origin)
                .header("authorization", DEV)
                .send()
        };
        for path in ["/v1/tokens/search", "/v1/tokens/search?limit=3", "/v1/charts?limit=abc"] {
            let res = query(path).await.expect(path);
            assert_eq!(res.headers()["access-control-allow-origin"], origin, "{path}");
            let (s, e) = json_of(res).await;
            assert_eq!(
                (s, e["error"]["code"].as_str()),
                (400, Some("invalid_spec")),
                "{path}: {e}"
            );
            assert!(
                !e["error"]["message"].as_str().expect("m").contains("Failed to"),
                "{path}"
            );
        }
    }

    #[tokio::test]
    async fn saving_and_account_routes_stay_session_only() {
        let (base, http) = app().await;
        let spec = json!({"spec": {"v": 1, "title": "t", "series": [{"kind": "coin", "id": "bonk", "label": "B"}],
            "range": {"from": "2026-10-01T00:00:00Z", "to": null}}});
        for (m, path) in [
            (Method::GET, "/v1/me"),
            (Method::GET, "/v1/charts"),
            (Method::POST, "/v1/charts"),
        ] {
            let res = http
                .request(m, format!("{base}{path}"))
                .json(&spec)
                .send()
                .await
                .expect("send");
            assert_eq!(res.status(), 401, "{path}");
        }
    }

    #[tokio::test]
    async fn forged_forwarded_for_entries_do_not_evade_the_limit() {
        let state = state_tweaked(|c, _| {
            c.anon_preview_per_min = 2;
            c.client_ip_header = Some(axum::http::HeaderName::from_static("x-forwarded-for"));
        })
        .await;
        let base = spawn_app(state).await;
        let http = Client::new();
        let send = |xff: &str| {
            preview_post(&http, &base)
                .header("x-forwarded-for", xff.to_owned())
                .send()
        };
        // the client rotates the left side, our proxy always appends 203.0.113.7
        for i in 0..2 {
            assert_eq!(
                send(&format!("10.0.0.{i}, 203.0.113.7")).await.expect("send").status(),
                200
            );
        }
        assert_eq!(send("10.0.0.99, 203.0.113.7").await.expect("send").status(), 429);
        // a different real client (right-most) has its own budget
        assert_eq!(send("10.0.0.1, 203.0.113.8").await.expect("send").status(), 200);
    }

    #[tokio::test]
    #[ignore]
    async fn end_to_end_against_postgres() {
        let pool = reset_db().await;
        let base = spawn_app(state_with(true, Some(pool.clone())).await).await;
        let http = Client::new();
        let session = |m: Method, path: &str| http.request(m, format!("{base}{path}")).header("authorization", DEV);
        let internal = |path: &str| http.get(format!("{base}{path}")).header(KEY.0, KEY.1);

        // A dev user that is not in auth.users is a clear 401, not a 500/503.
        let (s, e) = json_of(session(Method::GET, "/v1/me").send().await.expect("me")).await;
        assert_eq!((s, e["error"]["code"].as_str()), (401, Some("unauthorized")));
        assert_eq!(e["error"]["message"], "AUTH_DEV_USER_ID not found in auth.users");
        let create = json!({"spec": {"v": 1, "title": "t", "series": [{"kind": "coin", "id": "bonk", "label": "B"}],
            "range": {"from": "2026-10-01T00:00:00Z", "to": null}}});
        let (s, _) = json_of(
            session(Method::POST, "/v1/charts")
                .json(&create)
                .send()
                .await
                .expect("c"),
        )
        .await;
        assert_eq!(s, 401);

        sqlx::query("insert into auth.users (id) values ($1::uuid)")
            .bind(DEV_USER)
            .execute(&pool)
            .await
            .expect("user");

        let (s, me) = json_of(session(Method::GET, "/v1/me").send().await.expect("me")).await;
        assert_eq!(
            (s, me["plan"].as_str(), me["usage"]["limit"].as_u64()),
            (200, Some("free"), Some(5))
        );

        let prompt = json!({"prompt": "$BONK since Oct 3"});
        let (_, preview) = json_of(
            session(Method::POST, "/v1/charts/preview")
                .json(&prompt)
                .send()
                .await
                .expect("preview"),
        )
        .await;
        let spec = preview["spec"].clone();

        // "Call it": the server stamps the anchor and freezes the price
        let call = json!({"spec": spec, "call": true});
        let (s, created) = json_of(
            session(Method::POST, "/v1/charts")
                .json(&call)
                .send()
                .await
                .expect("create"),
        )
        .await;
        assert_eq!(s, 201, "{created}");
        let id = created["id"].as_str().expect("id").to_owned();
        assert_eq!(created["url"], format!("https://plotline.test/c/{id}"));
        let frozen = created["anchor_price"].as_f64().expect("anchor price");

        let (s, chart) = json_of(internal(&format!("/internal/charts/{id}")).send().await.expect("chart")).await;
        assert_eq!(
            (
                s,
                chart["spec"]["anchor"]["kind"].as_str(),
                chart["owner_plan"].as_str()
            ),
            (200, Some("called"), Some("free"))
        );
        assert!(chart["spec"]["range"]["to"].is_null());
        let (s, data) = json_of(
            internal(&format!("/internal/charts/{id}/data"))
                .send()
                .await
                .expect("data"),
        )
        .await;
        assert_eq!(s, 200);
        assert_eq!(data["anchor"]["price"].as_f64(), Some(frozen));
        let (s, _) = json_of(internal("/internal/charts/nope").send().await.expect("404")).await;
        assert_eq!(s, 404);

        let (_, list) = json_of(session(Method::GET, "/v1/charts?limit=1").send().await.expect("list")).await;
        assert_eq!(list["charts"][0]["id"], id.as_str());
        assert!(list["next_cursor"].is_null());

        // quota: 5 per day, the 6th is refused
        let plain = json!({"spec": spec, "call": false});
        for _ in 0..4 {
            let r = session(Method::POST, "/v1/charts")
                .json(&plain)
                .send()
                .await
                .expect("create");
            assert_eq!(r.status(), 201);
        }
        let over = session(Method::POST, "/v1/charts")
            .json(&plain)
            .send()
            .await
            .expect("create");
        // the daily quota keeps its code; it resets at the next UTC midnight
        let retry_header: u32 = over.headers()["retry-after"]
            .to_str()
            .expect("str")
            .parse()
            .expect("secs");
        let (s, over) = json_of(over).await;
        assert_eq!((s, over["error"]["code"].as_str()), (429, Some("quota_exceeded")));
        assert!((1..=86_400).contains(&retry_header));
        assert_eq!(over["error"]["retry_after"], retry_header);
        let (_, me) = json_of(session(Method::GET, "/v1/me").send().await.expect("me")).await;
        assert_eq!(me["usage"]["charts_today"], 5);

        // invalid specs never reach the database
        let mut bad = spec.clone();
        bad["theme"]["accent"] = json!("javascript:");
        let bad = json!({"spec": bad});
        let (s, e) = json_of(
            session(Method::POST, "/v1/charts")
                .json(&bad)
                .send()
                .await
                .expect("bad"),
        )
        .await;
        assert_eq!((s, e["error"]["code"].as_str()), (400, Some("invalid_spec")));
    }
}
