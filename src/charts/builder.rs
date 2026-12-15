//! ChartSpec → ChartData (ARCHITECTURE §3.2, §4.2).

use chrono::{DateTime, Utc};
use futures::future::try_join_all;
use sqlx::PgPool;

use super::{logos, validate::validate};
use crate::{
    api::coingecko::{CoinGecko, Fetched, HOUR_SECS, wallet},
    error::AppError,
    types::{
        AnchorData, AnchorSpec, Annotation, Candle, ChartData, ChartSpec, EventData, Range, Resolution, SeriesData,
        SeriesSpec, Stats, WalletData, WalletSpec,
    },
};

/// Candles reach back at least this far before `range.to`, like a trading platform's chart.
const MIN_HISTORY_SECS: i64 = 365 * 86_400;

/// Start of the loaded candles: `range.from`, or a year before `range.to` if that is earlier,
/// floored to UTC midnight so the chunk boundaries (and cache keys) hold all day.
pub fn load_from(range: &Range, now: DateTime<Utc>) -> i64 {
    let to = range.to.unwrap_or(now).timestamp();
    range.from.timestamp().min(to - MIN_HISTORY_SECS).div_euclid(86_400) * 86_400
}

/// Validates `spec`, fetches every series (and the wallet overlay) concurrently and assembles
/// the chart data. Logos come from `db` first (see [`logos`]). `frozen_anchors` (one per series, empty = none) replace the anchor prices read from the candles.
pub async fn build(
    cg: &CoinGecko,
    db: Option<&PgPool>,
    spec: &ChartSpec,
    now: DateTime<Utc>,
    frozen_anchors: &[Option<f64>],
) -> Result<ChartData, AppError> {
    validate(spec, now)?;
    let (from, to, now_ts) = (
        load_from(&spec.range, now),
        spec.range.to.unwrap_or(now).timestamp(),
        now.timestamp(),
    );

    let series = try_join_all(spec.series.iter().map(|s| async move {
        match s {
            SeriesSpec::Onchain { network, address, .. } => {
                cg.onchain_candles(network, address, from, to, now_ts).await
            }
            SeriesSpec::Coin { id, .. } => cg.coin_candles(id, from, to, now_ts).await,
        }
    }));
    let overlay = async {
        let Some(w) = &spec.wallet else {
            return Ok(None);
        };
        let is_coin = spec
            .series
            .iter()
            .any(|s| matches!(s, SeriesSpec::Coin { id, .. } if *id == w.token));
        let mint = if is_coin {
            match cg.solana_mint(&w.token).await? {
                Some(m) => m,
                None if w.token == "solana" => "So11111111111111111111111111111111111111112".to_owned(),
                None => return Ok(None),
            }
        } else {
            w.token.clone()
        };
        let resolved = WalletSpec {
            address: w.address.clone(),
            token: mint,
        };
        wallet::fetch(cg, &resolved, spec.range.from.timestamp(), to)
            .await
            .map(Some)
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

    assemble(spec, fetched, wallet, images, now, frozen_anchors)
}

/// Pure part of [`build`]: anchor, events and stats from already-fetched series.
fn assemble(
    spec: &ChartSpec,
    fetched: Vec<Fetched>,
    wallet: Option<WalletData>,
    images: Vec<Option<String>>,
    now: DateTime<Utc>,
    frozen_anchors: &[Option<f64>],
) -> Result<ChartData, AppError> {
    let empty = |s: &SeriesSpec| AppError::token_not_found(format!("no price data for {}", s.label()));
    if let Some((s, _)) = spec.series.iter().zip(&fetched).find(|(_, f)| f.candles.is_empty()) {
        return Err(empty(s));
    }

    let anchor = spec
        .anchor
        .as_ref()
        .and_then(|a| anchor_data(a, &fetched, frozen_anchors));
    let view_from = spec.range.from.timestamp();
    let stats = stats(&fetched, anchor.as_ref().map_or(&[], |a| &a.prices), view_from);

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
        resolution: Resolution::Hour,
        view_from,
        series,
        anchor,
        events: events(
            &spec.annotations,
            load_from(&spec.range, now),
            spec.range.to.unwrap_or(now).timestamp(),
        ),
        wallet,
        stats,
        generated_at: now.timestamp(),
    })
}

