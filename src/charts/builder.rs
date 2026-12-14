//! ChartSpec → ChartData (ARCHITECTURE §3.2, §4.2).

use chrono::{DateTime, Utc};
use futures::future::try_join_all;
use sqlx::PgPool;

use super::{logos, validate::validate};
use crate::{
    api::coingecko::{CoinGecko, Fetched, wallet},
    error::AppError,
    types::{
        AnchorData, AnchorSpec, Annotation, Candle, ChartData, ChartSpec, EventData, Resolution, SeriesData,
        SeriesSpec, Stats, WalletData,
    },
};

/// Validates `spec`, fetches every series (and the wallet overlay) concurrently and assembles
/// the chart data. Logos come from `db` first (see [`logos`]). `frozen_anchor` replaces the anchor price read from the candles.
pub async fn build(
    cg: &CoinGecko,
    db: Option<&PgPool>,
    spec: &ChartSpec,
    now: DateTime<Utc>,
    frozen_anchor: Option<f64>,
) -> Result<ChartData, AppError> {
    validate(spec, now)?;
    let (from, to, now_ts) = (
        spec.range.from.timestamp(),
        spec.range.to.unwrap_or(now).timestamp(),
        now.timestamp(),
    );
    // CEX coin candles are hourly or daily only (5m is Enterprise-only), and all series share one resolution.
    let res = if spec.series.iter().any(|s| matches!(s, SeriesSpec::Coin { .. })) {
        Resolution::pick_coin(to - from)
    } else {
        Resolution::pick(to - from)
    };

    let series = try_join_all(spec.series.iter().map(|s| async move {
        match s {
            SeriesSpec::Onchain { network, address, .. } => {
                cg.onchain_candles(network, address, from, to, res, now_ts).await
            }
            SeriesSpec::Coin { id, .. } => cg.coin_candles(id, from, to, res, now_ts).await,
        }
    }));
    let overlay = async {
        match &spec.wallet {
            Some(w) => wallet::fetch(cg, w, from, to).await.map(Some),
            None => Ok(None),
        }
    };
    let images = async { Ok(logos::for_series(cg, db, &spec.series).await) };
    // Same `ids` as the logo lookup, so the cached `/coins/markets` call serves both.
    let coin_ids: Vec<&str> = spec
        .series
        .iter()
        .filter_map(|s| match s {
            SeriesSpec::Coin { id, .. } => Some(id.as_str()),
            SeriesSpec::Onchain { .. } => None,
        })
        .collect();
    let volumes = async { Ok(cg.coin_volumes(&coin_ids).await) };
    let (mut fetched, wallet, images, volumes) = futures::try_join!(series, overlay, images, volumes)?;
    if let (Some(SeriesSpec::Coin { id, .. }), Some(first)) = (spec.series.first(), fetched.first_mut()) {
        first.volume_24h = volumes.get(id).copied().unwrap_or_default();
    }

    assemble(spec, fetched, wallet, images, res, now, frozen_anchor)
}

/// Pure part of [`build`]: anchor, events and stats from already-fetched series.
fn assemble(
    spec: &ChartSpec,
    fetched: Vec<Fetched>,
    wallet: Option<WalletData>,
    images: Vec<Option<String>>,
    res: Resolution,
    now: DateTime<Utc>,
    frozen_anchor: Option<f64>,
) -> Result<ChartData, AppError> {
    let empty = |s: &SeriesSpec| AppError::token_not_found(format!("no price data for {}", s.label()));
    if let Some((s, _)) = spec.series.iter().zip(&fetched).find(|(_, f)| f.candles.is_empty()) {
        return Err(empty(s));
    }

    let primary = &fetched[0];
    let anchor = spec
        .anchor
        .as_ref()
        .and_then(|a| anchor_data(a, &primary.candles))
        .map(|a| AnchorData {
            price: frozen_anchor.unwrap_or(a.price),
            ..a
        });
    let stats = stats(&primary.candles, primary.volume_24h, anchor.as_ref().map(|a| a.price));

    let series = spec
        .series
        .iter()
        .zip(fetched)
        .zip(images)
        .map(|((s, f), image)| SeriesData {
            label: s.label().to_owned(),
            address: match s {
                SeriesSpec::Onchain { address, .. } => Some(address.clone()),
                SeriesSpec::Coin { .. } => None,
            },
            image,
            candles: f.candles,
        })
        .collect();

    Ok(ChartData {
        resolution: res,
        series,
        anchor,
        events: events(&spec.annotations, spec.range.from, spec.range.to.unwrap_or(now)),
        wallet,
        stats,
        generated_at: now.timestamp(),
    })
}

/// Close of the candle nearest to `at` (ties go to the earlier candle).
pub fn nearest_candle(candles: &[Candle], at: i64) -> Option<&Candle> {
    candles.iter().min_by_key(|c| ((c.0 - at).abs(), c.0))
}

fn anchor_data(a: &AnchorSpec, candles: &[Candle]) -> Option<AnchorData> {
    nearest_candle(candles, a.at.timestamp()).map(|c| AnchorData {
        t: c.0,
        price: c.4,
        kind: a.kind,
    })
}

/// Annotations inside `[from, to]` as chart events.
fn events(annotations: &[Annotation], from: DateTime<Utc>, to: DateTime<Utc>) -> Vec<EventData> {
    annotations
        .iter()
        .filter(|a| a.at >= from && a.at <= to)
        .map(|a| EventData {
            t: a.at.timestamp(),
            label: a.label.clone(),
            short: a.short.clone().unwrap_or_else(|| a.label.clone()),
        })
        .collect()
}

