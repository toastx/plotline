//! Test helpers: a mock CoinGecko + LLM server on a random local port, and app builders.

use std::{
    collections::HashMap,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post},
};
use chrono::Utc;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::{
    api::{
        coingecko::CoinGecko,
        routes::{AppState, router},
    },
    config::{Config, LlmConfig},
};

pub const DEV_USER: &str = "6f1c0a52-1b7e-4a53-9d0e-0a1b2c3d4e5f";
/// Known to the mock search and token endpoints, but its OHLCV endpoint answers 404.
pub const NO_POOL_MINT: &str = "AUDDttiEpCydTm7joUMbYddm72jAWXZnCpPZtDoxqBSw";
/// Same, but its OHLCV endpoint answers with an empty candle list.
pub const EMPTY_POOL_MINT: &str = "EmptyPoo1Mint11111111111111111111111111111";
pub const BONK: &str = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
pub const WALLET: &str = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

type Q = Query<HashMap<String, String>>;

fn coin(id: &str, symbol: &str, name: &str, rank: u32) -> Value {
    json!({"id": id, "name": name, "api_symbol": id, "symbol": symbol, "market_cap_rank": rank,
        "large": format!("https://coin-images.coingecko.com/coins/images/{id}/large.png")})
}

async fn search(Query(q): Q) -> Json<Value> {
    let coins = match q["query"].to_lowercase().as_str() {
        "bonk" => vec![
            coin("bonk", "BONK", "Bonk", 160),
            coin("dogebonk", "DOBO", "DogeBonk", 2190),
        ],
        "eth" => vec![coin("ethereum", "ETH", "Ethereum", 2)],
        "tslax" | "tesla xstock" => vec![coin("tesla-xstock", "TSLAX", "Tesla xStock", 341)],
        "wif" => vec![coin("dogwifcoin", "WIF", "dogwifhat", 188)],
        "btc" => vec![coin("bitcoin", "BTC", "Bitcoin", 1)],
        "paxg" => vec![coin("pax-gold", "PAXG", "PAX Gold", 60)],
        "audd" => vec![coin("novatti-australian-digital-dollar", "AUDD", "Novatti AUD", 900)],
        "emptyc" => vec![coin("empty-coin", "EMPTYC", "Empty Coin", 950)],
        "sol" => vec![coin("solana", "SOL", "Solana", 7), coin("solv", "SOLV", "Solv", 677)],
        _ => vec![],
    };
    Json(json!({"coins": coins}))
}

async fn coin_detail(Path(id): Path<String>) -> Json<Value> {
    let platforms = match id.as_str() {
        "bonk" => json!({"solana": BONK, "ethereum": "0x1151"}),
        "tesla-xstock" => json!({"solana": "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB"}),
        "novatti-australian-digital-dollar" => json!({"solana": NO_POOL_MINT}),
        "empty-coin" => json!({"solana": EMPTY_POOL_MINT}),
        "ethereum" => json!({"": "", "solana": null}),
        _ => json!({}),
    };
    Json(json!({"id": id, "platforms": platforms}))
}

/// `/coins/markets` reduced to what logos need: an image per requested id (the top two coins
/// when none are requested).
async fn markets_images(Query(q): Q) -> Json<Value> {
    let rows: Vec<Value> = q
        .get("ids")
        .map_or("bitcoin,ethereum", String::as_str)
        .split(',')
        .map(|id| json!({"id": id, "image": format!("https://img.test/{id}.png"), "total_volume": 5_000.0}))
        .collect();
    Json(Value::Array(rows))
}

async fn onchain_token(Path(addr): Path<String>) -> Result<Json<Value>, StatusCode> {
    let (name, image) = match addr.as_str() {
        BONK => ("Bonk", "https://img.test/bonk-onchain.png"),
        // Like the real API for a token without a logo.
        NO_POOL_MINT => ("AUDD", "missing.png"),
        _ => return Err(StatusCode::NOT_FOUND),
    };
    Ok(Json(json!({"data": {"id": format!("solana_{addr}"), "attributes":
        {"address": addr, "name": name, "symbol": name, "decimals": 5, "image_url": image}}})))
}