/// Close of the candle nearest to `at` (ties go to the earlier candle).
pub fn nearest_candle(candles: &[Candle], at: i64) -> Option<&Candle> {
    candles.iter().min_by_key(|c| ((c.0 - at).abs(), c.0))
}

/// `t` is the primary series' anchor candle; each series' price is its frozen one, else its candle close.
fn anchor_data(a: &AnchorSpec, fetched: &[Fetched], frozen: &[Option<f64>]) -> Option<AnchorData> {
    let at = a.at.timestamp();
    let prices: Vec<_> = fetched
        .iter()
        .enumerate()
        .map(|(i, f)| {
            frozen
                .get(i)
                .copied()
                .flatten()
                .or_else(|| nearest_candle(&f.candles, at).map(|c| c.4))
        })
        .collect();
    Some(AnchorData {
        t: nearest_candle(&fetched[0].candles, at)?.0,
        price: prices[0]?,
        prices,
        kind: a.kind,
    })
}

/// Annotations inside `[from, to]` (unix seconds) as chart events.
fn events(annotations: &[Annotation], from: i64, to: i64) -> Vec<EventData> {
    annotations
        .iter()
        .filter(|a| (from..=to).contains(&a.at.timestamp()))
        .map(|a| EventData {
            t: a.at.timestamp(),
            label: a.label.clone(),
            short: a.short.clone().unwrap_or_else(|| a.label.clone()),
        })
        .collect()
}

