//! Live prices for the home-page cards: fetched from CoinGecko, cached in `asset_prices`.

use std::{collections::HashMap, time::Duration};

use axum::{Json, extract::State};
use chrono::{DateTime, TimeDelta, Utc};
use serde::Deserialize;
use sqlx::{PgPool, types::Json as Jsonb};
use tokio_cron_scheduler::{Job, JobScheduler};

use crate::{
    api::{
        coingecko::{CoinGecko, fx::FX_PAIRS, parse},
        routes::AppState,
    },
    charts::logos,
    error::AppError,
    types::{AssetClass, AssetPrice, PricesResponse},
};

/// `(symbol, coin id)` of every xStock card (stocks and ETFs).
fn xstocks() -> impl Iterator<Item = (&'static str, &'static str)> {
    ASSETS
        .iter()
        .filter_map(|(symbol, class, source)| match (class, source) {
            (AssetClass::Stock | AssetClass::Etf, Source::Coin(id)) => Some((*symbol, *id)),
            _ => None,
        })
}

/// Card symbol (`TSLAx`) of an xStock coin id.
pub fn xstock_symbol(coin_id: &str) -> Option<&'static str> {
    xstocks().find(|(_, id)| *id == coin_id).map(|(symbol, _)| symbol)
}

/// True for a coin id that is a tokenised stock or ETF card.
pub fn is_tokenized_stock(coin_id: &str) -> bool {
    xstock_symbol(coin_id).is_some()
}

/// CoinGecko coin id of an xStock ticker such as `TSLAx`, ignoring case.
pub fn xstock_coin_id(symbol: &str) -> Option<&'static str> {
    xstocks()
        .find(|(s, _)| s.eq_ignore_ascii_case(symbol))
        .map(|(_, id)| id)
}

/// Seconds-first cron: at :00 and :30 of every minute.
const CRON: &str = "0/30 * * * * *";
/// Stored rows older than this are refreshed by the request that sees them.
const MAX_AGE: TimeDelta = TimeDelta::seconds(10);
const LIVE_TTL: Duration = Duration::from_secs(5);
/// Histories and 24h changes of the gold/silver crosses move slowly.
const HISTORY_TTL: Duration = Duration::from_secs(600);
const SPARKLINE_POINTS: usize = 40;
/// Currencies BTC is priced in to derive the gold and silver cards' change and sparkline.
const CURRENCIES: [&str; 3] = ["usd", "xau", "xag"];

