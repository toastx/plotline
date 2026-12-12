//! `POST /v1/charts/stats`: the value tiles under the chart, one set per series.
//!
//! Coins (stocks, crypto) get volume and market cap from one batched `/coins/markets` call.
//! Solana tokens (memecoins) get volume from one batched token call, txns from their pools and,
//! only for tokens on `HOLDERS_ALLOWLIST`, holders from the token info. A 404 from CoinGecko
//! means "no data" and becomes `null`; any other upstream failure fails the request.

use std::{collections::HashMap, time::Duration};

use axum::{Extension, Json, extract::State};
use chrono::Utc;
use futures::future::try_join_all;
use serde::{Deserialize, de::DeserializeOwned};

use crate::{
    api::{
        coingecko::{CoinGecko, parse},
        preview::{Budget, rate_limit},
        prices::is_tokenized_stock,
        routes::AppState,
    },
    auth::Caller,
    charts::validate::validate,
    error::{ApiJson, AppError},
    types::{SeriesClass, SeriesSpec, SeriesStats, StatsRequest, StatsResponse},
};

const TOKENS: &str = "/onchain/networks/solana/tokens";
const TTL: Duration = Duration::from_secs(60);

#[derive(Deserialize)]
struct Data<T> {
    data: T,
}

#[derive(Deserialize)]
struct Attrs<T> {
    attributes: T,
}

#[derive(Deserialize)]
struct MarketRow {
    id: String,
    market_cap: Option<f64>,
    total_volume: Option<f64>,
}

/// One token of `/tokens/multi`; CoinGecko sends the volume as a string, `null` when unknown.
#[derive(Deserialize)]
struct Token {
    address: String,
    coingecko_coin_id: Option<String>,
    volume_usd: TokenVolume,
}

#[derive(Deserialize)]
struct TokenVolume {
    h24: Option<String>,
}

#[derive(Deserialize)]
struct Info {
    holders: Option<Holders>,
}

#[derive(Deserialize)]
struct Holders {
    count: Option<u64>,
}

#[derive(Deserialize)]
struct Pool {
    transactions: Transactions,
}

#[derive(Deserialize)]
struct Transactions {
    h24: Flow,
}

#[derive(Deserialize)]
struct Flow {
    buys: u64,
    sells: u64,
}

/// GET and parse; `None` when CoinGecko has no data (a 404).
async fn fetch<T: DeserializeOwned>(
    cg: &CoinGecko,
    path: &str,
    query: &[(&str, String)],
) -> Result<Option<T>, AppError> {
    match cg.get(path, query, TTL).await {
        Ok(body) => parse(&body).map(Some),
        Err(AppError::TokenNotFound { .. }) => Ok(None),
        Err(e) => Err(e),
    }
}

/// `/coins/markets` rows by coin id, in one call.
async fn markets(cg: &CoinGecko, ids: &[&str]) -> Result<HashMap<String, MarketRow>, AppError> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    // `per_page` keeps this cache key apart from the hour-long `/coins/markets` entries the
    // chart builder makes for the same ids.
    let query = [
        ("vs_currency", "usd".to_owned()),
        ("ids", ids.join(",")),
        ("per_page", ids.len().to_string()),
    ];
    let rows = fetch::<Vec<MarketRow>>(cg, "/coins/markets", &query).await?;
    Ok(rows
        .unwrap_or_default()
        .into_iter()
        .map(|r| (r.id.clone(), r))
        .collect())
}

/// Solana tokens by mint, in one call.
async fn tokens(cg: &CoinGecko, mints: &[&str]) -> Result<HashMap<String, Token>, AppError> {
    if mints.is_empty() {
        return Ok(HashMap::new());
    }
    let tokens = fetch::<Data<Vec<Attrs<Token>>>>(cg, &format!("{TOKENS}/multi/{}", mints.join(",")), &[]).await?;
    Ok(tokens
        .map(|t| t.data)
        .unwrap_or_default()
        .into_iter()
        .map(|t| (t.attributes.address.clone(), t.attributes))
        .collect())
}

