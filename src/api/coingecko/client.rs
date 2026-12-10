//! CoinGecko Analyst/Pro client with a per-entry-TTL response cache (ARCHITECTURE §4.2, §6).

use std::{
    collections::{BTreeMap, HashMap},
    sync::Arc,
    time::{Duration, Instant},
};

use moka::{Expiry, future::Cache};
use serde::Deserialize;
use serde_json::Value;

use crate::{
    error::AppError,
    types::{Candle, Resolution},
};

const BASE_URL: &str = "https://pro-api.coingecko.com/api/v3";
const SEARCH_TTL: Duration = Duration::from_secs(600);
const COIN_TTL: Duration = Duration::from_secs(3_600);
const WALLET_TTL: Duration = Duration::from_secs(60);
const MAX_PAGES: usize = 8;
const MAX_CANDLES: i64 = 3_000;
const HOURLY_CHUNK_SECS: i64 = 100 * 86_400;

impl Resolution {
    /// Candle width in seconds.
    pub fn secs(self) -> i64 {
        match self {
            Self::M15 => 900,
            Self::Hour => 3_600,
            Self::H4 => 14_400,
            Self::Day => 86_400,
        }
    }

    /// Picks the finest resolution that keeps a range within [`MAX_CANDLES`].
    pub fn pick(span_secs: i64) -> Self {
        [Self::M15, Self::Hour, Self::H4]
            .into_iter()
            .find(|r| span_secs / r.secs() <= MAX_CANDLES)
            .unwrap_or(Self::Day)
    }

    /// OHLCV `(timeframe, aggregate)` path/query parameters.
    fn onchain_params(self) -> (&'static str, u32) {
        match self {
            Self::M15 => ("minute", 15),
            Self::Hour => ("hour", 1),
            Self::H4 => ("hour", 4),
            Self::Day => ("day", 1),
        }
    }
}

/// Cache TTL for a response whose newest requested instant is `end_ts` (§6).
pub fn ttl(end_ts: i64, now_ts: i64, res: Resolution) -> Duration {
    if end_ts < now_ts - 2 * 86_400 {
        Duration::from_secs(24 * 3_600)
    } else if res == Resolution::Day {
        Duration::from_secs(15 * 60)
    } else {
        Duration::from_secs(60)
    }
}

#[derive(Clone)]
struct Entry {
    body: Arc<Value>,
    ttl: Duration,
}

struct PerEntryTtl;

impl Expiry<String, Entry> for PerEntryTtl {
    fn expire_after_create(&self, _: &String, v: &Entry, _: Instant) -> Option<Duration> {
        Some(v.ttl)
    }
}

/// `(unix seconds, value)` samples.
type Points = Vec<(i64, f64)>;

/// A fetched series with the 24h volume ending at its last candle (see [`Stats`]).
///
/// [`Stats`]: crate::types::Stats
pub struct Fetched {
    pub candles: Vec<Candle>,
    pub volume_24h: f64,
}

/// Cached CoinGecko HTTP client.
#[derive(Clone)]
pub struct CoinGecko {
    http: reqwest::Client,
    key: Arc<str>,
    base_url: Arc<str>,
    cache: Cache<String, Entry>,
}

