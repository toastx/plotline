//! Spec validation (ARCHITECTURE §4.1 step 4).

use chrono::{DateTime, Duration, Utc};

use crate::{
    error::AppError,
    types::{ChartKind, ChartSpec, SeriesSpec},
};

const MAX_SERIES: usize = 3;
const MAX_RANGE_DAYS: i64 = 730;
const MAX_ANNOTATIONS: usize = 20;
const MAX_TEXT_CHARS: usize = 120;
const MAX_ASIDE_CHARS: usize = 500;

/// True for a plausible Solana address: 32 to 44 base58 characters.
pub fn is_solana_address(s: &str) -> bool {
    (32..=44).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() && !matches!(b, b'0' | b'O' | b'I' | b'l'))
}

/// Checks a spec against the contract rules. `now` resolves `range.to = null`.
///
/// Defaults (variant, theme, annotations) are applied by serde when the spec is parsed.
pub fn validate(spec: &ChartSpec, now: DateTime<Utc>) -> Result<(), AppError> {
    let invalid = |msg: &str| Err(AppError::InvalidSpec(msg.into()));

    if spec.v != 1 {
        return invalid("unsupported spec version");
    }
    if spec.series.is_empty() || spec.series.len() > MAX_SERIES {
        return invalid("a chart needs 1 to 3 series");
    }
    if spec.theme.kind.is_some_and(|k| k != ChartKind::Pct) && spec.series.len() != 1 {
        return invalid("candles and area charts need exactly one series");
    }
    for s in &spec.series {
        let ok = match s {
            SeriesSpec::Onchain { network, address, .. } => network == "solana" && is_solana_address(address),
            SeriesSpec::Coin { id, .. } => !id.is_empty(),
        };
        if !ok {
            return invalid("series must be a solana token address or a coin id");
        }
    }
    let texts = std::iter::once(&spec.title)
        .chain(spec.series.iter().map(|s| match s {
            SeriesSpec::Onchain { label, .. } | SeriesSpec::Coin { label, .. } => label,
        }))
        .chain(
            spec.annotations
                .iter()
                .flat_map(|a| [&a.label].into_iter().chain(&a.short)),
        );
    if texts.into_iter().any(|t| t.chars().count() > MAX_TEXT_CHARS) {
        return invalid("title, labels and annotations are limited to 120 characters");
    }
    if let Some(a) = &spec.aside
        && (a.trim().is_empty() || a.chars().count() > MAX_ASIDE_CHARS)
    {
        return invalid("aside must be 1 to 500 characters");
    }
    if spec.annotations.len() > MAX_ANNOTATIONS {
        return invalid("a chart takes at most 20 annotations");
    }
    // The accent ends up in rendered SVG, so only a plain hex colour is allowed.
    let valid_hex = |c: &str| {
        let hex = c.strip_prefix('#').unwrap_or_default();
        hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit())
    };
    if !valid_hex(&spec.theme.accent) {
        return invalid("theme.accent must look like #4ADE80");
    }
    if let Some(series) = &spec.theme.series {
        if series.len() > MAX_SERIES {
            return invalid("theme.series supports at most 3 entries");
        }
        if series.iter().filter_map(|s| s.color.as_deref()).any(|c| !valid_hex(c)) {
            return invalid("theme.series color must look like #758BFD");
        }
    }
    if let Some(w) = &spec.wallet {
        let traded = spec
            .series
            .iter()
            .any(|s| matches!(s, SeriesSpec::Onchain { address, .. } if *address == w.token));
        if !is_solana_address(&w.address) || !traded {
            return invalid("wallet needs a valid address and a token that is an onchain series");
        }
    }
    let to = spec.range.to.unwrap_or(now);
    if spec.range.from >= to {
        return invalid("range.from must be before range.to");
    }
    if to - spec.range.from > Duration::days(MAX_RANGE_DAYS) {
        return invalid("range is longer than 2 years");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{Range, Theme, Variant, WalletSpec};

    fn now() -> DateTime<Utc> {
        "2026-12-04T00:00:00Z".parse().unwrap()
    }

    fn spec(n: usize, from: &str, to: Option<&str>) -> ChartSpec {
        ChartSpec {
            v: 1,
            variant: Variant::Heat,
            title: "t".into(),
            series: (0..n)
                .map(|i| SeriesSpec::Coin {
                    id: format!("c{i}"),
                    label: format!("C{i}"),
                })
                .collect(),
            range: Range {
                from: from.parse().unwrap(),
                to: to.map(|t| t.parse().unwrap()),
            },
            anchor: None,
            annotations: vec![],
            wallet: None,
            theme: Theme::default(),
            prompt: None,
            aside: None,
            aspect: Default::default(),
        }
    }

    #[test]
    fn accepts_valid() {
        assert!(validate(&spec(3, "2026-09-03T00:00:00Z", None), now()).is_ok());
    }

    #[test]
    fn rejects_series_count() {
        assert!(validate(&spec(0, "2026-09-03T00:00:00Z", None), now()).is_err());
        assert!(validate(&spec(4, "2026-09-03T00:00:00Z", None), now()).is_err());
    }

    #[test]
    fn rejects_inverted_or_future_start() {
        assert!(validate(&spec(1, "2026-09-03T00:00:00Z", Some("2026-09-02T00:00:00Z")), now()).is_err());
        assert!(validate(&spec(1, "2027-01-01T00:00:00Z", None), now()).is_err());
    }

    #[test]
    fn rejects_range_over_two_years() {
        assert!(validate(&spec(1, "2024-12-01T00:00:00Z", None), now()).is_err());
        assert!(validate(&spec(1, "2025-01-01T00:00:00Z", None), now()).is_ok());
    }

    #[test]
    fn candles_and_area_need_one_series() {
        for kind in [ChartKind::Candles, ChartKind::Area] {
            let mut s = spec(1, "2026-09-03T00:00:00Z", None);
            s.theme.kind = Some(kind);
            assert!(validate(&s, now()).is_ok());
            s.series.push(s.series[0].clone());
            assert!(validate(&s, now()).is_err());
        }
        let mut s = spec(2, "2026-09-03T00:00:00Z", None);
        s.theme.kind = Some(ChartKind::Pct);
        assert!(validate(&s, now()).is_ok());
    }

    const MINT: &str = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

    fn onchain(network: &str, address: &str) -> ChartSpec {
        let mut s = spec(1, "2026-09-03T00:00:00Z", None);
        s.series = vec![SeriesSpec::Onchain {
            network: network.into(),
            address: address.into(),
            label: "X".into(),
        }];
        s
    }

    #[test]
    fn rejects_non_solana_onchain() {
        assert!(validate(&onchain("eth", "0x1"), now()).is_err());
        assert!(validate(&onchain("solana", "short"), now()).is_err());
        assert!(validate(&onchain("solana", MINT), now()).is_ok());
    }

    #[test]
    fn rejects_unsafe_text_and_accent() {
        let mut s = spec(1, "2026-09-03T00:00:00Z", None);
        s.theme.accent = "red\" onload=".into();
        assert!(validate(&s, now()).is_err());
        s.theme.accent = "#4ADE80".into();
        s.title = "x".repeat(121);
        assert!(validate(&s, now()).is_err());
    }

    #[test]
    fn aside_is_limited_to_500_chars_and_not_blank() {
        let mut s = spec(1, "2026-09-03T00:00:00Z", None);
        for (aside, ok) in [("x".repeat(500), true), ("x".repeat(501), false), ("  ".into(), false)] {
            s.aside = Some(aside);
            assert_eq!(validate(&s, now()).is_ok(), ok);
        }
    }

    #[test]
    fn wallet_token_must_be_an_onchain_series() {
        let mut s = onchain("solana", MINT);
        s.wallet = Some(WalletSpec {
            address: MINT.into(),
            token: MINT.into(),
        });
        assert!(validate(&s, now()).is_ok());
        s.wallet = Some(WalletSpec {
            address: MINT.into(),
            token: "other".into(),
        });
        assert!(validate(&s, now()).is_err());
    }
}
