//! Wire types shared with the web app (ARCHITECTURE §3).
//!
//! Regenerate the TypeScript types with:
//! `cargo test export_types -- --ignored` (writes `types.ts`).

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Visual style only; every variant supports every feature.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum Variant {
    #[default]
    Heat,
    Hairline,
    Report,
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
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Theme {
    pub mode: ThemeMode,
    pub accent: String,
}

impl Default for Theme {
    fn default() -> Self {
        Self {
            mode: ThemeMode::Dark,
            accent: "#4ADE80".into(),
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
}

/// Candle width picked from the range span (ARCHITECTURE §4.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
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
/// Coin series are built from CoinGecko price samples only: o/h/l/c summarise the samples
/// inside the candle (flat when a candle holds a single sample, as at day resolution) and
/// `v` is always 0, because the coin feed only has a rolling 24h volume that cannot be split
/// per candle. Read coin volume from `Stats.volume_24h`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(type = "[number, number, number, number, number, number]")]
pub struct Candle(pub i64, pub f64, pub f64, pub f64, pub f64, pub f64);

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct SeriesData {
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub address: Option<String>,
    pub candles: Vec<Candle>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct AnchorData {
    #[ts(type = "number")]
    pub t: i64,
    pub price: f64,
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
/// Coins: the newest rolling-24h sample of CoinGecko's `total_volumes`, all markets combined.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct Stats {
    pub last: f64,
    pub change_pct: f64,
    pub since_anchor_pct: Option<f64>,
    pub volume_24h: f64,
}

/// Computed, cached, never stored.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
pub struct ChartData {
    pub resolution: Resolution,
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
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct ChartListResponse {
    pub charts: Vec<ChartListItem>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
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
}

/// Error envelope of every route.
#[derive(Debug, Clone, Serialize, TS)]
pub struct ApiError {
    pub error: ApiErrorBody,
}

/// Body of `POST /v1/plans/checkout`. Only `"pro"` can be bought.
#[derive(Debug, Clone, Deserialize, TS)]
pub struct CheckoutRequest {
    pub plan: Plan,
}

/// A Solana Pay request: show `url` as a QR code or wallet deeplink, then poll the payment.
#[derive(Debug, Clone, Serialize, TS)]
pub struct CheckoutResponse {
    pub payment_id: String,
    /// `solana:<treasury>?amount=..&spl-token=<USDC mint>&reference=..&label=plotline&memo=<payment_id>`
    pub url: String,
    pub reference: String,
    /// USDC, decimal string (for example `"5"`).
    pub amount: String,
    /// The payment is only accepted if it lands on chain before this moment (15 minutes).
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum PaymentStatus {
    Pending,
    Confirmed,
    Expired,
}

#[derive(Debug, Clone, Serialize, TS)]
pub struct CheckoutStatusResponse {
    pub status: PaymentStatus,
    /// Transaction signature once confirmed.
    pub signature: Option<String>,
    /// The caller's plan expiry after activation; null until confirmed.
    pub plan_until: Option<DateTime<Utc>>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use ts_rs::Config;

    /// One exported declaration, preceded by its doc comment.
    fn decl<T: TS>(cfg: &Config) -> String {
        format!("{}export {}", T::docs().unwrap_or_default(), T::decl(cfg))
    }

    /// Writes `types.ts`; run explicitly so `cargo test` stays side-effect free.
    #[test]
    #[ignore]
    fn export_types() {
        let cfg = Config::default();
        let decls = [
            decl::<Variant>(&cfg),
            decl::<SeriesSpec>(&cfg),
            decl::<Range>(&cfg),
            decl::<AnchorKind>(&cfg),
            decl::<AnchorSpec>(&cfg),
            decl::<Annotation>(&cfg),
            decl::<WalletSpec>(&cfg),
            decl::<ThemeMode>(&cfg),
            decl::<Theme>(&cfg),
            decl::<ChartSpec>(&cfg),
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
            decl::<ApiErrorBody>(&cfg),
            decl::<ApiError>(&cfg),
            decl::<CheckoutRequest>(&cfg),
            decl::<CheckoutResponse>(&cfg),
            decl::<PaymentStatus>(&cfg),
            decl::<CheckoutStatusResponse>(&cfg),
        ];
        let body = decls
            .iter()
            .map(|d| format!("{d}\n"))
            .collect::<Vec<_>>()
            .join("\n");
        let out = format!(
            "// Generated by `cargo test export_types -- --ignored` in plotline/. Do not edit.\n\n{body}"
        );
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/types.ts");
        std::fs::write(path, out).expect("write types.ts");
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
        assert_eq!(spec.variant, Variant::Heat);
        assert_eq!(spec.theme, Theme::default());
        assert!(spec.annotations.is_empty());
    }
}