impl CoinGecko {
    pub fn new(api_key: String) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder().timeout(Duration::from_secs(15)).build()?,
            key: api_key.into(),
            base_url: BASE_URL.into(),
            cache: Cache::builder().max_capacity(2_000).expire_after(PerEntryTtl).build(),
        })
    }

    /// Points the client at another host (tests).
    #[cfg(test)]
    pub fn with_base_url(mut self, base_url: &str) -> Self {
        self.base_url = base_url.into();
        self
    }

    /// GET `path` with `query`, cached under `path?query` for `ttl`.
    pub async fn get(&self, path: &str, query: &[(&str, String)], ttl: Duration) -> Result<Arc<Value>, AppError> {
        let qs = query
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("&");
        let cache_key = format!("{path}?{qs}");
        let entry = self
            .cache
            .try_get_with(cache_key, async {
                let res = self
                    .http
                    .get(format!("{}{path}", self.base_url))
                    .header("x-cg-pro-api-key", &*self.key)
                    .query(query)
                    .send()
                    .await
                    .map_err(|e| {
                        tracing::error!(path, error = %e, "coingecko request failed");
                        AppError::UpstreamUnavailable("CoinGecko is unreachable".into())
                    })?;
                let status = res.status();
                if !status.is_success() {
                    tracing::error!(path, status = status.as_u16(), "coingecko error status");
                    return Err(if status == reqwest::StatusCode::NOT_FOUND {
                        AppError::token_not_found("CoinGecko has no data for this token")
                    } else {
                        AppError::UpstreamUnavailable(format!("CoinGecko returned {status}"))
                    });
                }
                let body = res.json::<Value>().await.map_err(|e| {
                    tracing::error!(path, error = %e, "coingecko body not json");
                    AppError::UpstreamUnavailable("CoinGecko sent an unreadable response".into())
                })?;
                Ok::<_, AppError>(Entry {
                    body: Arc::new(body),
                    ttl,
                })
            })
            .await
            .map_err(|e| (*e).clone())?;
        Ok(entry.body)
    }

    /// `/search` coins, ranked by market cap.
    pub async fn search(&self, query: &str) -> Result<Vec<SearchCoin>, AppError> {
        let body = self.get("/search", &[("query", query.to_owned())], SEARCH_TTL).await?;
        Ok(parse::<SearchResponse>(&body)?.coins)
    }

    /// The coin's Solana mint, if CoinGecko lists one.
    pub async fn solana_mint(&self, coin_id: &str) -> Result<Option<String>, AppError> {
        let query = [
            ("localization", "false".to_owned()),
            ("tickers", "false".into()),
            ("market_data", "false".into()),
            ("community_data", "false".into()),
            ("developer_data", "false".into()),
        ];
        let body = self.get(&format!("/coins/{coin_id}"), &query, COIN_TTL).await?;
        Ok(parse::<CoinDetail>(&body)?
            .platforms
            .remove("solana")
            .flatten()
            .filter(|a| !a.is_empty()))
    }

    async fn onchain_attributes(&self, mint: &str) -> Result<OnchainTokenAttributes, AppError> {
        let path = format!("/onchain/networks/solana/tokens/{mint}");
        let body = self.get(&path, &[], COIN_TTL).await?;
        Ok(parse::<OnchainToken>(&body)?.data.attributes)
    }

    /// `(name, symbol)` of a Solana token by mint.
    pub async fn onchain_token(&self, mint: &str) -> Result<(String, String), AppError> {
        let a = self.onchain_attributes(mint).await?;
        Ok((a.name, a.symbol))
    }

    /// Logo of a Solana token by mint. `None` if it has none or the lookup fails.
    pub async fn onchain_image(&self, mint: &str) -> Option<String> {
        // CoinGecko answers `missing.png` (not a URL) for tokens without a logo.
        let image = self.onchain_attributes(mint).await.ok()?.image_url?;
        image.starts_with("http").then_some(image)
    }

    /// Logo per coin id for the rows of one cached `/coins/markets` call (`vs_currency=usd` is added).
    pub async fn market_images(&self, query: &[(&str, String)]) -> Result<HashMap<String, String>, AppError> {
        let query = [&[("vs_currency", "usd".to_owned())], query].concat();
        let body = self.get("/coins/markets", &query, COIN_TTL).await?;
        Ok(parse::<Vec<MarketImage>>(&body)?
            .into_iter()
            .filter_map(|m| Some((m.id, m.image?)))
            .collect())
    }

    /// Logos of `ids` in one call. Empty if the call fails: a logo is never worth an error.
    pub async fn coin_images(&self, ids: &[&str]) -> HashMap<String, String> {
        if ids.is_empty() {
            return HashMap::new();
        }
        self.market_images(&[("ids", ids.join(","))]).await.unwrap_or_default()
    }

    /// One page of a wallet's trades in `[from, to]` (at most 30 days apart).
    pub async fn wallet_trades(
        &self,
        wallet: &str,
        token: &str,
        window: (i64, i64),
        cursor: Option<&str>,
    ) -> Result<Arc<Value>, AppError> {
        let minute = |t: i64| {
            chrono::DateTime::from_timestamp(t, 0)
                .unwrap_or_default()
                .format("%Y-%m-%dT%H:%M")
                .to_string()
        };
        let mut query = vec![
            ("token", token.to_owned()),
            ("from", minute(window.0)),
            ("to", minute(window.1)),
            ("per_page", "300".into()),
        ];
        if let Some(c) = cursor {
            query.push(("cursor", c.to_owned()));
        }
        let path = format!("/onchain/networks/solana/wallets/{wallet}/trades");
        self.get(&path, &query, WALLET_TTL).await
    }

    /// One page of a wallet's all-time Solana PnL.
    pub async fn wallet_pnl(&self, wallet: &str, page: u32) -> Result<Arc<Value>, AppError> {
        let query = [
            ("networks", "solana".to_owned()),
            ("sort", "total_buy_usd_desc".into()),
            ("per_page", "300".into()),
            ("page", page.to_string()),
        ];
        self.get(&format!("/onchain/wallets/{wallet}/pnl"), &query, WALLET_TTL)
            .await
    }

    /// Onchain token candles from the most liquid pool, paged back with `before_timestamp`.
    pub async fn onchain_candles(
        &self,
        network: &str,
        address: &str,
        from: i64,
        to: i64,
        res: Resolution,
        now: i64,
    ) -> Result<Fetched, AppError> {
        let (timeframe, aggregate) = res.onchain_params();
        let path = format!("/onchain/networks/{network}/tokens/{address}/ohlcv/{timeframe}");
        let mut all = Vec::new();
        let mut before = to;
        for _ in 0..MAX_PAGES {
            let query = [
                ("aggregate", aggregate.to_string()),
                ("before_timestamp", before.to_string()),
                ("limit", "1000".into()),
                // Explicit: `token` would price in the pool's quote token (SOL, say), not USD.
                ("currency", "usd".into()),
            ];
            let body = self.get(&path, &query, ttl(before, now, res)).await?;
            let page = parse_ohlcv(&body)?;
            let Some(oldest) = page.iter().map(|c| c.0).min() else {
                break;
            };
            all.extend(page);
            if oldest <= from {
                break;
            }
            before = oldest - 1;
        }
        let candles = finish(all, from, res);
        Ok(Fetched {
            volume_24h: trailing_volume(&candles),
            candles,
        })
    }

    /// CEX coin series from `market_chart/range`, bucketed into `res` candles.
    pub async fn coin_candles(
        &self,
        id: &str,
        from: i64,
        to: i64,
        res: Resolution,
        now: i64,
    ) -> Result<Fetched, AppError> {
        let path = format!("/coins/{id}/market_chart/range");
        // Hourly data is capped at 100 days per request; daily has no such cap.
        let (interval, chunk) = if res == Resolution::Day {
            ("daily", to - from)
        } else {
            ("hourly", HOURLY_CHUNK_SECS)
        };
        let (mut prices, mut volumes) = (Vec::new(), Vec::new());
        let mut start = from;
        while start < to {
            let end = (start + chunk).min(to);
            let query = [
                ("vs_currency", "usd".to_string()),
                ("from", start.to_string()),
                ("to", end.to_string()),
                ("interval", interval.to_string()),
            ];
            let body = self.get(&path, &query, ttl(end, now, res)).await?;
            let (p, v) = parse_market_chart(&body)?;
            prices.extend(p);
            volumes.extend(v);
            start = end;
        }
        // total_volumes is a rolling 24h total, so only its newest sample is meaningful.
        let volume_24h = volumes.into_iter().max_by_key(|v| v.0).map_or(0.0, |v| v.1);
        Ok(Fetched {
            candles: finish(bucket(prices, res), from, res),
            volume_24h,
        })
    }
}