/// Swaps in the last 24h summed over the token's top pools; `None` without pools.
async fn txns(cg: &CoinGecko, mint: &str) -> Result<Option<f64>, AppError> {
    let pools = fetch::<Data<Vec<Attrs<Pool>>>>(cg, &format!("{TOKENS}/{mint}/pools"), &[]).await?;
    let swaps = pools.map(|p| p.data).unwrap_or_default().into_iter().map(|p| {
        let flow = p.attributes.transactions.h24;
        flow.buys + flow.sells
    });
    Ok(swaps.reduce(|a, b| a + b).map(|n| n as f64))
}

async fn holders(cg: &CoinGecko, mint: &str) -> Result<Option<f64>, AppError> {
    let info = fetch::<Data<Attrs<Info>>>(cg, &format!("{TOKENS}/{mint}/info"), &[]).await?;
    Ok(info.and_then(|i| i.data.attributes.holders?.count).map(|n| n as f64))
}

/// Stock and crypto tiles from a markets row.
fn coin_stats(label: &str, id: &str, row: Option<&MarketRow>) -> SeriesStats {
    SeriesStats {
        label: label.to_owned(),
        class: if is_tokenized_stock(id) {
            SeriesClass::Stock
        } else {
            SeriesClass::Crypto
        },
        volume_24h: row.and_then(|r| r.total_volume),
        holders: None,
        txns_24h: None,
        market_cap: row.and_then(|r| r.market_cap),
    }
}

/// Memecoin tiles; holders only when the mint or its coin id is on the allowlist.
async fn memecoin_stats(
    state: &AppState,
    label: &str,
    mint: &str,
    token: Option<&Token>,
) -> Result<SeriesStats, AppError> {
    let allow = &state.config.holders_allowlist;
    let coin_id = token.and_then(|t| t.coingecko_coin_id.as_ref());
    let allowed = allow.contains(mint) || coin_id.is_some_and(|id| allow.contains(id));
    let (txns_24h, holders) = tokio::try_join!(txns(&state.cg, mint), async {
        match allowed {
            true => holders(&state.cg, mint).await,
            false => Ok(None),
        }
    })?;
    Ok(SeriesStats {
        label: label.to_owned(),
        class: SeriesClass::Memecoin,
        volume_24h: token.and_then(|t| t.volume_usd.h24.as_deref()?.parse().ok()),
        holders,
        txns_24h,
        market_cap: None,
    })
}