/// 1000 candles ending at the one containing `before_timestamp`, newest first, on the candle grid
/// like the real endpoint.
async fn ohlcv(
    State(hits): State<Arc<AtomicUsize>>,
    Path((addr, tf)): Path<(String, String)>,
    Query(q): Q,
) -> Result<Json<Value>, StatusCode> {
    hits.fetch_add(1, Ordering::SeqCst);
    match addr.as_str() {
        // Like AUDD's real mint: known to CoinGecko, but no pool to chart.
        NO_POOL_MINT => return Err(StatusCode::NOT_FOUND),
        EMPTY_POOL_MINT => return Ok(Json(json!({"data": {"attributes": {"ohlcv_list": []}}}))),
        _ => {}
    }
    let aggregate: i64 = q.get("aggregate").and_then(|a| a.parse().ok()).unwrap_or(1);
    let unit = match tf.as_str() {
        "minute" => 60,
        "hour" => 3_600,
        _ => 86_400,
    };
    let step = unit * aggregate;
    let before: i64 = q["before_timestamp"].parse().unwrap_or_default();
    let end = before - before.rem_euclid(step);
    let list: Vec<Value> = (0..1000)
        .map(|i| {
            let p = 1.0 + (1000 - i) as f64 * 0.001;
            json!([end - i * step, p, p + 0.1, p - 0.1, p, 10.0])
        })
        .collect();
    Ok(Json(json!({"data": {"attributes": {"ohlcv_list": list}}})))
}

/// `/coins/{id}/ohlc/range` like the real endpoint: `[ms, o, h, l, c]`, inclusive of `to`,
/// 400 past 31 hourly / 180 daily days.
async fn ohlc_range(Query(q): Q) -> Result<Json<Value>, StatusCode> {
    let (from, to): (i64, i64) = (q["from"].parse().unwrap_or(0), q["to"].parse().unwrap_or(0));
    let (step, max_days) = if q["interval"] == "daily" {
        (86_400, 180)
    } else {
        (3_600, 31)
    };
    if to - from > max_days * 86_400 {
        return Err(StatusCode::BAD_REQUEST);
    }
    let rows: Vec<Value> = (from..=to)
        .step_by(step)
        .map(|t| {
            let o = 2.0 + (t % 7) as f64 * 0.01;
            json!([t * 1000, o, o + 0.05, o - 0.05, o + 0.02])
        })
        .collect();
    Ok(Json(Value::Array(rows)))
}

fn trade(id: &str, buy: bool, ts: &str, amount: &str, price: &str) -> Value {
    let (from, to) = if buy { ("USDC", BONK) } else { (BONK, "USDC") };
    json!({"id": id, "type": "trade", "attributes": {
        "pool_address": "p", "pool_dex": "raydium", "block_number": 1, "block_timestamp": ts,
        "tx_hash": format!("sig-{id}"), "tx_from_address": WALLET, "kind": "buy",
        "from_token_address": from, "to_token_address": to,
        "from_token_amount": amount, "to_token_amount": amount,
        "price_from_in_usd": price, "price_to_in_usd": price,
        "price_from_in_currency_token": "1", "price_to_in_currency_token": "1",
        "volume_in_usd": "10", "is_anomalous": false}})
}

/// Two pages: the first points at cursor `c2`.
async fn wallet_trades(Query(q): Q) -> Json<Value> {
    let ts = Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string();
    Json(match q.get("cursor").map(String::as_str) {
        None => {
            json!({"data": [trade("t1", true, &ts, "100", "0.1")], "meta": {"next_cursor": "c2"}})
        }
        _ => json!({"data": [trade("t2", false, &ts, "40", "0.2")], "meta": {"next_cursor": null}}),
    })
}

async fn wallet_pnl() -> Json<Value> {
    Json(json!({"data": {"attributes": {"token_stats": [{
        "address": BONK, "realized_pnl_usd": "12.5", "unrealized_pnl_usd": null,
        "average_buy_price_usd": "0.11"}]}}}))
}

async fn chat(Json(body): Json<Value>) -> Result<Json<Value>, StatusCode> {
    let user = body
        .pointer("/messages/1/content")
        .and_then(Value::as_str)
        .unwrap_or("");
    assert_eq!(body.pointer("/response_format/json_schema/strict"), Some(&json!(true)));
    if user.contains("llm-down") {
        return Err(StatusCode::TOO_MANY_REQUESTS);
    }
    let content = json!({
        "tokens": ["bonk"], "from": "2026-09-03", "to": null,
        "anchor": {"at": "2026-10-03T15:00:00Z", "kind": "called"},
        "annotations": [{"at": "2026-10-25T16:00:00Z", "label": "Mainnet launch", "short": "Mainnet"}],
        "variant": null, "theme": "light", "title": "Bonk since the call"
    });
    Ok(Json(
        json!({"choices": [{"message": {"content": content.to_string()}}]}),
    ))
}

/// Serves `app` on a random local port and returns its base URL.
pub async fn serve(app: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move {
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
        )
        .await
        .expect("serve");
    });
    format!("http://{addr}")
}