/// Stats over ascending, non-empty `candles`. `change_pct` runs first open → last close.
fn stats(candles: &[Candle], volume_24h: f64, anchor_price: Option<f64>) -> Stats {
    let (first, last) = (candles[0], candles[candles.len() - 1]);
    let pct = |base: f64| (last.4 / base - 1.0) * 100.0;
    Stats {
        last: last.4,
        change_pct: pct(first.1),
        since_anchor_pct: anchor_price.map(pct),
        volume_24h,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{AnchorKind, Range, Theme, Variant};

    fn candles() -> Vec<Candle> {
        vec![
            Candle(0, 10.0, 12.0, 9.0, 11.0, 5.0),
            Candle(3_600, 11.0, 15.0, 10.0, 14.0, 6.0),
            Candle(7_200, 14.0, 16.0, 13.0, 15.0, 7.0),
        ]
    }

    #[test]
    fn nearest_candle_picks_closest_earlier_on_tie() {
        let c = candles();
        assert_eq!(nearest_candle(&c, 3_000).unwrap().0, 3_600);
        assert_eq!(nearest_candle(&c, 1_800).unwrap().0, 0);
        assert_eq!(nearest_candle(&c, 99_999).unwrap().0, 7_200);
        assert!(nearest_candle(&[], 0).is_none());
    }

    #[test]
    fn stats_with_anchor() {
        let s = stats(&candles(), 18.0, Some(10.0));
        assert_eq!(s.last, 15.0);
        assert!((s.change_pct - 50.0).abs() < 1e-9);
        assert!((s.since_anchor_pct.unwrap() - 50.0).abs() < 1e-9);
        assert_eq!(s.volume_24h, 18.0);
        assert!(stats(&candles(), 0.0, None).since_anchor_pct.is_none());
    }

    #[test]
    fn assembles_anchor_and_events() {
        let t = |s: &str| s.parse::<DateTime<Utc>>().unwrap();
        let spec = ChartSpec {
            v: 1,
            variant: Variant::Report,
            title: "t".into(),
            series: vec![SeriesSpec::Coin {
                id: "bonk".into(),
                label: "BONK".into(),
            }],
            range: Range {
                from: t("1970-01-01T00:00:00Z"),
                to: Some(t("1970-01-01T03:00:00Z")),
            },
            anchor: Some(AnchorSpec {
                at: t("1970-01-01T01:10:00Z"),
                kind: AnchorKind::Called,
            }),
            annotations: vec![
                Annotation {
                    at: t("1970-01-01T02:00:00Z"),
                    label: "In".into(),
                    short: None,
                },
                Annotation {
                    at: t("1970-01-02T00:00:00Z"),
                    label: "Out".into(),
                    short: None,
                },
            ],
            wallet: None,
            theme: Theme::default(),
            prompt: None,
            aside: None,
            aspect: Default::default(),
            view: None,
        };
        let f = vec![Fetched {
            candles: candles(),
            volume_24h: 7.0,
        }];
        let d = assemble(
            &spec,
            f,
            None,
            vec![None],
            Resolution::Hour,
            t("1970-01-01T04:00:00Z"),
            None,
        )
        .unwrap();
        assert_eq!(
            d.anchor,
            Some(AnchorData {
                t: 3_600,
                price: 14.0,
                kind: AnchorKind::Called
            })
        );
        assert_eq!(
            d.events,
            vec![EventData {
                t: 7_200,
                label: "In".into(),
                short: "In".into()
            }]
        );
        assert_eq!(d.generated_at, 14_400);

        let empty = vec![Fetched {
            candles: vec![],
            volume_24h: 7.0,
        }];
        assert!(
            assemble(
                &spec,
                empty,
                None,
                vec![None],
                Resolution::Hour,
                t("1970-01-01T04:00:00Z"),
                None
            )
            .is_err()
        );

        let f = vec![Fetched {
            candles: candles(),
            volume_24h: 7.0,
        }];
        let frozen = assemble(
            &spec,
            f,
            None,
            vec![None],
            Resolution::Hour,
            t("1970-01-01T04:00:00Z"),
            Some(10.0),
        )
        .unwrap();
        assert_eq!(frozen.anchor.map(|a| a.price), Some(10.0));
        assert!((frozen.stats.since_anchor_pct.unwrap() - 50.0).abs() < 1e-9);
    }

    #[tokio::test]
    async fn built_series_carry_their_logo() {
        let now = Utc::now();
        let spec = ChartSpec {
            v: 1,
            variant: Variant::Report,
            title: "t".into(),
            series: vec![
                SeriesSpec::Coin {
                    id: "ethereum".into(),
                    label: "ETH".into(),
                },
                SeriesSpec::Onchain {
                    network: "solana".into(),
                    address: crate::testutil::BONK.into(),
                    label: "BONK".into(),
                },
            ],
            range: Range {
                from: now - chrono::Duration::days(3),
                to: None,
            },
            anchor: None,
            annotations: vec![],
            wallet: None,
            theme: Theme::default(),
            prompt: None,
            aside: None,
            aspect: Default::default(),
            view: None,
        };
        let cg = crate::testutil::mock_coingecko().await;

        let data = build(&cg, None, &spec, now, None).await.unwrap();

        let images: Vec<_> = data.series.iter().map(|s| s.image.as_deref()).collect();
        assert_eq!(
            images,
            [
                Some("https://img.test/ethereum.png"),
                Some("https://img.test/bonk-onchain.png")
            ]
        );
        // Coin primary: 24h volume from /coins/markets, candle volume stays 0.
        assert_eq!(data.stats.volume_24h, 5_000.0);
        assert!(data.series[0].candles.iter().all(|c| c.5 == 0.0));
    }
}
