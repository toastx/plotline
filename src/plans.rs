//! Solana Pay plan checkout (ARCHITECTURE §9.1, API.md `/v1/plans/checkout`).

use axum::{
    Extension, Json,
    extract::{Path, State},
    http::StatusCode,
};
use chrono::{DateTime, Duration, Utc};

use crate::{
    auth::{User, is_uuid},
    config::{CheckoutConfig, format_usdc},
    db::{self, Activation},
    error::AppError,
    routes::AppState,
    solana::{self, Expected, Rpc},
    types::{CheckoutRequest, CheckoutResponse, CheckoutStatusResponse, PaymentStatus, Plan},
};

const PAYMENT_TTL_MINUTES: i64 = 15;

fn expires_at(created_at: DateTime<Utc>) -> DateTime<Utc> {
    created_at + Duration::minutes(PAYMENT_TTL_MINUTES)
}

impl AppState {
    /// Checkout settings and RPC, or 503 when payments are not configured.
    fn checkout(&self) -> Result<(&CheckoutConfig, &Rpc), AppError> {
        self.config
            .checkout
            .as_ref()
            .zip(self.rpc.as_ref())
            .ok_or_else(|| AppError::UpstreamUnavailable("payments are not configured".into()))
    }
}

/// `POST /v1/plans/checkout`: a pending payment plus the Solana Pay URL to show as a QR code.
pub async fn checkout(
    State(state): State<AppState>,
    Extension(User(user)): Extension<User>,
    Json(req): Json<CheckoutRequest>,
) -> Result<(StatusCode, Json<CheckoutResponse>), AppError> {
    let (cfg, _) = state.checkout()?;
    let pool = state.pool()?;
    if req.plan != Plan::Pro {
        return Err(AppError::InvalidSpec(
            "only the pro plan can be bought".into(),
        ));
    }
    db::ensure_profile(pool, &user).await?;
    let reference = solana::new_reference().map_err(|e| {
        tracing::error!(error = %e, "random reference failed");
        AppError::UpstreamUnavailable("could not create a payment reference".into())
    })?;
    let (payment_id, created_at) =
        db::create_payment(pool, &user, &reference, cfg.price_base).await?;
    let amount = format_usdc(cfg.price_base);
    let url = format!(
        "solana:{}?amount={amount}&spl-token={}&reference={reference}&label=plotline&memo={payment_id}",
        cfg.treasury, cfg.usdc_mint
    );
    tracing::info!(%payment_id, "plan checkout created");
    Ok((
        StatusCode::CREATED,
        Json(CheckoutResponse {
            payment_id,
            url,
            reference,
            amount,
            expires_at: expires_at(created_at),
        }),
    ))
}

