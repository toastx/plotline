//! Wire types shared with the web app (ARCHITECTURE §3).
//!
//! Regenerate the TypeScript types with:
//! `cargo test export_types -- --ignored` (writes `app/lib/types.ts`).

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Visual style only; every variant supports every feature.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum Variant {
    Heat,
    Hairline,
    #[default]
    Report,
    Layers,
    #[serde(alias = "steps")]
    Curve,
    Bench,
}

impl Variant {
    /// Every variant, for the LLM schema and prompt. `name` is an exhaustive match, so adding a
    /// variant without a name fails to compile; the `variants_are_all_listed` test checks this list.
    pub const ALL: [Self; 6] = [
        Self::Heat,
        Self::Hairline,
        Self::Report,
        Self::Layers,
        Self::Curve,
        Self::Bench,
    ];

    /// The wire name, identical to the serde one.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Heat => "heat",
            Self::Hairline => "hairline",
            Self::Report => "report",
            Self::Layers => "layers",
            Self::Curve => "curve",
            Self::Bench => "bench",
        }
    }

    /// The name the UI shows; the id (`name`) stays the wire value.
    pub const fn title(self) -> &'static str {
        match self {
            Self::Heat => "Tide",
            Self::Hairline => "Thread",
            Self::Report => "Ledger",
            Self::Layers => "Strata",
            Self::Curve => "Flow",
            Self::Bench => "Rival",
        }
    }
}

/// Plot proportions; cosmetic only.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
pub enum Aspect {
    #[default]
    #[serde(rename = "16:9")]
    #[ts(rename = "16:9")]
    Wide,
    #[serde(rename = "4:3")]
    #[ts(rename = "4:3")]
    Standard,
    #[serde(rename = "1:1")]
    #[ts(rename = "1:1")]
    Square,
}

/// One plotted series, tagged by `kind`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum SeriesSpec {
    /// A token priced from its most liquid onchain pool.
    Onchain {
        network: String,
        address: String,
        label: String,
    },
    /// A CoinGecko-listed coin priced from the aggregated market feed.
    Coin { id: String, label: String },
}

impl SeriesSpec {
    /// Display label of the series.
    pub fn label(&self) -> &str {
        match self {
            Self::Onchain { label, .. } | Self::Coin { label, .. } => label,
        }
    }
}

/// Time window; `to = null` means live ("now").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Range {
    pub from: DateTime<Utc>,
    pub to: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum AnchorKind {
    Called,
    Published,
}

/// The moment whose price becomes the reference line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct AnchorSpec {
    pub at: DateTime<Utc>,
    pub kind: AnchorKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Annotation {
    pub at: DateTime<Utc>,
    pub label: String,
    // Compact label for small sizes; falls back to `label`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub short: Option<String>,
}

/// Wallet trades overlay request.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct WalletSpec {
    pub address: String,
    pub token: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    #[default]
    Dark,
    Light,
    Ink,
    Orange,
    /// White card, green and red candlesticks.
    Classic,
}

impl ThemeMode {
    /// Every mode, for the LLM schema and prompt; the `theme_modes_are_all_listed` test checks it.
    pub const ALL: [Self; 5] = [Self::Dark, Self::Light, Self::Ink, Self::Orange, Self::Classic];