/// Stats of the first of the non-empty `fetched` series, whose candles ascend. `change_pct` runs
/// from the open of the first candle in the view (from `view_from`) to the last close, not over
/// the extra history; `anchor_prices` (empty without an anchor) give each series' since-anchor %.
fn stats(fetched: &[Fetched], anchor_prices: &[Option<f64>], view_from: i64) -> Stats {
    let last_of = |f: &Fetched| f.candles[f.candles.len() - 1].4;
    let since_anchor_pcts: Vec<_> = fetched
        .iter()
        .enumerate()
        .map(|(i, f)| {
            anchor_prices
                .get(i)
                .copied()
                .flatten()
                .map(|p| (last_of(f) / p - 1.0) * 100.0)
        })
        .collect();
    // A series that ends before the view has no change in it: fall back to its last candle.
    let first = &fetched[0].candles;
    let view_open = first
        .iter()
        .find(|c| c.0 + HOUR_SECS > view_from)
        .unwrap_or(&first[first.len() - 1])
        .1;
    Stats {
        last: last_of(&fetched[0]),
        change_pct: (last_of(&fetched[0]) / view_open - 1.0) * 100.0,
        since_anchor_pct: since_anchor_pcts[0],
        since_anchor_pcts,
        volume_24h: fetched[0].volume_24h,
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
        let f = [Fetched {
            candles: candles(),
            volume_24h: 18.0,
        }];
        let s = stats(&f, &[Some(10.0)], 0);
        assert_eq!(s.last, 15.0);
        assert!((s.change_pct - 50.0).abs() < 1e-9);
        assert!((s.since_anchor_pct.unwrap() - 50.0).abs() < 1e-9);
        assert_eq!(s.volume_24h, 18.0);
        let none = stats(&f, &[], 0);
        assert!(none.since_anchor_pct.is_none() && none.since_anchor_pcts == [None]);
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
        let d = assemble(&spec, f, None, vec![None], t("1970-01-01T04:00:00Z"), &[]).unwrap();
        assert_eq!(
            d.anchor,
            Some(AnchorData {
                t: 3_600,
                price: 14.0,
                prices: vec![Some(14.0)],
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
        assert!(assemble(&spec, empty, None, vec![None], t("1970-01-01T04:00:00Z"), &[]).is_err());

        let f = vec![Fetched {
            candles: candles(),
            volume_24h: 7.0,
        }];
        let frozen = assemble(&spec, f, None, vec![None], t("1970-01-01T04:00:00Z"), &[Some(10.0)]).unwrap();
        assert_eq!(frozen.anchor.map(|a| a.price), Some(10.0));
        assert!((frozen.stats.since_anchor_pct.unwrap() - 50.0).abs() < 1e-9);
    }

    /// Two series: SOL (candles above) and ETH (a second set), anchored at t=3600.
    #[test]
    fn multi_series_anchor_prices_frozen_and_fallback() {
        let t = |s: &str| s.parse::<DateTime<Utc>>().unwrap();
        let coin = |id: &str| SeriesSpec::Coin {
            id: id.into(),
            label: id.into(),
        };
        let spec = ChartSpec {
            v: 1,
            variant: Variant::Report,
            title: "t".into(),
            series: vec![coin("solana"), coin("ethereum")],
            range: Range {
                from: t("1970-01-01T00:00:00Z"),
                to: Some(t("1970-01-01T03:00:00Z")),
            },
            anchor: Some(AnchorSpec {
                at: t("1970-01-01T01:00:00Z"),
                kind: AnchorKind::Called,
            }),
            annotations: vec![],
            wallet: None,
            theme: Theme::default(),
            prompt: None,
            aside: None,
            aspect: Default::default(),
            view: None,
        };
        let eth = vec![
            Candle(0, 1.0, 1.0, 1.0, 100.0, 0.0),
            Candle(3_600, 1.0, 1.0, 1.0, 200.0, 0.0),
            Candle(7_200, 1.0, 1.0, 1.0, 300.0, 0.0),
        ];
        let assemble_with = |frozen: &[Option<f64>]| {
            let f = vec![
                Fetched {
                    candles: candles(),
                    volume_24h: 7.0,
                },
                Fetched {
                    candles: eth.clone(),
                    volume_24h: 0.0,
                },
            ];
            assemble(&spec, f, None, vec![None, None], t("1970-01-01T04:00:00Z"), frozen).unwrap()
        };

        // Frozen at publish: both prices come from the stored values, not the candles.
        let d = assemble_with(&[Some(10.0), Some(150.0)]);
        let a = d.anchor.unwrap();
        assert_eq!((a.price, a.prices), (10.0, vec![Some(10.0), Some(150.0)]));
        assert_eq!(d.stats.since_anchor_pcts, [Some(50.0), Some(100.0)]);
        assert_eq!(d.stats.since_anchor_pct, Some(50.0));

        // Old chart: only index 0 is frozen, the rest is read from the candles.
        let d = assemble_with(&[Some(10.0)]);
        assert_eq!(d.anchor.unwrap().prices, [Some(10.0), Some(200.0)]);
        assert_eq!(d.stats.since_anchor_pcts, [Some(50.0), Some(50.0)]);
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

        let data = build(&cg, None, &spec, now, &[]).await.unwrap();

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

    /// A one-series spec over `from..now` (open-ended range).
    fn live_spec(series: SeriesSpec, from: DateTime<Utc>) -> ChartSpec {
        ChartSpec {
            v: 1,
            variant: Variant::Report,
            title: "t".into(),
            series: vec![series],
            range: Range { from, to: None },
            anchor: None,
            annotations: vec![],
            wallet: None,
            theme: Theme::default(),
            prompt: None,
            aside: None,
            aspect: Default::default(),
            view: None,
        }
    }

    #[test]
    fn load_from_reaches_a_year_back_or_the_longer_range_floored_to_midnight() {
        let t = |s: &str| s.parse::<DateTime<Utc>>().unwrap();
        let now = t("2026-12-15T10:00:00Z");
        let day = 86_400;
        let range = |from: &str, to: Option<&str>| Range {
            from: t(from),
            to: to.map(t),
        };
        // 3 months: a year before `now`, at midnight.
        assert_eq!(
            load_from(&range("2026-09-15T00:00:00Z", None), now),
            t("2025-12-15T00:00:00Z").timestamp()
        );
        // Closed range: a year before its own `to`, not before `now`.
        assert_eq!(
            load_from(&range("2026-01-01T00:00:00Z", Some("2026-02-01T12:00:00Z")), now),
            t("2025-02-01T00:00:00Z").timestamp()
        );
        // A range longer than a year keeps its start (floored).
        let long = load_from(&range("2025-01-10T05:00:00Z", None), now);
        assert_eq!(long, t("2025-01-10T00:00:00Z").timestamp());
        assert_eq!(long % day, 0);
    }

    /// SOL vs ETH, last 3 months: a year of hourly candles per series, opened at the requested start.
    #[tokio::test]
    async fn coin_chart_loads_a_year_hourly_and_opens_at_the_requested_range() {
        let t = |s: &str| s.parse::<DateTime<Utc>>().unwrap();
        let now = t("2026-12-15T10:00:00Z");
        let from = t("2026-09-15T10:00:00Z");
        let coin = |id: &str| SeriesSpec::Coin {
            id: id.into(),
            label: id.into(),
        };
        let mut spec = live_spec(coin("solana"), from);
        spec.series.push(coin("ethereum"));
        // Before the view but inside the loaded year: still an event.
        spec.annotations = vec![Annotation {
            at: t("2026-03-01T00:00:00Z"),
            label: "Old".into(),
            short: None,
        }];
        let cg = crate::testutil::mock_coingecko().await;

        let data = build(&cg, None, &spec, now, &[]).await.unwrap();

        assert_eq!(data.resolution, Resolution::Hour);
        assert_eq!(data.view_from, from.timestamp());
        let start = t("2025-12-15T00:00:00Z").timestamp();
        for s in &data.series {
            // 12+ chunks of 31 days stitched into one gapless hourly run to `now`.
            assert_eq!(s.candles[0].0, start);
            assert_eq!(s.candles.len() as i64, (now.timestamp() - start) / 3_600 + 1);
            assert!(s.candles.windows(2).all(|w| w[1].0 - w[0].0 == 3_600));
        }
        assert_eq!(data.events.len(), 1);
        // Stats follow the view, not the extra history.
        let c = &data.series[0].candles;
        let open = c.iter().find(|c| c.0 + 3_600 > data.view_from).unwrap().1;
        assert_eq!(data.stats.change_pct, (c[c.len() - 1].4 / open - 1.0) * 100.0);
    }

    #[tokio::test]
    async fn onchain_chart_pages_back_a_year_once_and_repeats_from_the_cache() {
        let t = |s: &str| s.parse::<DateTime<Utc>>().unwrap();
        let now = t("2026-12-15T10:00:00Z");
        let bonk = SeriesSpec::Onchain {
            network: "solana".into(),
            address: crate::testutil::BONK.into(),
            label: "BONK".into(),
        };
        let spec = live_spec(bonk, t("2026-09-15T10:00:00Z"));
        let (state, hits) = crate::testutil::state_counting_ohlcv().await;

        let data = build(&state.cg, None, &spec, now, &[]).await.unwrap();

        // 8 771 hourly candles at 1000 per page.
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 9);
        let c = &data.series[0].candles;
        assert_eq!(c.len(), 8_771);
        assert_eq!(c[0].0, t("2025-12-15T00:00:00Z").timestamp());
        assert_eq!(data.view_from, t("2026-09-15T10:00:00Z").timestamp());
        build(&state.cg, None, &spec, now, &[]).await.unwrap();
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 9, "repeat is cached");
    }
}