/// Where a card's numbers come from.
enum Source {
    /// A CoinGecko coin id, priced in USD.
    Coin(&'static str),
    /// `rate[num] / rate[den]`: `/exchange_rates` quotes every currency per 1 BTC.
    Ratio(&'static str, &'static str),
}

// IBITx is not listed on CoinGecko (only Ondo/Dinari/bStocks/Reality IBIT tokens), so it is absent.
const ASSETS: [(&str, AssetClass, Source); 19] = [
    ("BTC", AssetClass::Crypto, Source::Coin("bitcoin")),
    ("ETH", AssetClass::Crypto, Source::Coin("ethereum")),
    ("SOL", AssetClass::Crypto, Source::Coin("solana")),
    ("BONK", AssetClass::Crypto, Source::Coin("bonk")),
    ("TSLAx", AssetClass::Stock, Source::Coin("tesla-xstock")),
    ("NVDAx", AssetClass::Stock, Source::Coin("nvidia-xstock")),
    ("AAPLx", AssetClass::Stock, Source::Coin("apple-xstock")),
    ("MSFTx", AssetClass::Stock, Source::Coin("microsoft-xstock")),
    ("METAx", AssetClass::Stock, Source::Coin("meta-xstock")),
    ("SPYx", AssetClass::Etf, Source::Coin("sp500-xstock")),
    ("QQQx", AssetClass::Etf, Source::Coin("nasdaq-xstock")),
    ("GLDx", AssetClass::Etf, Source::Coin("gold-xstock")),
    ("VTIx", AssetClass::Etf, Source::Coin("vanguard-xstock")),
    (FX_PAIRS[0].label, AssetClass::Forex, Source::Coin(FX_PAIRS[0].coin_id)),
    (FX_PAIRS[1].label, AssetClass::Forex, Source::Coin(FX_PAIRS[1].coin_id)),
    (FX_PAIRS[2].label, AssetClass::Forex, Source::Coin(FX_PAIRS[2].coin_id)),
    (FX_PAIRS[3].label, AssetClass::Forex, Source::Coin(FX_PAIRS[3].coin_id)),
    ("XAU", AssetClass::Commodity, Source::Ratio("usd", "xau")),
    ("XAG", AssetClass::Commodity, Source::Ratio("usd", "xag")),
];

#[derive(Deserialize)]
struct Market {
    id: String,
    current_price: f64,
    price_change_percentage_24h: f64,
    image: Option<String>,
    /// Only present when requested, and always in USD whatever `vs_currency` is.
    #[serde(default)]
    sparkline_in_7d: Sparkline,
}

#[derive(Default, Deserialize)]
struct Sparkline {
    price: Vec<f64>,
}

/// `/coins/{id}/market_chart` as `[ms, price]` points.
#[derive(Deserialize)]
struct Chart {
    prices: Vec<(f64, f64)>,
}

/// BTC priced in one currency: its 24h change and 7 days of hourly prices, oldest first.
struct Cross {
    change_pct: f64,
    prices: Vec<f64>,
}

#[derive(Deserialize)]
struct Rates {
    rates: HashMap<String, Rate>,
}

#[derive(Deserialize)]
struct Rate {
    value: f64,
}

/// `/coins/markets` rows for `ids` priced in `currency`, optionally with USD sparklines.
async fn markets(
    cg: &CoinGecko,
    currency: &str,
    ids: &[&str],
    sparkline: bool,
    ttl: Duration,
) -> Result<Vec<Market>, AppError> {
    let query = [
        ("vs_currency", currency.to_owned()),
        ("ids", ids.join(",")),
        ("sparkline", sparkline.to_string()),
    ];
    let body = cg.get("/coins/markets", &query, ttl).await?;
    parse(&body)
}

/// Bitcoin priced in `currency`: the change from `/coins/markets`, the history from `market_chart`
/// (the `/coins/markets` sparkline ignores `vs_currency`).
async fn btc_in(cg: &CoinGecko, currency: &str) -> Result<Cross, AppError> {
    let query = [("vs_currency", currency.to_owned()), ("days", "7".into())];
    let (rows, body) = tokio::try_join!(
        markets(cg, currency, &["bitcoin"], false, HISTORY_TTL),
        cg.get("/coins/bitcoin/market_chart", &query, HISTORY_TTL),
    )?;
    let chart: Chart = parse(&body)?;
    Ok(Cross {
        change_pct: rows
            .first()
            .ok_or_else(|| missing(currency))?
            .price_change_percentage_24h,
        prices: chart.prices.into_iter().map(|(_, price)| price).collect(),
    })
}

fn missing(what: &str) -> AppError {
    AppError::UpstreamUnavailable(format!("CoinGecko has no data for {what}"))
}

/// Newest-first points to every 4th point (7 days of hourly data becomes ~40), oldest first.
fn sparkline(newest_first: impl Iterator<Item = f64>) -> Vec<f64> {
    let mut points: Vec<f64> = newest_first.step_by(4).take(SPARKLINE_POINTS).collect();
    points.reverse();
    points
}

/// Builds every card from the CoinGecko responses. `btc_in` is BTC priced in each of [`CURRENCIES`].
/// The two price series of a pair are aligned from their newest point.
fn assemble(
    coins: &[Market],
    rates: &Rates,
    btc_in: &HashMap<&str, Cross>,
    now: DateTime<Utc>,
) -> Result<Vec<AssetPrice>, AppError> {
    let coin = |id: &str| coins.iter().find(|m| m.id == id).ok_or_else(|| missing(id));
    let btc = |code: &str| btc_in.get(code).ok_or_else(|| missing(code));
    let rate = |code: &str| rates.rates.get(code).map(|r| r.value).ok_or_else(|| missing(code));
    ASSETS
        .iter()
        .map(|(symbol, class, source)| {
            let (price, change_24h_pct, sparkline, logo_url) = match source {
                Source::Coin(id) => {
                    let m = coin(id)?;
                    let spark = sparkline(m.sparkline_in_7d.price.iter().rev().copied());
                    (m.current_price, m.price_change_percentage_24h, spark, m.image.clone())
                }
                Source::Ratio(num, den) => {
                    let (n, d) = (btc(num)?, btc(den)?);
                    // Both legs are BTC-denominated, so the pair moves by the ratio of their moves.
                    let change = ((1.0 + n.change_pct / 100.0) / (1.0 + d.change_pct / 100.0) - 1.0) * 100.0;
                    let pairs = n.prices.iter().rev().zip(d.prices.iter().rev());
                    (
                        rate(num)? / rate(den)?,
                        change,
                        sparkline(pairs.map(|(a, b)| a / b)),
                        None,
                    )
                }
            };
            Ok(AssetPrice {
                symbol: (*symbol).to_owned(),
                class: *class,
                price,
                change_24h_pct,
                sparkline,
                logo_url,
                updated_at: now,
            })
        })
        .collect()
}

/// Every card, from two live calls (`/coins/markets` and `/exchange_rates`) plus the slow-moving
/// BTC crosses (two calls per currency), which are cached for [`HISTORY_TTL`].
async fn fetch(cg: &CoinGecko, now: DateTime<Utc>) -> Result<Vec<AssetPrice>, AppError> {
    let ids: Vec<&str> = ASSETS
        .iter()
        .filter_map(|(_, _, source)| match source {
            Source::Coin(id) => Some(*id),
            Source::Ratio(..) => None,
        })
        .collect();
    let (coins, rates, crosses) = tokio::try_join!(
        markets(cg, "usd", &ids, true, LIVE_TTL),
        async {
            let body = cg.get("/exchange_rates", &[], LIVE_TTL).await?;
            parse::<Rates>(&body)
        },
        futures::future::try_join_all(CURRENCIES.map(|code| btc_in(cg, code))),
    )?;
    assemble(&coins, &rates, &CURRENCIES.into_iter().zip(crosses).collect(), now)
}

/// True when every card is stored and the oldest row is at most [`MAX_AGE`] old.
fn is_fresh(rows: &[AssetPrice], now: DateTime<Utc>) -> bool {
    rows.len() == ASSETS.len() && rows.iter().all(|r| now - r.updated_at <= MAX_AGE)
}

/// Stored rows in card order.
async fn stored(pool: &PgPool) -> Result<Vec<AssetPrice>, AppError> {
    let Jsonb(mut rows) = sqlx::query_scalar::<_, Jsonb<Vec<AssetPrice>>>(
        "select coalesce(jsonb_agg(to_jsonb(p)), '[]') from asset_prices p",
    )
    .fetch_one(pool)
    .await?;
    rows.sort_by_key(|r| ASSETS.iter().position(|a| a.0 == r.symbol));
    Ok(rows)
}

async fn upsert(pool: &PgPool, rows: &[AssetPrice]) -> Result<(), AppError> {
    sqlx::query(
        "insert into asset_prices (symbol, class, price, change_24h_pct, sparkline, logo_url, updated_at) \
         select symbol, class, price, change_24h_pct, sparkline, logo_url, updated_at \
         from jsonb_to_recordset($1) as r(symbol text, class text, price float8, \
             change_24h_pct float8, sparkline jsonb, logo_url text, updated_at timestamptz) \
         on conflict (symbol) do update set class = excluded.class, price = excluded.price, \
             change_24h_pct = excluded.change_24h_pct, sparkline = excluded.sparkline, \
             logo_url = excluded.logo_url, updated_at = excluded.updated_at",
    )
    .bind(Jsonb(rows))
    .execute(pool)
    .await?;
    Ok(())
}

/// The stored rows if there is a database and they are fresh.
async fn fresh(state: &AppState) -> Result<Option<Vec<AssetPrice>>, AppError> {
    let Some(pool) = &state.db else { return Ok(None) };
    let rows = stored(pool).await?;
    Ok(is_fresh(&rows, Utc::now()).then_some(rows))
}

/// Fetches every card and stores it. On failure nothing is written, so old rows survive.
/// Callers hold `AppState::price_flight`.
async fn refresh(state: &AppState) -> Result<Vec<AssetPrice>, AppError> {
    let rows = fetch(&state.cg, Utc::now()).await?;
    if let Some(pool) = &state.db {
        upsert(pool, &rows).await?;
    }
    Ok(rows)
}

/// `GET /v1/prices` (public): stored rows when fresh, else one shared CoinGecko fetch.
pub async fn prices(State(state): State<AppState>) -> Result<Json<PricesResponse>, AppError> {
    if let Some(prices) = fresh(&state).await? {
        return Ok(Json(PricesResponse { prices }));
    }
    // Single flight: requests that queue here re-check and find the winner's rows.
    let _flight = state.price_flight.lock().await;
    let prices = match fresh(&state).await? {
        Some(prices) => prices,
        None => refresh(&state).await?,
    };
    Ok(Json(PricesResponse { prices }))
}

/// Keeps `coin_logos` stocked with the top coins. CoinGecko is asked at most once an hour (its
/// cache), and unchanged rows are not rewritten. A failure only costs the next chart a lookup.
async fn seed_logos(state: &AppState) {
    let Some(pool) = &state.db else { return };
    if let Err(e) = logos::seed_top(&state.cg, pool).await {
        tracing::error!(error = %e, "coin logo seeding failed");
    }
}

/// Starts the 30-second refresh job (and seeds the logos once now); call `shutdown()` on the
/// result to stop it.
pub async fn start(state: AppState) -> anyhow::Result<JobScheduler> {
    let seed_state = state.clone();
    tokio::spawn(async move { seed_logos(&seed_state).await });
    let scheduler = JobScheduler::new().await?;
    scheduler
        .add(Job::new_async(CRON, move |_, _| {
            let state = state.clone();
            Box::pin(async move {
                // Skip while the previous tick (or a stale request) is still fetching.
                let Ok(_flight) = state.price_flight.try_lock() else {
                    return;
                };
                if let Err(e) = refresh(&state).await {
                    tracing::error!(error = %e, "price refresh failed, keeping previous rows");
                }
                seed_logos(&state).await;
            })
        })?)
        .await?;
    scheduler.start().await?;
    Ok(scheduler)
}

#[cfg(test)]
mod tests {
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    use axum::{
        Router,
        extract::{Query, State},
        http::StatusCode,
        routing::get,
    };
    use serde_json::{Value, json};