    /// The wire name, identical to the serde one.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Dark => "dark",
            Self::Light => "light",
            Self::Ink => "ink",
            Self::Orange => "orange",
            Self::Classic => "classic",
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum LineStyle {
    #[default]
    Solid,
    Dotted,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
pub struct SeriesTheme {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub line: Option<LineStyle>,
}

/// How the series is drawn. `pct` (default) is % change from the start; `area` and `candles` need one series.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ChartKind {
    #[default]
    Pct,
    Area,
    Candles,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Theme {
    pub mode: ThemeMode,
    pub accent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub series: Option<Vec<SeriesTheme>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub kind: Option<ChartKind>,
    /// The ink theme's colour (text, borders, pills); its orange when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ink: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub highs: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub lows: Option<bool>,
}

impl Default for Theme {
    fn default() -> Self {
        Self {
            mode: ThemeMode::Dark,
            accent: "#758BFD".into(),
            series: None,
            kind: None,
            ink: None,
            highs: None,
            lows: None,
        }
    }
}

/// Stored, immutable-per-id description of a chart (what the LLM produces).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ChartSpec {
    pub v: u8,
    #[serde(default)]
    pub variant: Variant,
    pub title: String,
    pub series: Vec<SeriesSpec>,
    pub range: Range,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub anchor: Option<AnchorSpec>,
    #[serde(default)]
    pub annotations: Vec<Annotation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub wallet: Option<WalletSpec>,
    #[serde(default)]
    pub theme: Theme,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub prompt: Option<String>,
    /// Free side text shown next to the plot. User-set, never produced by the LLM.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub aside: Option<String>,
    #[serde(default)]
    pub aspect: Aspect,
    /// What the builder showed: purely cosmetic, never read by data fetching or caching.
    /// User-set, never produced by the LLM.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub view: Option<View>,
}

/// The visible time window (a zoom or range tab inside the loaded data) and the highlighted series.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct View {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub from: Option<DateTime<Utc>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub to: Option<DateTime<Utc>>,
    /// Index into `series`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub focus: Option<u8>,
}

/// Candle width picked from the range span (ARCHITECTURE §4.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
pub enum Resolution {
    #[serde(rename = "15m")]
    M15,
    #[serde(rename = "hour")]
    Hour,
    #[serde(rename = "4h")]
    H4,
    #[serde(rename = "day")]
    Day,
}