/// `GET /v1/plans/checkout/:payment_id`: owner only. A pending payment is looked up on chain
/// on every poll; a valid transaction activates the plan once.
pub async fn status(
    State(state): State<AppState>,
    Extension(User(user)): Extension<User>,
    Path(payment_id): Path<String>,
) -> Result<Json<CheckoutStatusResponse>, AppError> {
    let (cfg, rpc) = state.checkout()?;
    let pool = state.pool()?;
    if !is_uuid(&payment_id) {
        return Err(AppError::NotFound);
    }
    let payment = db::get_payment(pool, &payment_id)
        .await?
        .ok_or(AppError::NotFound)?;
    if payment.user_id.as_deref() != Some(&user) {
        return Err(AppError::Forbidden);
    }
    let reply = |status, signature, plan_until| {
        Ok(Json(CheckoutStatusResponse {
            status,
            signature,
            plan_until,
        }))
    };
    match payment.status.as_str() {
        "confirmed" => {
            let until = db::profile(pool, &user).await?.plan_until;
            return reply(PaymentStatus::Confirmed, payment.signature, until);
        }
        "expired" => return reply(PaymentStatus::Expired, None, None),
        _ => {}
    }

    let deadline = expires_at(payment.created_at);
    let expect = Expected {
        reference: &payment.reference,
        treasury: &cfg.treasury,
        usdc_mint: &cfg.usdc_mint,
        amount_base: cfg.price_base,
        deadline: deadline.timestamp(),
    };
    for sig in rpc.signatures_for(&payment.reference).await? {
        let settled = matches!(
            sig.confirmation_status.as_deref(),
            Some("confirmed" | "finalized")
        );
        if sig.err.is_some() || !settled {
            continue;
        }
        let Some(tx) = rpc.transaction(&sig.signature).await? else {
            continue;
        };
        if let Err(why) = solana::check_payment(&tx, &expect) {
            tracing::info!(%payment_id, why, "transaction does not pay this checkout");
            continue;
        }
        match db::confirm_payment(pool, &payment_id, &user, &sig.signature).await? {
            Activation::Done(until) => {
                tracing::info!(%payment_id, "plan activated");
                return reply(PaymentStatus::Confirmed, Some(sig.signature), Some(until));
            }
            Activation::SignatureUsed => continue,
            Activation::NotPending => {
                // A concurrent poll finished first: report what it stored.
                let now = db::get_payment(pool, &payment_id)
                    .await?
                    .ok_or(AppError::NotFound)?;
                let until = db::profile(pool, &user).await?.plan_until;
                return match now.status.as_str() {
                    "confirmed" => reply(PaymentStatus::Confirmed, now.signature, until),
                    _ => reply(PaymentStatus::Expired, None, None),
                };
            }
        }
    }
    // Looked at the chain first, so a payment made in time but polled late still counts.
    if Utc::now() > deadline {
        db::expire_payment(pool, &payment_id).await?;
        return reply(PaymentStatus::Expired, None, None);
    }
    reply(PaymentStatus::Pending, None, None)
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::{Json, Router, extract::State as AxState, routing::post};
    use reqwest::{Client, Method};
    use serde_json::{Value, json};

    use crate::{
        solana::tests::{MINT, TREASURY, tx},
        testutil::{DEV_USER, reset_db, serve, spawn_app, state_with_checkout, test_state},
    };

    /// What the mock chain reports for a reference.
    #[derive(Clone, Copy, PartialEq)]
    enum Kind {
        Empty,
        Valid,
        WrongAmount,
        WrongMint,
        WrongRecipient,
        NoReference,
        /// One fixed signature whose transaction carries every reference polled so far.
        Replayed,
    }

    struct Chain {
        kind: Kind,
        block_time: i64,
        refs: Vec<String>,
    }

    type Shared = Arc<Mutex<Chain>>;

    /// JSON-RPC mock: `getSignaturesForAddress` and `getTransaction` driven by [`Kind`].
    async fn rpc(AxState(chain): AxState<Shared>, Json(req): Json<Value>) -> Json<Value> {
        let mut c = chain.lock().expect("lock");
        let result = match req["method"].as_str() {
            Some("getSignaturesForAddress") => {
                let address = req["params"][0].as_str().unwrap_or_default().to_owned();
                c.refs.push(address.clone());
                let signature = if c.kind == Kind::Replayed {
                    "replayed-sig".to_owned()
                } else {
                    format!("sig-{address}")
                };
                match c.kind {
                    Kind::Empty => json!([]),
                    _ => json!([
                        {"signature": "unconfirmed", "err": null, "confirmationStatus": "processed"},
                        {"signature": "failed", "err": {"InstructionError": [0, "x"]}, "confirmationStatus": "finalized"},
                        {"signature": signature, "err": null, "confirmationStatus": "finalized"}
                    ]),
                }
            }
            Some("getTransaction") => {
                let sig = req["params"][0].as_str().unwrap_or_default();
                let reference = sig.strip_prefix("sig-").unwrap_or_default();
                let all: Vec<&str> = c.refs.iter().map(String::as_str).collect();
                let (amount, mint, owner, refs): (&str, &str, &str, Vec<&str>) = match c.kind {
                    Kind::WrongAmount => ("4999999", MINT, TREASURY, vec![reference]),
                    Kind::WrongMint => (
                        "5000000",
                        "OtherMint1111111111111111111111111111111",
                        TREASURY,
                        vec![reference],
                    ),
                    Kind::WrongRecipient => (
                        "5000000",
                        MINT,
                        "SomeoneElse1111111111111111111111111111111",
                        vec![reference],
                    ),
                    Kind::NoReference => ("5000000", MINT, TREASURY, vec![]),
                    Kind::Replayed => ("5000000", MINT, TREASURY, all),
                    Kind::Valid | Kind::Empty => ("5000000", MINT, TREASURY, vec![reference]),
                };
                tx(amount, mint, owner, &refs, c.block_time)
            }
            _ => Value::Null,
        };
        Json(json!({"jsonrpc": "2.0", "id": 1, "result": result}))
    }

    async fn mock_chain() -> (String, Shared) {
        let chain: Shared = Arc::new(Mutex::new(Chain {
            kind: Kind::Empty,
            block_time: chrono::Utc::now().timestamp(),
            refs: vec![],
        }));
        let app = Router::new()
            .route("/", post(rpc))
            .with_state(chain.clone());
        (format!("{}/", serve(app).await), chain)
    }

    async fn json_of(res: reqwest::Response) -> (u16, Value) {
        (
            res.status().as_u16(),
            res.json().await.unwrap_or(Value::Null),
        )
    }

    #[tokio::test]
    async fn checkout_is_503_when_payments_are_not_configured() {
        let base = spawn_app(test_state(false).await).await;
        let http = Client::new();
        let post = http
            .post(format!("{base}/v1/plans/checkout"))
            .header("authorization", "Bearer dev")
            .json(&json!({"plan": "pro"}))
            .send()
            .await
            .expect("post");
        let (s, e) = json_of(post).await;
        assert_eq!(
            (s, e["error"]["code"].as_str()),
            (503, Some("upstream_unavailable"))
        );
        assert_eq!(e["error"]["message"], "payments are not configured");
        let get = http
            .get(format!(
                "{base}/v1/plans/checkout/6f1c0a52-1b7e-4a53-9d0e-0a1b2c3d4e5f"
            ))
            .header("authorization", "Bearer dev")
            .send()
            .await
            .expect("get");
        assert_eq!(get.status(), 503);
    }

    /// No real chain is touched: the RPC is a mock and no payment is ever made.
    #[tokio::test]
    #[ignore]
    async fn plan_checkout_end_to_end_with_a_mock_rpc() {
        let pool = reset_db().await;
        sqlx::query("insert into auth.users (id) values ($1::uuid)")
            .bind(DEV_USER)
            .execute(&pool)
            .await
            .expect("user");
        let (rpc_url, chain) = mock_chain().await;
        let base = spawn_app(state_with_checkout(pool.clone(), &rpc_url).await).await;
        let http = Client::new();
        let call = |m: Method, path: String| {
            http.request(m, format!("{base}{path}"))
                .header("authorization", "Bearer dev")
        };
        let set = |kind: Kind| chain.lock().expect("lock").kind = kind;
        let checkout = || async {
            let res = call(Method::POST, "/v1/plans/checkout".into())
                .json(&json!({"plan": "pro"}))
                .send()
                .await
                .expect("checkout");
            json_of(res).await
        };
        let poll = |id: String| async move {
            json_of(
                call(Method::GET, format!("/v1/plans/checkout/{id}"))
                    .send()
                    .await
                    .expect("poll"),
            )
            .await
        };

        // create: URL exactly as API.md shows, 15 minute expiry, pending row
        let (s, c) = checkout().await;
        assert_eq!(s, 201, "{c}");
        let id = c["payment_id"].as_str().expect("id").to_owned();
        let reference = c["reference"].as_str().expect("ref").to_owned();
        assert_eq!(
            c["url"],
            format!(
                "solana:{TREASURY}?amount=5&spl-token={MINT}&reference={reference}&label=plotline&memo={id}"
            )
        );
        assert_eq!(c["amount"], "5");
        let ttl = c["expires_at"]
            .as_str()
            .expect("exp")
            .parse::<chrono::DateTime<chrono::Utc>>()
            .expect("ts")
            - chrono::Utc::now();
        assert!((ttl.num_seconds() - 900).abs() < 5);
        let (_, bad_plan) = json_of(
            call(Method::POST, "/v1/plans/checkout".into())
                .json(&json!({"plan": "free"}))
                .send()
                .await
                .expect("free"),
        )
        .await;
        assert_eq!(bad_plan["error"]["code"], "invalid_spec");

        // nothing on chain, then every wrong transaction: still pending
        for kind in [
            Kind::Empty,
            Kind::WrongAmount,
            Kind::WrongMint,
            Kind::WrongRecipient,
            Kind::NoReference,
        ] {
            set(kind);
            let (s, p) = poll(id.clone()).await;
            assert_eq!((s, p["status"].as_str()), (200, Some("pending")));
        }
        let (_, me) = json_of(call(Method::GET, "/v1/me".into()).send().await.expect("me")).await;
        assert_eq!(me["plan"], "free");

        // valid payment: confirmed once, plan extended by 30 days
        set(Kind::Valid);
        let (_, p) = poll(id.clone()).await;
        assert_eq!(p["status"], "confirmed", "{p}");
        assert_eq!(p["signature"], format!("sig-{reference}"));
        let until = p["plan_until"]
            .as_str()
            .expect("until")
            .parse::<chrono::DateTime<chrono::Utc>>()
            .expect("ts");
        assert!(((until - chrono::Utc::now()).num_days() - 30).abs() <= 1);
        // idempotent: a later poll answers from the database even if the chain says nothing
        set(Kind::Empty);
        let (_, again) = poll(id.clone()).await;
        assert_eq!(
            (again["status"].as_str(), &again["signature"]),
            (Some("confirmed"), &p["signature"])
        );
        let (_, me) = json_of(call(Method::GET, "/v1/me".into()).send().await.expect("me")).await;
        assert_eq!(me["plan"], "pro");

        // renewal stacks on the remaining time: max(now, plan_until) + 30d
        let (_, c2) = checkout().await;
        set(Kind::Valid);
        let (_, p2) = poll(c2["payment_id"].as_str().expect("id").to_owned()).await;
        let until2 = p2["plan_until"]
            .as_str()
            .expect("until")
            .parse::<chrono::DateTime<chrono::Utc>>()
            .expect("ts");
        assert!(
            ((until2 - until).num_days() - 30).abs() <= 1,
            "{until} -> {until2}"
        );

        // replay: one signature cannot activate two payments
        set(Kind::Replayed);
        let (_, a) = checkout().await;
        let (_, b) = checkout().await;
        let (_, pa) = poll(a["payment_id"].as_str().expect("id").to_owned()).await;
        assert_eq!(pa["status"], "confirmed");
        let (_, pb) = poll(b["payment_id"].as_str().expect("id").to_owned()).await;
        assert_eq!(pb["status"], "pending", "{pb}");
        let confirmed: i64 =
            sqlx::query_scalar("select count(*) from payments where signature = 'replayed-sig'")
                .fetch_one(&pool)
                .await
                .expect("count");
        assert_eq!(confirmed, 1);

        // expiry: nothing on chain, or a payment that landed after the deadline: expired
        let age = |id: String, minutes: i32| {
            let pool = pool.clone();
            async move {
                sqlx::query("update payments set created_at = now() - make_interval(mins => $2) where id = $1::uuid")
                    .bind(id).bind(minutes).execute(&pool).await.expect("age");
            }
        };
        for kind in [Kind::Empty, Kind::Valid] {
            let (_, old) = checkout().await;
            let old_id = old["payment_id"].as_str().expect("id").to_owned();
            age(old_id.clone(), 20).await;
            set(kind);
            chain.lock().expect("lock").block_time = chrono::Utc::now().timestamp();
            let (_, p) = poll(old_id.clone()).await;
            assert_eq!(p["status"], "expired", "{p}");
            let row: String = sqlx::query_scalar("select status from payments where id = $1::uuid")
                .bind(&old_id)
                .fetch_one(&pool)
                .await
                .expect("status");
            assert_eq!(row, "expired");
        }
        // paid in time, polled after the expiry: still honoured
        let (_, late) = checkout().await;
        let late_id = late["payment_id"].as_str().expect("id").to_owned();
        age(late_id.clone(), 20).await;
        set(Kind::Valid);
        chain.lock().expect("lock").block_time = chrono::Utc::now().timestamp() - 15 * 60;
        let (_, p) = poll(late_id).await;
        assert_eq!(p["status"], "confirmed", "{p}");

        // only the owner can read a payment; garbage ids are 404
        let other = "11111111-2222-4333-8444-555555555555";
        sqlx::query("insert into auth.users (id) values ($1::uuid)")
            .bind(other)
            .execute(&pool)
            .await
            .expect("u2");
        let (foreign, _): (String, chrono::DateTime<chrono::Utc>) = sqlx::query_as(
            "insert into payments (id, user_id, kind, reference, amount_base, status) \
             values (gen_random_uuid(), $1::uuid, 'plan', 'foreign-ref', 5000000, 'pending') \
             returning id::text, created_at",
        )
        .bind(other)
        .fetch_one(&pool)
        .await
        .expect("foreign");
        let (s, e) = poll(foreign).await;
        assert_eq!((s, e["error"]["code"].as_str()), (403, Some("forbidden")));
        let (s, _) = poll("not-a-uuid".into()).await;
        assert_eq!(s, 404);
        let (s, _) = poll("22222222-2222-4333-8444-555555555555".into()).await;
        assert_eq!(s, 404);
    }
}