pub fn parse<T: serde::de::DeserializeOwned>(body: &Value) -> Result<T, AppError> {
    T::deserialize(body).map_err(|e| {
        tracing::error!(error = %e, "unexpected coingecko response shape");
        AppError::UpstreamUnavailable("CoinGecko sent an unexpected response".into())
    })
}

/// A `/search` coin hit.
#[derive(Debug, Clone, Deserialize)]
pub struct SearchCoin {
    pub id: String,
    pub name: String,
    pub symbol: String,
    pub market_cap_rank: Option<u32>,
    /// Logo URL; `null` or absent for some coins.
    pub large: Option<String>,
}

#[derive(Deserialize)]
struct SearchResponse {
    coins: Vec<SearchCoin>,
}

#[derive(Deserialize)]
struct CoinDetail {
    #[serde(default)]
    platforms: BTreeMap<String, Option<String>>,
}

#[derive(Deserialize)]
struct OnchainToken {
    data: OnchainTokenData,
}
#[derive(Deserialize)]
struct OnchainTokenData {
    attributes: OnchainTokenAttributes,
}
#[derive(Deserialize)]
struct OnchainTokenAttributes {
    name: String,
    symbol: String,
    image_url: Option<String>,
}

#[derive(Deserialize)]
struct MarketImage {
    id: String,
    image: Option<String>,
}