/// `POST /v1/charts/stats`
pub async fn stats(
    State(state): State<AppState>,
    Extension(caller): Extension<Caller>,
    ApiJson(req): ApiJson<StatsRequest>,
) -> Result<Json<StatsResponse>, AppError> {
    rate_limit(&state, &caller, Budget::Preview).await?;
    validate(&req.spec, Utc::now())?;
    let (mut coin_ids, mut mints) = (Vec::new(), Vec::new());
    for series in &req.spec.series {
        match series {
            SeriesSpec::Coin { id, .. } => coin_ids.push(id.as_str()),
            SeriesSpec::Onchain { address, .. } => mints.push(address.as_str()),
        }
    }
    let (rows, tokens) = tokio::try_join!(markets(&state.cg, &coin_ids), tokens(&state.cg, &mints))?;
    let series = try_join_all(req.spec.series.iter().map(|series| {
        let (rows, tokens, state) = (&rows, &tokens, &state);
        async move {
            match series {
                SeriesSpec::Coin { id, label } => Ok(coin_stats(label, id, rows.get(id))),
                SeriesSpec::Onchain { address, label, .. } => {
                    memecoin_stats(state, label, address, tokens.get(address)).await
                }
            }
        }
    }))
    .await?;
    Ok(Json(StatsResponse { series }))
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::{
        Router,
        extract::{Path, Query, Request},
        http::StatusCode,
        middleware::{self, Next},
        routing::get,
    };
    use serde_json::{Value, json};

    use super::*;
    use crate::testutil::{BONK, serve, spawn_app, state_tweaked};

    /// Mint with a coin id ("bonk").
    const LISTED: &str = BONK;
    /// Mint without a coin id and with `null` figures, like a fresh pump.fun token.
    const UNLISTED: &str = "Fosy2TNLZ8ksFD9d7um4KZPtTb3jXfMspWYUuHVgpump";
    /// Mint whose pools endpoint is a 404.
    const NO_POOLS: &str = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

    fn token(mint: &str) -> Option<Value> {
        let (coin_id, volume) = match mint {
            LISTED => (json!("bonk"), json!("900")),
            UNLISTED => (json!(null), json!(null)),
            NO_POOLS => (json!(null), json!("5")),
            _ => return None,
        };
        Some(json!({"attributes": {"address": mint, "coingecko_coin_id": coin_id, "volume_usd": {"h24": volume}}}))
    }

    fn pool(buys: u64, sells: u64) -> Value {
        json!({"attributes": {"transactions": {"h24": {"buys": buys, "sells": sells}}}})
    }

    /// Mock CoinGecko; every path it serves is recorded.
    async fn mock_cg() -> (CoinGecko, Arc<Mutex<Vec<String>>>) {
        let paths = Arc::new(Mutex::new(Vec::new()));
        let log = paths.clone();
        let app = Router::new()
            .route(
                "/coins/markets",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    let rows: Vec<Value> = q["ids"]
                        .split(',')
                        .map(|id| match id {
                            "tesla-xstock" => {
                                json!({"id": id, "market_cap": 57_120_655.0, "total_volume": 2_111_932.0})
                            }
                            "nvidia-xstock" => json!({"id": id, "market_cap": 127_906_932.0, "total_volume": null}),
                            "bitcoin" => json!({"id": id, "market_cap": 9e11, "total_volume": 2e10}),
                            other => panic!("unexpected coin {other}"),
                        })
                        .collect();
                    axum::Json(rows)
                }),
            )
            .route(
                "/onchain/networks/solana/tokens/multi/{mints}",
                get(|Path(mints): Path<String>| async move {
                    let tokens: Vec<Value> = mints.split(',').filter_map(token).collect();
                    axum::Json(json!({"data": tokens}))
                }),
            )
            .route(
                "/onchain/networks/solana/tokens/{mint}/pools",
                get(|Path(mint): Path<String>| async move {
                    let pools = match mint.as_str() {
                        LISTED => vec![pool(100, 50), pool(20, 30)],
                        UNLISTED => vec![pool(6, 0)],
                        _ => return Err(StatusCode::NOT_FOUND),
                    };
                    Ok(axum::Json(json!({"data": pools})))
                }),
            )
            .route(
                "/onchain/networks/solana/tokens/{mint}/info",
                get(|Path(mint): Path<String>| async move {
                    let count = if mint == LISTED { json!(1_000) } else { json!(null) };
                    axum::Json(json!({"data": {"attributes": {"holders": {"count": count}}}}))
                }),
            )
            .layer(middleware::from_fn(move |req: Request, next: Next| {
                let log = log.clone();
                async move {
                    log.lock().expect("log").push(req.uri().path().to_owned());
                    next.run(req).await
                }
            }));
        let cg = CoinGecko::new("test-key".into())
            .expect("client")
            .with_base_url(&serve(app).await);
        (cg, paths)
    }

    /// App with the mock CoinGecko and `allowlist` as `HOLDERS_ALLOWLIST`.
    async fn app(allowlist: &[&str]) -> (String, Arc<Mutex<Vec<String>>>) {
        let allowlist: Vec<String> = allowlist.iter().map(|s| (*s).to_owned()).collect();
        let mut state = state_tweaked(|cfg, _| cfg.holders_allowlist = allowlist.into_iter().collect()).await;
        let (cg, paths) = mock_cg().await;
        state.cg = cg;
        (spawn_app(state).await, paths)
    }

    fn body(series: Value) -> Value {
        let from = (Utc::now() - chrono::Duration::days(20)).to_rfc3339();
        json!({"spec": {"v": 1, "title": "t", "series": series, "range": {"from": from, "to": null}}})
    }

    fn onchain(mint: &str, label: &str) -> Value {
        json!({"kind": "onchain", "network": "solana", "address": mint, "label": label})
    }

    fn coin(id: &str, label: &str) -> Value {
        json!({"kind": "coin", "id": id, "label": label})
    }

    async fn post(base: &str, body: &Value) -> reqwest::Response {
        reqwest::Client::new()
            .post(format!("{base}/v1/charts/stats"))
            .json(body)
            .send()
            .await
            .expect("request")
    }

    async fn series(base: &str, body: &Value) -> Vec<Value> {
        let res = post(base, body).await;
        assert_eq!(res.status(), 200);
        let json: Value = res.json().await.expect("json");
        json["series"].as_array().expect("series").clone()
    }

    #[tokio::test]
    async fn memecoins_get_volume_txns_and_allowlisted_holders() {
        let (base, _) = app(&[LISTED]).await;

        let out = series(
            &base,
            &body(json!([onchain(LISTED, "BONK"), onchain(UNLISTED, "CAMP")])),
        )
        .await;

        assert_eq!(
            out[0],
            json!({"label": "BONK", "class": "memecoin", "volume_24h": 900.0, "holders": 1_000.0,
                "txns_24h": 200.0, "market_cap": null})
        );
        // Not on the allowlist, and nothing but `null` from CoinGecko for the rest.
        assert_eq!(
            out[1],
            json!({"label": "CAMP", "class": "memecoin", "volume_24h": null, "holders": null,
                "txns_24h": 6.0, "market_cap": null})
        );
    }

    #[tokio::test]
    async fn holders_are_fetched_only_for_allowlisted_mints_or_coin_ids() {
        let by_mint = app(&[LISTED]).await;
        let by_coin_id = app(&["bonk"]).await;
        let empty = app(&[]).await;
        let req = body(json!([onchain(LISTED, "BONK")]));

        for (app, holders) in [(&by_mint, 1_000.0), (&by_coin_id, 1_000.0)] {
            assert_eq!(series(&app.0, &req).await[0]["holders"], holders);
        }
        assert_eq!(series(&empty.0, &req).await[0]["holders"], Value::Null);

        let fetched_info =
            |paths: &Arc<Mutex<Vec<String>>>| paths.lock().expect("log").iter().any(|p| p.ends_with("/info"));
        assert!(fetched_info(&by_mint.1) && fetched_info(&by_coin_id.1));
        assert!(!fetched_info(&empty.1), "no allowlist, no holders call");
    }

    #[tokio::test]
    async fn stocks_and_crypto_get_volume_and_market_cap_in_one_call() {
        let (base, paths) = app(&[]).await;
        let req = body(json!([
            coin("tesla-xstock", "TSLAx"),
            coin("nvidia-xstock", "NVDAx"),
            coin("bitcoin", "BTC")
        ]));

        let out = series(&base, &req).await;

        assert_eq!(
            out[0],
            json!({"label": "TSLAx", "class": "stock", "volume_24h": 2_111_932.0, "holders": null,
                "txns_24h": null, "market_cap": 57_120_655.0})
        );
        // A `null` volume from CoinGecko stays `null`.
        assert_eq!(out[1]["class"], "stock");
        assert_eq!(out[1]["volume_24h"], Value::Null);
        assert_eq!(out[1]["market_cap"], 127_906_932.0);
        assert_eq!(out[2]["class"], "crypto");
        assert_eq!(out[2]["volume_24h"], 2e10);
        assert!(out.iter().all(|s| s.get("pe_ratio").is_none()));
        assert_eq!(*paths.lock().expect("log"), ["/coins/markets"]);
    }

    #[tokio::test]
    async fn missing_pools_are_null_not_errors() {
        let (base, _) = app(&[]).await;

        let out = series(&base, &body(json!([onchain(NO_POOLS, "X")]))).await;

        assert_eq!(out[0]["volume_24h"], 5.0);
        assert_eq!(out[0]["txns_24h"], Value::Null);
    }

    #[tokio::test]
    async fn repeating_a_request_costs_no_upstream_calls() {
        let (base, paths) = app(&[LISTED]).await;
        let req = body(json!([onchain(LISTED, "BONK"), coin("bitcoin", "BTC")]));
        series(&base, &req).await;
        let after_first = paths.lock().expect("log").len();

        series(&base, &req).await;

        assert!(after_first > 0);
        assert_eq!(paths.lock().expect("log").len(), after_first);
    }

    #[tokio::test]
    async fn bad_specs_are_400() {
        let (base, paths) = app(&[]).await;

        let res = post(&base, &body(json!([]))).await;

        assert_eq!(res.status(), 400);
        assert!(paths.lock().expect("log").is_empty());
    }
}
