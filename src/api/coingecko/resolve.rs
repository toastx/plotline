//! Token names -> chart series (ARCHITECTURE §4.1 step 3) and the token search route.

use futures::future::try_join_all;

use crate::{
    api::coingecko::{CoinGecko, SearchCoin},
    charts::validate::is_solana_address,
    error::AppError,
    types::{SeriesSpec, TokenKind, TokenResult},
};

const CANDIDATES: usize = 5;

/// A resolved series and, if the fallback to a CEX price happened, a note for the user.
pub struct Resolved {
    pub series: SeriesSpec,
    pub warning: Option<String>,
}

/// Search hit -> `onchain` when CoinGecko lists a Solana mint for it, else `coin`.
async fn to_result(cg: &CoinGecko, coin: &SearchCoin) -> Result<TokenResult, AppError> {
    let mint = cg.solana_mint(&coin.id).await?;
    Ok(TokenResult {
        label: coin.symbol.to_uppercase(),
        name: coin.name.clone(),
        kind: if mint.is_some() {
            TokenKind::Onchain
        } else {
            TokenKind::Coin
        },
        network: mint.as_ref().map(|_| "solana".into()),
        address: mint,
        coingecko_id: Some(coin.id.clone()),
        rank: coin.market_cap_rank,
    })
}

async fn mint_result(cg: &CoinGecko, mint: &str) -> Result<TokenResult, AppError> {
    let (name, symbol) = cg.onchain_token(mint).await?;
    Ok(TokenResult {
        label: symbol.to_uppercase(),
        name,
        kind: TokenKind::Onchain,
        network: Some("solana".into()),
        address: Some(mint.to_owned()),
        coingecko_id: None,
        rank: None,
    })
}

async fn candidates(cg: &CoinGecko, coins: &[SearchCoin]) -> Result<Vec<TokenResult>, AppError> {
    try_join_all(coins.iter().take(CANDIDATES).map(|c| to_result(cg, c))).await
}

/// Name, ticker, coin id or a pasted mint -> candidates for the spec editor.
pub async fn search(cg: &CoinGecko, query: &str) -> Result<Vec<TokenResult>, AppError> {
    let q = query.trim().trim_start_matches('$');
    search_inner(cg, q).await.map_err(|e| e.with_query(q))
}

async fn search_inner(cg: &CoinGecko, q: &str) -> Result<Vec<TokenResult>, AppError> {
    if q.is_empty() {
        return Ok(vec![]);
    }
    if q.chars().count() > 100 {
        return Err(AppError::InvalidSpec("search text is too long".into()));
    }
    if is_solana_address(q) {
        return Ok(vec![mint_result(cg, q).await?]);
    }
    candidates(cg, &cg.search(q).await?).await
}

/// Resolves one name the user (or the LLM) wrote. A mint skips search; otherwise the top-ranked
/// coin whose symbol, name or id matches exactly wins. No exact match is `token_not_found`
/// with the closest candidates, because guessing the wrong token is worse than asking.
pub async fn resolve(cg: &CoinGecko, name: &str) -> Result<Resolved, AppError> {
    let q = name.trim().trim_start_matches('$');
    resolve_inner(cg, q).await.map_err(|e| e.with_query(q))
}

async fn resolve_inner(cg: &CoinGecko, q: &str) -> Result<Resolved, AppError> {
    if is_solana_address(q) {
        let t = mint_result(cg, q).await?;
        return Ok(Resolved {
            series: onchain(t),
            warning: None,
        });
    }
    let coins = cg.search(q).await?;
    let exact = coins.iter().find(|c| {
        [&c.symbol, &c.name, &c.id]
            .iter()
            .any(|f| f.eq_ignore_ascii_case(q))
    });
    let Some(coin) = exact else {
        return Err(AppError::TokenNotFound {
            message: format!("no token matches \"{q}\""),
            query: Some(q.to_owned()),
            candidates: candidates(cg, &coins).await?,
        });
    };
    let t = to_result(cg, coin).await?;
    Ok(match t.kind {
        TokenKind::Onchain => Resolved {
            series: onchain(t),
            warning: None,
        },
        TokenKind::Coin => Resolved {
            warning: Some(format!("{} has no Solana pool, using CEX price", t.label)),
            series: SeriesSpec::Coin {
                id: coin.id.clone(),
                label: t.label,
            },
        },
    })
}

fn onchain(t: TokenResult) -> SeriesSpec {
    SeriesSpec::Onchain {
        network: "solana".into(),
        address: t.address.unwrap_or_default(),
        label: t.label,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::mock_coingecko;

    #[tokio::test]
    async fn resolves_onchain_coin_mint_and_unknown() {
        let cg = mock_coingecko().await;

        let bonk = resolve(&cg, "$bonk").await.expect("bonk");
        assert!(
            matches!(&bonk.series, SeriesSpec::Onchain { address, label, .. }
            if address == "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" && label == "BONK")
        );
        assert!(bonk.warning.is_none());

        let eth = resolve(&cg, "ETH").await.expect("eth");
        assert!(matches!(&eth.series, SeriesSpec::Coin { id, .. } if id == "ethereum"));
        assert_eq!(
            eth.warning.as_deref(),
            Some("ETH has no Solana pool, using CEX price")
        );

        let mint = resolve(&cg, "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263")
            .await
            .expect("mint");
        assert!(matches!(&mint.series, SeriesSpec::Onchain { label, .. } if label == "BONK"));

        let Err(AppError::TokenNotFound {
            query,
            candidates: cands,
            ..
        }) = resolve(&cg, "$bonkk").await
        else {
            panic!("expected token_not_found");
        };
        assert_eq!(query.as_deref(), Some("bonkk"));
        assert_eq!(cands.len(), 2);
        assert_eq!(cands[0].coingecko_id.as_deref(), Some("bonk"));

        // a mint the upstream does not know names itself too
        let missing = "11111111111111111111111111111111";
        let Err(AppError::TokenNotFound { query, .. }) = resolve(&cg, missing).await else {
            panic!("expected token_not_found for an unknown mint");
        };
        assert_eq!(query.as_deref(), Some(missing));

        let hits = search(&cg, "bonk").await.expect("search");
        assert_eq!(hits[0].rank, Some(160));
        assert!(search(&cg, "  ").await.expect("empty").is_empty());
    }
}