/// Mock CoinGecko (all endpoints) and OpenAI-compatible LLM on one server.
pub async fn mock_upstreams() -> String {
    mock_upstreams_counted().await.0
}

/// Like [`mock_upstreams`], also returning how many OHLCV requests reached the mock.
pub async fn mock_upstreams_counted() -> (String, Arc<AtomicUsize>) {
    let ohlcv_hits = Arc::new(AtomicUsize::new(0));
    let url = serve(
        Router::new()
            .route("/search", get(search))
            .route("/coins/markets", get(markets_images))
            .route("/coins/{id}", get(coin_detail))
            .route("/coins/{id}/ohlc/range", get(ohlc_range))
            .route("/onchain/networks/solana/tokens/{addr}", get(onchain_token))
            .route("/onchain/networks/solana/tokens/{addr}/ohlcv/{tf}", get(ohlcv))
            .route("/onchain/networks/solana/wallets/{w}/trades", get(wallet_trades))
            .route("/onchain/wallets/{w}/pnl", get(wallet_pnl))
            .route("/chat/completions", post(chat))
            .route(
                "/auth/v1/.well-known/jwks.json",
                get(|| async { Json(json!({"keys": []})) }),
            )
            .with_state(ohlcv_hits.clone()),
    )
    .await;
    (url, ohlcv_hits)
}

pub async fn mock_coingecko() -> CoinGecko {
    CoinGecko::new("test-key".into())
        .expect("client")
        .with_base_url(&mock_upstreams().await)
}

fn config(llm_base: Option<String>) -> Config {
    Config {
        coingecko_api_key: "test-key".into(),
        internal_api_key: "internal-secret".into(),
        internal_api_key_next: Some("internal-next".into()),
        database_url: None,
        supabase_url: None,
        public_web_url: "https://plotline.test".into(),
        llm: llm_base.map(|base_url| LlmConfig {
            base_url,
            api_key: "llm-key".to_owned().into(),
            model: "test-model".into(),
        }),
        #[cfg(debug_assertions)]
        auth_dev_user_id: Some(DEV_USER.into()),
        client_ip_header: None,
        anon_preview_per_min: 10,
        port: 0,
    }
}

/// App state wired to the mock upstreams; optionally with the LLM and a database.
pub async fn state_with(llm: bool, db: Option<PgPool>) -> AppState {
    let base = mock_upstreams().await;
    let cg = CoinGecko::new("test-key".into()).expect("client").with_base_url(&base);
    AppState::new(config(llm.then_some(base)), cg, db).expect("state")
}

/// App state (no LLM, no database) plus the number of OHLCV requests its mock CoinGecko receives.
pub async fn state_counting_ohlcv() -> (AppState, Arc<AtomicUsize>) {
    let (base, hits) = mock_upstreams_counted().await;
    let cg = CoinGecko::new("test-key".into()).expect("client").with_base_url(&base);
    (AppState::new(config(None), cg, None).expect("state"), hits)
}

/// Like [`state_with`] (LLM on, no database) after `tweak(config, mock_base_url)`.
pub async fn state_tweaked(tweak: impl FnOnce(&mut Config, &str)) -> AppState {
    let base = mock_upstreams().await;
    let cg = CoinGecko::new("test-key".into()).expect("client").with_base_url(&base);
    let mut cfg = config(Some(base.clone()));
    tweak(&mut cfg, &base);
    AppState::new(cfg, cg, None).expect("state")
}

pub async fn test_state(llm: bool) -> AppState {
    state_with(llm, None).await
}

/// Full router (with the error envelope) on a random port; returns the base URL.
pub async fn spawn_app(state: AppState) -> String {
    serve(
        router(state)
            .expect("router")
            .layer(axum::middleware::from_fn(crate::error::error_envelope)),
    )
    .await
}

/// Empties a throwaway Postgres, installs the `auth.users` stub and applies the migrations.
/// Never point `TEST_DATABASE_URL` at real data: it drops the `public` and `auth` schemas.
pub async fn reset_db() -> PgPool {
    use sqlx::Executor;
    let url = std::env::var("TEST_DATABASE_URL").expect("TEST_DATABASE_URL");
    let pool = crate::db::connect(&url).expect("pool");
    pool.execute(
        "drop schema if exists public cascade; create schema public; \
         drop schema if exists auth cascade",
    )
    .await
    .expect("reset");
    pool.execute(include_str!("../fixtures/auth_stub.sql"))
        .await
        .expect("auth stub");
    let dir = std::path::Path::new("supabase/migrations");
    crate::db::apply_migrations(&pool, dir).await.expect("migrate");
    crate::db::apply_migrations(&pool, dir)
        .await
        .expect("migrate is idempotent");
    pool
}
