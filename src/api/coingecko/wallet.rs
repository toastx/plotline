//! Wallet trades overlay (ARCHITECTURE §3.2 `wallet`, §4.2).

use std::collections::HashSet;

use chrono::{DateTime, Utc};
use futures::future::try_join_all;
use serde::Deserialize;

use crate::{
    api::coingecko::{CoinGecko, parse},
    error::AppError,
    types::{Trade, TradeKind, WalletData, WalletSpec},
};

/// The trades endpoint rejects windows wider than 30 days.
const WINDOW_SECS: i64 = 30 * 86_400;
/// ponytail: caps one window at 5 pages x 300 = 1500 trades (a bot wallet hits it); raise it or
/// aggregate server-side if the overlay needs more.
const MAX_PAGES: usize = 5;
const PNL_PAGE_SIZE: usize = 300;

#[derive(Deserialize)]
struct TradesPage {
    data: Vec<RawTrade>,
    meta: TradesMeta,
}

#[derive(Deserialize)]
struct TradesMeta {
    next_cursor: Option<String>,
}

#[derive(Deserialize)]
struct RawTrade {
    id: String,
    attributes: TradeAttributes,
}

/// Amounts and prices arrive as decimal strings.
#[derive(Deserialize)]
struct TradeAttributes {
    block_timestamp: DateTime<Utc>,
    tx_hash: String,
    from_token_address: String,
    to_token_address: String,
    from_token_amount: String,
    to_token_amount: String,
    price_from_in_usd: String,
    price_to_in_usd: String,
    volume_in_usd: String,
}

/// Direction is derived from which side of the swap is `token`, not from the API's `kind`
/// (that one is relative to the pool). Trades where `token` is on neither side are dropped.
fn to_trade(raw: &TradeAttributes, token: &str) -> Option<Trade> {
    let (kind, amount, price) = if raw.to_token_address == token {
        (TradeKind::Buy, &raw.to_token_amount, &raw.price_to_in_usd)
    } else if raw.from_token_address == token {
        (
            TradeKind::Sell,
            &raw.from_token_amount,
            &raw.price_from_in_usd,
        )
    } else {
        return None;
    };
    Some(Trade {
        t: raw.block_timestamp.timestamp(),
        kind,
        price_usd: price.parse().ok()?,
        amount: amount.parse().ok()?,
        usd: raw.volume_in_usd.parse().ok()?,
        tx: raw.tx_hash.clone(),
    })
}

/// 30-day windows covering `[from, to]`.
fn windows(from: i64, to: i64) -> Vec<(i64, i64)> {
    (from..to)
        .step_by(WINDOW_SECS as usize)
        .map(|a| (a, (a + WINDOW_SECS).min(to)))
        .collect()
}

/// All trades of one window, following `next_cursor`.
async fn window_trades(
    cg: &CoinGecko,
    w: &WalletSpec,
    window: (i64, i64),
) -> Result<Vec<(String, Trade)>, AppError> {
    let mut out = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..MAX_PAGES {
        let body = cg
            .wallet_trades(&w.address, &w.token, window, cursor.as_deref())
            .await?;
        let page: TradesPage = parse(&body)?;
        out.extend(
            page.data
                .iter()
                .filter_map(|r| Some((r.id.clone(), to_trade(&r.attributes, &w.token)?))),
        );
        cursor = page.meta.next_cursor;
        if cursor.is_none() {
            break;
        }
    }
    Ok(out)
}

#[derive(Deserialize)]
struct PnlPage {
    data: PnlData,
}
#[derive(Deserialize)]
struct PnlData {
    attributes: PnlAttributes,
}
#[derive(Deserialize)]
struct PnlAttributes {
    token_stats: Vec<TokenStat>,
}

#[derive(Debug, Deserialize)]
struct TokenStat {
    address: String,
    realized_pnl_usd: Option<String>,
    unrealized_pnl_usd: Option<String>,
    average_buy_price_usd: Option<String>,
}

/// All-time PnL line for `token`, if the wallet ever traded it. Errors degrade to `None`
/// so a PnL outage still leaves the trade markers.
async fn token_pnl(cg: &CoinGecko, w: &WalletSpec) -> Option<TokenStat> {
    for page in 1..=MAX_PAGES as u32 {
        let body = cg.wallet_pnl(&w.address, page).await.ok()?;
        let stats = parse::<PnlPage>(&body).ok()?.data.attributes.token_stats;
        let full = stats.len() >= PNL_PAGE_SIZE;
        if let Some(found) = stats.into_iter().find(|s| s.address == w.token) {
            return Some(found);
        }
        if !full {
            return None;
        }
    }
    None
}

/// Average-cost accounting over the fetched trades: `(avg_buy, realized, unrealized)`.
/// Open positions are marked at the last trade price. Sells of tokens bought before the
/// window realise nothing (their cost basis is unknown).
fn average_cost(trades: &[Trade]) -> (f64, f64, f64) {
    let (mut qty, mut cost, mut realized) = (0.0_f64, 0.0_f64, 0.0_f64);
    let (mut bought_qty, mut bought_usd) = (0.0, 0.0);
    for t in trades {
        match t.kind {
            TradeKind::Buy => {
                qty += t.amount;
                cost += t.usd;
                bought_qty += t.amount;
                bought_usd += t.usd;
            }
            TradeKind::Sell if qty > 0.0 => {
                let sold = t.amount.min(qty);
                let basis = cost / qty * sold;
                realized += t.price_usd * sold - basis;
                cost -= basis;
                qty -= sold;
            }
            TradeKind::Sell => {}
        }
    }
    let avg_buy = if bought_qty > 0.0 {
        bought_usd / bought_qty
    } else {
        0.0
    };
    let mark = trades.last().map_or(0.0, |t| t.price_usd);
    (avg_buy, realized, qty * mark - cost)
}