    use super::*;
    use crate::testutil::{reset_db, serve, spawn_app, state_with};

    /// BTC per currency in the mock: 1 BTC = 50k USD = 46k EUR = 13 XAU, and so on.
    fn btc_value(code: &str) -> f64 {
        match code {
            "usd" => 50_000.0,
            "xau" => 13.0,
            "xag" => 1_000.0,
            other => panic!("unexpected currency {other}"),
        }
    }

    /// The USD leg moves +2% in 24h, every other leg +1%.
    fn change_pct(code: &str) -> f64 {
        if code == "usd" { 2.0 } else { 1.0 }
    }

    /// Hourly BTC price in `code`: every currency wobbles at its own frequency, so no two series
    /// share a shape.
    fn chart_price(code: &str, hour: u32) -> f64 {
        let freq = 0.1 * (CURRENCIES.iter().position(|c| *c == code).expect("currency") + 1) as f64;
        btc_value(code) * (1.0 + 0.01 * (freq * f64::from(hour)).sin())
    }

    fn cross(code: &str) -> Cross {
        Cross {
            change_pct: change_pct(code),
            prices: (0..169).map(|hour| chart_price(code, hour)).collect(),
        }
    }

    /// Mock `/coins/markets` row. Like the real API, the sparkline is in USD whatever the currency.
    fn market_json(id: &str, code: &str, sparkline: bool) -> Value {
        // JPY/USD (JPYSC) is a yen stablecoin: a tiny USD price must survive parsing and serialising.
        let price = if id == "jpysc" { 0.0062 } else { btc_value(code) };
        let mut row = json!({"id": id, "current_price": price,
            "price_change_percentage_24h": change_pct(code), "image": format!("https://img.test/{id}.png")});
        if sparkline {
            let usd: Vec<f64> = (0..168).map(|i| 50_000.0 * (1.0 + f64::from(i) / 1_000.0)).collect();
            row["sparkline_in_7d"] = json!({"price": usd});
        }
        row
    }