/// `[t, open, high, low, close, volume]`, `t` in unix seconds, prices in USD.
///
/// Onchain series carry real per-candle volume in USD (CoinGecko `currency=usd`), from the
/// token's single most liquid pool only, the same pool the prices come from. That is a share of
/// the token's total DEX volume (BONK: about half), not all pools combined.
/// Coin series are CoinGecko's real OHLC (`/coins/{id}/ohlc/range`, hourly or daily), which has
/// no volume: `v` is always 0 and `Stats.volume_24h` is 0 too.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(type = "[number, number, number, number, number, number]")]
pub struct Candle(pub i64, pub f64, pub f64, pub f64, pub f64, pub f64);

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct SeriesData {
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub address: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub image: Option<String>,
    pub candles: Vec<Candle>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct AnchorData {
    #[ts(type = "number")]
    pub t: i64,
    /// The first series' price; `prices[0]`.
    pub price: f64,
    /// Each series' price at the anchor, in `spec.series` order; null without a candle there.
    pub prices: Vec<Option<f64>>,
    pub kind: AnchorKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct EventData {
    #[ts(type = "number")]
    pub t: i64,
    pub label: String,
    pub short: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum TradeKind {
    Buy,
    Sell,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct Trade {
    #[ts(type = "number")]
    pub t: i64,
    pub kind: TradeKind,
    pub price_usd: f64,
    pub amount: f64,
    pub usd: f64,
    pub tx: String,
}

/// Wallet overlay for `spec.wallet`.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct WalletData {
    pub trades: Vec<Trade>,
    pub avg_buy_usd: f64,
    pub realized_pnl_usd: f64,
    pub unrealized_pnl_usd: f64,
}

/// Stats of the first series. `since_anchor_pct` is null without an anchor.
///
/// `volume_24h` is the traded volume in USD over the 24h that end with the last candle, i.e. at
/// `range.to` when the range is closed (so a historical window for a past range, which can be
/// far busier or quieter than today) and at "now" for a live range, where the last candle is
/// still forming and the window is a little under 24h of wall-clock time.
/// Onchain: the sum of the candle volumes in that window at the chosen resolution, so it covers
/// the token's most liquid pool only (matches the candles; the all-pools figure is higher).
/// Coins: CoinGecko's current `/coins/markets` `total_volume` (all markets combined), whatever
/// `range.to` is; 0 if that lookup fails. Candle `v` stays 0.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct Stats {
    pub last: f64,
    pub change_pct: f64,
    pub since_anchor_pct: Option<f64>,
    /// Per series in `spec.series` order: last vs that series' anchor price; all null without an anchor.
    pub since_anchor_pcts: Vec<Option<f64>>,
    pub volume_24h: f64,
}

/// Computed, cached, never stored.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct ChartData {
    /// Always hourly: candles reach back at least a year before `range.to`, past the requested range.
    pub resolution: Resolution,
    /// Unix seconds of `spec.range.from`: where the canvas opens; earlier candles are history to pan into.
    #[ts(type = "number")]
    pub view_from: i64,
    pub series: Vec<SeriesData>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub anchor: Option<AnchorData>,
    pub events: Vec<EventData>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub wallet: Option<WalletData>,
    pub stats: Stats,
    #[ts(type = "number")]
    pub generated_at: i64,
}

/// Body of `POST /v1/charts/preview`: exactly one of `prompt` or `spec`.
#[derive(Debug, Clone, Deserialize, TS)]
pub struct PreviewRequest {
    #[serde(default)]
    #[ts(optional)]
    pub prompt: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub spec: Option<ChartSpec>,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct PreviewResponse {
    pub spec: ChartSpec,
    pub data: ChartData,
    pub warnings: Vec<String>,
}

/// Body of `POST /v1/charts/stats`: the chart whose series and range the stats follow.
#[derive(Debug, Clone, Deserialize, TS)]
pub struct StatsRequest {
    pub spec: ChartSpec,
}

/// Which tile strip a series gets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum SeriesClass {
    /// A Solana token: volume, market cap, holders, txns.
    Memecoin,
    /// A tokenised stock or ETF: volume, market cap.
    Stock,
    /// Any other coin: volume, market cap.
    Crypto,
}

/// The tile values of one series. A value is `null` when CoinGecko has no data for it, or when
/// the class has no such tile; never zero. P/E is not here: CoinGecko has no fundamentals.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct SeriesStats {
    pub label: String,
    pub class: SeriesClass,
    /// USD. Memecoins: all pools of the token; others: all markets.
    pub volume_24h: Option<f64>,
    /// Wallet count; memecoins only.
    pub holders: Option<f64>,
    /// Swaps in the last 24h across the token's top pools; memecoins only.
    pub txns_24h: Option<f64>,
    /// USD. Memecoins: market cap, or FDV when CoinGecko has none.
    pub market_cap: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct StatsResponse {
    pub series: Vec<SeriesStats>,
}

/// Body of `POST /v1/charts/news`: headlines for these series inside `from..to` (`null` = now).
#[derive(Debug, Clone, Deserialize, TS)]
pub struct NewsRequest {
    pub series: Vec<SeriesSpec>,
    pub from: DateTime<Utc>,
    pub to: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct NewsItem {
    /// Unix ms.
    #[ts(type = "number")]
    pub t: i64,
    pub title: String,
    pub source: String,
    pub url: String,
    /// CoinGecko sends no summary, so this is always empty.
    pub desc: String,
}

/// Newest first, at most 20, one per url.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct NewsResponse {
    pub items: Vec<NewsItem>,
}

/// Body of `POST /v1/charts`. `call` stamps the anchor server-side.
#[derive(Debug, Clone, Deserialize, TS)]
pub struct CreateChartRequest {
    pub spec: ChartSpec,
    #[serde(default)]
    pub call: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct CreateChartResponse {
    pub id: String,
    pub url: String,
    pub anchor_price: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct ChartListItem {
    pub id: String,
    pub title: String,
    pub variant: Variant,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub anchor_price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub anchor_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct ChartListResponse {
    pub charts: Vec<ChartListItem>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum Plan {
    Free,
    Pro,
}

/// `limit` is null when the plan has no daily cap.
#[derive(Debug, Clone, Serialize, TS)]
pub struct Usage {
    pub charts_today: u32,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct MeResponse {
    pub id: String,
    pub email: Option<String>,
    pub wallet: Option<String>,
    pub plan: Plan,
    pub plan_until: Option<DateTime<Utc>>,
    pub usage: Usage,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum TokenKind {
    Onchain,
    Coin,
}

/// A resolvable token: `address`/`network` are set for `onchain` results only.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct TokenResult {
    pub label: String,
    pub name: String,
    pub kind: TokenKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub network: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub address: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub coingecko_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub rank: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub image: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct TokenSearchResponse {
    pub results: Vec<TokenResult>,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct InternalChartResponse {
    pub id: String,
    pub spec: ChartSpec,
    pub anchor_price: Option<f64>,
    pub owner_plan: Plan,
    /// The owner's Sign-in-with-Solana address; null for demo charts and email accounts.
    pub owner_wallet: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct ApiErrorBody {
    pub code: String,
    pub message: String,
    pub req_id: String,
    /// `token_not_found` only: the name that failed to resolve, as the user wrote it minus a
    /// leading `$`. With several unknown tokens in one prompt it is the first one in prompt
    /// order. Absent when the failure is not tied to one name.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub query: Option<String>,
    /// `token_not_found` only: near matches from the search, when there are any.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<TokenResult>>", optional)]
    pub candidates: Vec<TokenResult>,
    /// `rate_limited` and `quota_exceeded` only: whole seconds until the call can succeed again
    /// (the next minute window, or the next UTC midnight for the daily chart quota). The same
    /// value is sent as the `Retry-After` header.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub retry_after: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum AssetClass {
    Crypto,
    Stock,
    Etf,
    Forex,
    Commodity,
}

/// One home-page card. `sparkline` is about 40 USD (or pair) prices, oldest first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct AssetPrice {
    pub symbol: String,
    pub class: AssetClass,
    pub price: f64,
    pub change_24h_pct: f64,
    pub sparkline: Vec<f64>,
    /// CoinGecko logo; null for the gold and silver cards (commodities).
    pub logo_url: Option<String>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct PricesResponse {
    pub prices: Vec<AssetPrice>,
}

/// Error envelope of every route.
#[derive(Debug, Clone, Serialize, TS)]
pub struct ApiError {
    pub error: ApiErrorBody,
}

#[cfg(test)]
mod tests {
    use super::*;
    use ts_rs::Config;

    /// One exported declaration, preceded by its doc comment.
    fn decl<T: TS>(cfg: &Config) -> String {
        format!("{}export {}", T::docs().unwrap_or_default(), T::decl(cfg))
    }

    /// Writes `app/lib/types.ts`; run explicitly so `cargo test` stays side-effect free.
    #[test]
    #[ignore]
    fn export_types() {
        let cfg = Config::default();
        let decls = [
            decl::<Variant>(&cfg),
            decl::<ChartKind>(&cfg),
            decl::<Aspect>(&cfg),
            decl::<SeriesSpec>(&cfg),
            decl::<Range>(&cfg),
            decl::<AnchorKind>(&cfg),
            decl::<AnchorSpec>(&cfg),
            decl::<Annotation>(&cfg),
            decl::<WalletSpec>(&cfg),
            decl::<ThemeMode>(&cfg),
            decl::<LineStyle>(&cfg),
            decl::<SeriesTheme>(&cfg),
            decl::<Theme>(&cfg),
            decl::<ChartSpec>(&cfg),
            decl::<View>(&cfg),
            decl::<Resolution>(&cfg),
            decl::<Candle>(&cfg),
            decl::<SeriesData>(&cfg),
            decl::<AnchorData>(&cfg),
            decl::<EventData>(&cfg),
            decl::<TradeKind>(&cfg),
            decl::<Trade>(&cfg),
            decl::<WalletData>(&cfg),
            decl::<Stats>(&cfg),
            decl::<ChartData>(&cfg),
            decl::<PreviewRequest>(&cfg),
            decl::<PreviewResponse>(&cfg),
            decl::<StatsRequest>(&cfg),
            decl::<SeriesClass>(&cfg),
            decl::<SeriesStats>(&cfg),
            decl::<StatsResponse>(&cfg),
            decl::<NewsRequest>(&cfg),
            decl::<NewsItem>(&cfg),
            decl::<NewsResponse>(&cfg),
            decl::<CreateChartRequest>(&cfg),
            decl::<CreateChartResponse>(&cfg),
            decl::<ChartListItem>(&cfg),
            decl::<ChartListResponse>(&cfg),
            decl::<Plan>(&cfg),
            decl::<Usage>(&cfg),
            decl::<MeResponse>(&cfg),
            decl::<TokenKind>(&cfg),
            decl::<TokenResult>(&cfg),
            decl::<TokenSearchResponse>(&cfg),
            decl::<InternalChartResponse>(&cfg),
            decl::<AssetClass>(&cfg),
            decl::<AssetPrice>(&cfg),
            decl::<PricesResponse>(&cfg),
            decl::<ApiErrorBody>(&cfg),
            decl::<ApiError>(&cfg),
        ];
        let body = decls.iter().map(|d| format!("{d}\n")).collect::<Vec<_>>().join("\n");
        let out =
            format!("// Generated by `cargo test export_types -- --ignored` in plotline/. Do not edit.\n\n{body}");
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/app/lib/types.ts");
        std::fs::write(path, out).expect("write app/lib/types.ts (is app/lib there?)");
    }

    #[test]
    fn variants_are_all_listed() {
        assert_eq!(Variant::ALL.len(), 6);
        for (i, v) in Variant::ALL.iter().enumerate() {
            let json = serde_json::to_string(v).expect("serialize");
            assert_eq!(json, format!("\"{}\"", v.name()));
            assert_eq!(serde_json::from_str::<Variant>(&json).expect("roundtrip"), *v);
            assert!(!Variant::ALL[..i].contains(v), "duplicate {}", v.name());
        }
        assert_eq!(Variant::default(), Variant::Report);
        assert!(serde_json::from_str::<Variant>("\"lime\"").is_err());
        // Specs saved before the rename still load, as the new name.
        assert_eq!(
            serde_json::from_str::<Variant>("\"steps\"").expect("alias"),
            Variant::Curve
        );
    }

    #[test]
    fn theme_modes_are_all_listed() {
        assert_eq!(ThemeMode::ALL.len(), 5);
        for (i, m) in ThemeMode::ALL.iter().enumerate() {
            let json = serde_json::to_string(m).expect("serialize");
            assert_eq!(json, format!("\"{}\"", m.name()));
            assert_eq!(serde_json::from_str::<ThemeMode>(&json).expect("roundtrip"), *m);
            assert!(!ThemeMode::ALL[..i].contains(m), "duplicate {}", m.name());
        }
        assert_eq!(ThemeMode::default(), ThemeMode::Dark);
    }

    #[test]
    fn candle_serializes_as_tuple() {
        let json = serde_json::to_string(&Candle(1, 2.0, 3.0, 1.5, 2.5, 10.0)).unwrap();
        assert_eq!(json, "[1,2.0,3.0,1.5,2.5,10.0]");
    }

    #[test]
    fn spec_defaults_apply() {
        let spec: ChartSpec = serde_json::from_str(
            r#"{"v":1,"title":"t","series":[{"kind":"coin","id":"bonk","label":"BONK"}],
                "range":{"from":"2026-09-03T00:00:00Z","to":null}}"#,
        )
        .unwrap();
        assert_eq!(spec.variant, Variant::Report);
        assert_eq!(spec.theme, Theme::default());
        assert!(spec.annotations.is_empty());
        assert_eq!((spec.aspect, spec.aside), (Aspect::Wide, None));
        assert_eq!(serde_json::to_value(Aspect::Square).unwrap(), "1:1");
    }

    #[test]
    fn removed_variant_fails_to_parse() {
        assert!(serde_json::from_str::<Variant>("\"lime\"").is_err());
    }
}