/// Trades in `[from, to]` plus PnL figures. PnL comes from CoinGecko (all-time) when it has
/// the token, otherwise it is computed from the in-range trades.
pub async fn fetch(
    cg: &CoinGecko,
    w: &WalletSpec,
    from: i64,
    to: i64,
) -> Result<WalletData, AppError> {
    let (pages, pnl) = futures::join!(
        try_join_all(
            windows(from, to)
                .into_iter()
                .map(|win| window_trades(cg, w, win))
        ),
        token_pnl(cg, w)
    );
    let mut seen = HashSet::new();
    let mut trades: Vec<Trade> = pages?
        .into_iter()
        .flatten()
        .filter(|(id, _)| seen.insert(id.clone()))
        .map(|(_, t)| t)
        .collect();
    trades.sort_by_key(|t| t.t);

    let (avg, realized, unrealized) = average_cost(&trades);
    let num = |v: Option<String>| v.and_then(|s| s.parse::<f64>().ok());
    Ok(match pnl {
        Some(p) => WalletData {
            avg_buy_usd: num(p.average_buy_price_usd).unwrap_or(avg),
            realized_pnl_usd: num(p.realized_pnl_usd).unwrap_or(realized),
            unrealized_pnl_usd: num(p.unrealized_pnl_usd).unwrap_or(0.0),
            trades,
        },
        None => WalletData {
            avg_buy_usd: avg,
            realized_pnl_usd: realized,
            unrealized_pnl_usd: unrealized,
            trades,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const TOKEN: &str = "TOKEN";

    fn raw(kind_buy: bool, ts: &str, amount: &str, price: &str, usd: &str) -> TradeAttributes {
        let (from, to) = if kind_buy {
            ("USDC", TOKEN)
        } else {
            (TOKEN, "USDC")
        };
        TradeAttributes {
            block_timestamp: ts.parse().expect("ts"),
            tx_hash: "sig".into(),
            from_token_address: from.into(),
            to_token_address: to.into(),
            from_token_amount: amount.into(),
            to_token_amount: amount.into(),
            price_from_in_usd: price.into(),
            price_to_in_usd: price.into(),
            volume_in_usd: usd.into(),
        }
    }

    fn trade(kind: TradeKind, t: i64, amount: f64, price: f64) -> Trade {
        Trade {
            t,
            kind,
            price_usd: price,
            amount,
            usd: amount * price,
            tx: "x".into(),
        }
    }

    #[test]
    fn direction_follows_the_token_side() {
        let buy = to_trade(
            &raw(true, "2026-10-03T00:00:00Z", "100", "0.5", "50"),
            TOKEN,
        )
        .expect("buy");
        assert_eq!(
            (buy.kind, buy.amount, buy.price_usd, buy.usd),
            (TradeKind::Buy, 100.0, 0.5, 50.0)
        );
        let sell =
            to_trade(&raw(false, "2026-10-03T00:00:00Z", "10", "0.7", "7"), TOKEN).expect("sell");
        assert_eq!(sell.kind, TradeKind::Sell);
        assert!(to_trade(&raw(true, "2026-10-03T00:00:00Z", "1", "x", "1"), TOKEN).is_none());
        assert!(to_trade(&raw(true, "2026-10-03T00:00:00Z", "1", "1", "1"), "OTHER").is_none());
    }

    #[test]
    fn windows_cover_range_in_30_day_slices() {
        let d = 86_400;
        assert_eq!(windows(0, 10 * d), vec![(0, 10 * d)]);
        assert_eq!(
            windows(0, 70 * d),
            vec![(0, 30 * d), (30 * d, 60 * d), (60 * d, 70 * d)]
        );
        assert!(windows(5, 5).is_empty());
    }

    #[test]
    fn average_cost_accounting() {
        let trades = [
            trade(TradeKind::Buy, 1, 100.0, 1.0),
            trade(TradeKind::Buy, 2, 100.0, 3.0),
            trade(TradeKind::Sell, 3, 50.0, 4.0),
        ];
        let (avg, realized, unrealized) = average_cost(&trades);
        assert!((avg - 2.0).abs() < 1e-9);
        // basis 2.0 per token: sold 50 at 4.0
        assert!((realized - 100.0).abs() < 1e-9);
        // 150 left, cost 300, marked at 4.0
        assert!((unrealized - 300.0).abs() < 1e-9);
        assert_eq!(
            average_cost(&[trade(TradeKind::Sell, 1, 5.0, 1.0)]),
            (0.0, 0.0, 0.0)
        );
    }

    #[test]
    fn parses_documented_page_shape() {
        let body = json!({"data": [{"id": "a", "type": "trade", "attributes": {
            "pool_address": "p", "pool_dex": "raydium", "block_number": 1,
            "block_timestamp": "2026-09-19T09:11:23Z", "tx_hash": "sig",
            "tx_from_address": "w", "kind": "buy",
            "from_token_address": "USDC", "to_token_address": TOKEN,
            "from_token_amount": "5", "to_token_amount": "100",
            "price_from_in_usd": "1", "price_to_in_usd": "0.05",
            "price_from_in_currency_token": "1", "price_to_in_currency_token": "1",
            "volume_in_usd": "5", "is_anomalous": false}}],
            "meta": {"next_cursor": null}});
        let page: TradesPage = parse(&body).expect("page");
        assert!(page.meta.next_cursor.is_none());
        let t = to_trade(&page.data[0].attributes, TOKEN).expect("trade");
        assert_eq!((t.t, t.amount, t.price_usd), (1_789_809_083, 100.0, 0.05));
    }
}