/// Sorts ascending, drops duplicate timestamps and candles that end before `from`.
fn finish(mut candles: Vec<Candle>, from: i64, res: Resolution) -> Vec<Candle> {
    candles.sort_by_key(|c| c.0);
    candles.dedup_by_key(|c| c.0);
    candles.retain(|c| c.0 + res.secs() > from);
    candles
}

#[derive(Deserialize)]
struct OhlcvResponse {
    data: OhlcvData,
}
#[derive(Deserialize)]
struct OhlcvData {
    attributes: OhlcvAttributes,
}
#[derive(Deserialize)]
struct OhlcvAttributes {
    ohlcv_list: Vec<(f64, f64, f64, f64, f64, f64)>,
}

/// Parses `data.attributes.ohlcv_list` (newest first, `[t, o, h, l, c, v]`).
pub fn parse_ohlcv(body: &Value) -> Result<Vec<Candle>, AppError> {
    let r = OhlcvResponse::deserialize(body).map_err(|e| {
        tracing::error!(error = %e, "unexpected ohlcv response shape");
        AppError::UpstreamUnavailable("CoinGecko sent an unexpected response".into())
    })?;
    Ok(r.data
        .attributes
        .ohlcv_list
        .into_iter()
        .map(|(t, o, h, l, c, v)| Candle(t as i64, o, h, l, c, v))
        .collect())
}

#[derive(Deserialize)]
struct MarketChart {
    prices: Vec<(f64, f64)>,
    total_volumes: Vec<(f64, f64)>,
}

/// Parses `prices` and `total_volumes` as `(unix seconds, value)` pairs (the API sends ms).
pub fn parse_market_chart(body: &Value) -> Result<(Points, Points), AppError> {
    let r = MarketChart::deserialize(body).map_err(|e| {
        tracing::error!(error = %e, "unexpected market_chart response shape");
        AppError::UpstreamUnavailable("CoinGecko sent an unexpected response".into())
    })?;
    let secs = |v: Vec<(f64, f64)>| v.into_iter().map(|(t, x)| ((t / 1000.0) as i64, x)).collect();
    Ok((secs(r.prices), secs(r.total_volumes)))
}

/// Sum of the volume of the candles in the 24h that end with the last candle. Needs ascending,
/// non-empty-or-empty `candles`; an empty slice gives 0.
pub fn trailing_volume(candles: &[Candle]) -> f64 {
    let Some(last) = candles.last() else {
        return 0.0;
    };
    candles.iter().filter(|c| c.0 > last.0 - 86_400).map(|c| c.5).sum()
}