    /// Mock CoinGecko counting `/exchange_rates` calls; `fail` makes `/coins/markets` a 500.
    async fn mock_cg(fail: bool) -> (CoinGecko, Arc<AtomicUsize>) {
        let hits = Arc::new(AtomicUsize::new(0));
        let app = Router::new()
            .route(
                "/coins/markets",
                get(move |Query(q): Query<HashMap<String, String>>| async move {
                    if fail {
                        return Err(StatusCode::INTERNAL_SERVER_ERROR);
                    }
                    let rows: Vec<Value> = q["ids"]
                        .split(',')
                        .map(|id| market_json(id, &q["vs_currency"], q["sparkline"] == "true"))
                        .collect();
                    Ok(axum::Json(rows))
                }),
            )
            .route(
                "/coins/bitcoin/market_chart",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    assert_eq!(q["days"], "7");
                    let prices: Vec<Value> = (0..169)
                        .map(|hour| {
                            json!([
                                1_700_000_000_000_u64 + u64::from(hour) * 3_600_000,
                                chart_price(&q["vs_currency"], hour)
                            ])
                        })
                        .collect();
                    axum::Json(json!({ "prices": prices }))
                }),
            )
            .route(
                "/exchange_rates",
                get(|State(hits): State<Arc<AtomicUsize>>| async move {
                    hits.fetch_add(1, Ordering::SeqCst);
                    let rates: HashMap<_, _> = ["usd", "xau", "xag"]
                        .map(|c| (c, json!({"value": btc_value(c)})))
                        .into();
                    axum::Json(json!({ "rates": rates }))
                }),
            )
            .with_state(hits.clone());
        let cg = CoinGecko::new("test-key".into())
            .expect("client")
            .with_base_url(&serve(app).await);
        (cg, hits)
    }

    fn row(symbol: &str, age_secs: i64) -> AssetPrice {
        AssetPrice {
            symbol: symbol.into(),
            class: AssetClass::Crypto,
            price: 1.0,
            change_24h_pct: 0.0,
            sparkline: vec![1.0],
            logo_url: None,
            updated_at: Utc::now() - TimeDelta::seconds(age_secs),
        }
    }

    fn full_set(oldest_age_secs: i64) -> Vec<AssetPrice> {
        let mut rows: Vec<_> = ASSETS.iter().map(|a| row(a.0, 0)).collect();
        rows[0].updated_at = Utc::now() - TimeDelta::seconds(oldest_age_secs);
        rows
    }

    #[test]
    fn assembles_every_card_from_coingecko_shapes() {
        let coins: Vec<Market> = ASSETS
            .iter()
            .filter_map(|(_, _, s)| match s {
                Source::Coin(id) => Some(serde_json::from_value(market_json(id, "usd", true)).expect("market row")),
                Source::Ratio(..) => None,
            })
            .collect();
        let rates = Rates {
            rates: CURRENCIES.map(|c| (c.to_owned(), Rate { value: btc_value(c) })).into(),
        };
        let crosses: HashMap<&str, Cross> = CURRENCIES.into_iter().map(|c| (c, cross(c))).collect();

        let rows = assemble(&coins, &rates, &crosses, Utc::now()).expect("assemble");

        assert_eq!(rows.len(), 19);
        let by = |s: &str| rows.iter().find(|r| r.symbol == s).expect(s);
        assert_eq!(by("BTC").price, 50_000.0);
        assert_eq!(by("BTC").change_24h_pct, 2.0);
        // The forex slot is four USD stablecoins priced like any other coin, in this order.
        let forex: Vec<&str> = rows
            .iter()
            .filter(|r| r.class == AssetClass::Forex)
            .map(|r| r.symbol.as_str())
            .collect();
        assert_eq!(forex, ["EUR/USD", "JPY/USD", "GBP/USD", "AUD/USD"]);
        assert_eq!(by("EUR/USD").price, 50_000.0);
        assert_eq!(by("EUR/USD").change_24h_pct, 2.0);
        // A tiny price is kept exactly, in the struct and on the wire.
        assert_eq!(by("JPY/USD").price, 0.0062);
        let wire = serde_json::to_value(by("JPY/USD")).expect("serialise");
        assert_eq!(wire["price"], 0.0062);
        assert!(by("JPY/USD").sparkline.len() == SPARKLINE_POINTS);
        // Gold and silver are still BTC ratios.
        assert!((by("XAU").price - 50_000.0 / 13.0).abs() < 1e-9);
        assert_eq!(by("XAU").class, AssetClass::Commodity);
        // USD leg +2%, XAU leg +1%: gold in USD moves 1.02 / 1.01 - 1.
        assert!((by("XAU").change_24h_pct - (1.02 / 1.01 - 1.0) * 100.0).abs() < 1e-9);
        for r in &rows {
            assert_eq!(r.sparkline.len(), SPARKLINE_POINTS, "{}", r.symbol);
        }
        for r in rows.iter().filter(|r| r.class == AssetClass::Commodity) {
            let first = r.sparkline[0];
            assert!(
                r.sparkline.iter().any(|p| (p - first).abs() > 1e-4 * first),
                "{} is flat",
                r.symbol
            );
        }
        for (symbol, class, source) in &ASSETS {
            let logo = by(symbol).logo_url.as_deref();
            match source {
                Source::Coin(id) => assert_eq!(logo, Some(format!("https://img.test/{id}.png").as_str()), "{symbol}"),
                Source::Ratio(..) => assert_eq!(logo, None, "{symbol} ({class:?})"),
            }
        }
        // Every 4th of the 169 hourly points, newest (hour 168) last: hour 12 is the oldest kept.
        let xau = &by("XAU").sparkline;
        for (point, hour) in [(xau[0], 12), (xau[SPARKLINE_POINTS - 1], 168)] {
            assert!((point - chart_price("usd", hour) / chart_price("xau", hour)).abs() < 1e-12);
        }
        // Oldest first: BTC's mock series rises with the index.
        assert!(by("BTC").sparkline[0] < by("BTC").sparkline[SPARKLINE_POINTS - 1]);
    }

    #[test]
    fn missing_coin_fails_the_whole_batch() {
        let rates = Rates { rates: HashMap::new() };
        assert!(assemble(&[], &rates, &HashMap::new(), Utc::now()).is_err());
    }

    #[test]
    fn xstock_tickers_map_to_their_coin_ids_in_any_case() {
        let expected = [
            ("TSLAx", "tesla-xstock"),
            ("NVDAx", "nvidia-xstock"),
            ("AAPLx", "apple-xstock"),
            ("MSFTx", "microsoft-xstock"),
            ("METAx", "meta-xstock"),
            ("SPYx", "sp500-xstock"),
            ("QQQx", "nasdaq-xstock"),
            ("GLDx", "gold-xstock"),
            ("VTIx", "vanguard-xstock"),
        ];
        for (symbol, id) in expected {
            assert_eq!(xstock_symbol(id), Some(symbol));
            assert_eq!(xstock_coin_id(symbol), Some(id));
            assert_eq!(xstock_coin_id(&symbol.to_uppercase()), Some(id));
            assert_eq!(xstock_coin_id(&symbol.to_lowercase()), Some(id));
        }
        // Plain tickers, crypto and forex cards are not xStocks.
        for symbol in ["TSLA", "SPY", "BTC", "BONK", "EUR/USD", "XAU", ""] {
            assert_eq!(xstock_coin_id(symbol), None, "{symbol}");
        }
    }

    #[test]
    fn stocks_and_etfs_are_tokenized_but_crypto_and_unknown_ids_are_not() {
        assert!(is_tokenized_stock("tesla-xstock"));
        assert!(is_tokenized_stock("sp500-xstock"));
        assert!(!is_tokenized_stock("bitcoin"));
        assert!(!is_tokenized_stock("dogwifcoin"));
    }

    #[test]
    fn fresh_needs_every_card_within_ten_seconds() {
        let now = Utc::now();
        assert!(is_fresh(&full_set(0), now));
        assert!(is_fresh(&full_set(9), now));
        assert!(!is_fresh(&full_set(11), now));
        assert!(!is_fresh(&[], now));
        assert!(!is_fresh(&full_set(0)[1..], now));
    }

    #[tokio::test]
    async fn serves_prices_without_a_database() {
        let mut state = state_with(false, None).await;
        state.cg = mock_cg(false).await.0;
        let base = spawn_app(state).await;

        let res = reqwest::get(format!("{base}/v1/prices")).await.expect("request");

        assert_eq!(res.status(), 200);
        let body: Value = res.json().await.expect("json");
        assert_eq!(body["prices"].as_array().expect("prices").len(), 19);
        assert_eq!(body["prices"][0]["symbol"], "BTC");
        assert_eq!(body["prices"][0]["class"], "crypto");
    }

    #[tokio::test]
    async fn upstream_failure_is_a_503() {
        let mut state = state_with(false, None).await;
        state.cg = mock_cg(true).await.0;
        let base = spawn_app(state).await;

        let res = reqwest::get(format!("{base}/v1/prices")).await.expect("request");

        assert_eq!(res.status(), 503);
    }

    #[tokio::test]
    #[ignore = "needs TEST_DATABASE_URL, run scripts/test-db.sh"]
    async fn stale_requests_share_one_fetch_and_fresh_rows_come_from_the_db() {
        let pool = reset_db().await;
        let mut state = state_with(false, Some(pool.clone())).await;
        let (cg, hits) = mock_cg(false).await;
        state.cg = cg;

        let responses = futures::future::join_all((0..10).map(|_| prices(State(state.clone())))).await;

        assert!(responses.iter().all(|r| r.as_ref().expect("ok").0.prices.len() == 19));
        assert_eq!(hits.load(Ordering::SeqCst), 1, "ten stale requests, one CoinGecko call");
        let rows = stored(&pool).await.expect("stored");
        assert_eq!(rows.len(), 19);
        assert_eq!(
            rows.iter().filter(|r| r.logo_url.is_some()).count(),
            17,
            "coin logos survive the DB"
        );
        assert!(
            rows.iter()
                .filter(|r| r.logo_url.is_none())
                .all(|r| r.class == AssetClass::Commodity),
            "only gold and silver have no logo"
        );

        let _ = prices(State(state.clone())).await.expect("fresh");
        assert_eq!(hits.load(Ordering::SeqCst), 1, "fresh rows are served from the DB");

        sqlx::query("update asset_prices set updated_at = now() - interval '1 minute'")
            .execute(&pool)
            .await
            .expect("age rows");
        assert!(!is_fresh(&stored(&pool).await.expect("stored"), Utc::now()));
        let _ = prices(State(state.clone())).await.expect("refetch");
        assert!(is_fresh(&stored(&pool).await.expect("stored"), Utc::now()));
    }

    #[tokio::test]
    #[ignore = "needs TEST_DATABASE_URL, run scripts/test-db.sh"]
    async fn failed_refresh_keeps_previous_rows() {
        let pool = reset_db().await;
        let mut state = state_with(false, Some(pool.clone())).await;
        state.cg = mock_cg(false).await.0;
        refresh(&state).await.expect("first refresh");
        let before = stored(&pool).await.expect("stored");
        state.cg = mock_cg(true).await.0;

        assert!(refresh(&state).await.is_err());

        assert_eq!(stored(&pool).await.expect("stored"), before);
    }
}