/// Buckets price points into OHLC candles with `v = 0`: market_chart only has a rolling 24h
/// volume, which cannot be split per candle. Empty buckets are skipped.
pub fn bucket(mut prices: Vec<(i64, f64)>, res: Resolution) -> Vec<Candle> {
    let step = res.secs();
    prices.sort_by_key(|p| p.0);
    let mut out: BTreeMap<i64, Candle> = BTreeMap::new();
    for (t, p) in prices {
        let start = t - t % step;
        out.entry(start)
            .and_modify(|c| {
                c.2 = c.2.max(p);
                c.3 = c.3.min(p);
                c.4 = p;
            })
            .or_insert(Candle(start, p, p, p, p, 0.0));
    }
    out.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picker_boundaries() {
        let d = 86_400;
        assert_eq!(Resolution::pick(31 * d), Resolution::M15);
        assert_eq!(Resolution::pick(32 * d), Resolution::Hour);
        assert_eq!(Resolution::pick(125 * d), Resolution::Hour);
        assert_eq!(Resolution::pick(126 * d), Resolution::H4);
        assert_eq!(Resolution::pick(500 * d), Resolution::H4);
        assert_eq!(Resolution::pick(501 * d), Resolution::Day);
    }

    #[test]
    fn ttl_tiers() {
        let now = 1_800_000_000;
        assert_eq!(
            ttl(now - 3 * 86_400, now, Resolution::Hour),
            Duration::from_secs(86_400)
        );
        assert_eq!(ttl(now, now, Resolution::Hour), Duration::from_secs(60));
        assert_eq!(ttl(now, now, Resolution::Day), Duration::from_secs(900));
    }

    #[test]
    fn parses_ohlcv_fixture() {
        let body: Value = serde_json::from_str(include_str!("../../../fixtures/ohlcv.json")).unwrap();
        let c = parse_ohlcv(&body).unwrap();
        assert_eq!(c.len(), 2);
        assert_eq!(
            c[0],
            Candle(
                1779926400,
                82.26780088646034,
                83.8971583220568,
                79.9616,
                80.4112417847994,
                31314919.221351475
            )
        );
        assert!(parse_ohlcv(&serde_json::json!({"data": {}})).is_err());
    }

    #[test]
    fn buckets_market_chart_fixture() {
        let body: Value = serde_json::from_str(include_str!("../../../fixtures/market_chart.json")).unwrap();
        let (p, v) = parse_market_chart(&body).unwrap();
        assert_eq!(p[0].0, 3_600);
        assert_eq!(v.iter().map(|x| x.0).max(), Some(21_600));
        let c = bucket(p, Resolution::H4);
        // points at 1h,2h,3h fall in bucket 0; 5h,6h in bucket 14400; 13h in 4*14400.
        // Volume is never per-candle for coins.
        assert_eq!(
            c,
            vec![
                Candle(0, 10.0, 12.0, 9.0, 11.0, 0.0),
                Candle(14_400, 11.5, 13.0, 11.5, 13.0, 0.0),
                Candle(43_200, 8.0, 8.0, 8.0, 8.0, 0.0),
            ]
        );
        let hourly = bucket(vec![(3_700, 1.0), (3_900, 2.0)], Resolution::Hour);
        assert_eq!(hourly, vec![Candle(3_600, 1.0, 2.0, 1.0, 2.0, 0.0)]);
    }

    #[tokio::test]
    async fn coin_series_has_no_candle_volume_and_uses_the_newest_rolling_sample() {
        let cg = crate::testutil::mock_coingecko().await;
        // range ends in the past: volume_24h is the rolling total at the end of the range
        let f = cg
            .coin_candles("bonk", 0, 10 * 3_600, Resolution::Hour, 1_800_000_000)
            .await
            .expect("coin candles");
        assert_eq!(f.candles.len(), 10);
        assert!(f.candles.iter().all(|c| c.5 == 0.0));
        assert_eq!(f.volume_24h, 109.0);
    }

    #[test]
    fn trailing_volume_is_the_24h_ending_at_the_last_candle() {
        let c = |t, v| Candle(t, 1.0, 1.0, 1.0, 1.0, v);
        let h = 3_600;
        // 4h candles: the 6 newest cover 24h; the one starting exactly 24h before the last is out
        let candles: Vec<_> = (0..8).map(|i| c(i * 4 * h, 10.0)).collect();
        assert_eq!(trailing_volume(&candles), 60.0);
        assert_eq!(trailing_volume(&candles[..2]), 20.0);
        assert_eq!(trailing_volume(&[]), 0.0);
    }
}
