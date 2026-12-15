//! Token names -> chart series (ARCHITECTURE §4.1 step 3) and the token search route.

use futures::future::{join_all, try_join_all};

use crate::{
    api::{
        coingecko::{CoinGecko, SearchCoin, fx},
        xstocks,
    },
    charts::validate::is_solana_address,
    error::AppError,
    types::{SeriesSpec, TokenKind, TokenResult},
};

const CANDIDATES: usize = 5;

/// A resolved series. A coin without a Solana mint silently uses its CEX price.
pub struct Resolved {
    pub series: SeriesSpec,
    /// The same token as a CoinGecko coin series, set only when a name (not a pasted mint)
    /// resolved to an onchain token that also has a coin id. Used if the onchain pool has no data.
    pub coin_fallback: Option<SeriesSpec>,
}

/// Search hit -> `onchain` when CoinGecko lists a Solana mint for it, else `coin`. An xStock is
/// always its coin, labelled like its card (`TSLAx`): its Solana mint would make it a memecoin.
async fn to_result(cg: &CoinGecko, coin: &SearchCoin) -> Result<TokenResult, AppError> {
    let xstock = xstocks::by_id(&coin.id).map(|x| x.symbol);
    let mint = match xstock {
        Some(_) => None,
        None => cg.solana_mint(&coin.id).await?,
    };
    Ok(TokenResult {
        label: xstock.map_or_else(|| coin.symbol.to_uppercase(), str::to_owned),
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
        image: coin.large.clone(),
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
        image: None,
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
    let (pairs, coins) = tokio::try_join!(fx_results(cg, q), async { candidates(cg, &cg.search(q).await?).await })?;
    Ok(pairs.into_iter().chain(coins).collect())
}

/// Currency pairs a query points at, as search results with the stablecoin's image. The image is
/// one cached `/coins/markets` call for all matches and is left out if that call fails.
async fn fx_results(cg: &CoinGecko, q: &str) -> Result<Vec<TokenResult>, AppError> {
    let pairs = fx::search_matches(q);
    if pairs.is_empty() {
        return Ok(Vec::new());
    }
    let images = cg
        .coin_images(&pairs.iter().map(|p| p.coin_id).collect::<Vec<_>>())
        .await;
    Ok(pairs
        .into_iter()
        .map(|p| TokenResult {
            label: p.label.to_owned(),
            name: p.name.to_owned(),
            kind: TokenKind::Coin,
            network: None,
            address: None,
            coingecko_id: Some(p.coin_id.to_owned()),
            rank: None,
            image: images.get(p.coin_id).cloned(),
        })
        .collect())
}

/// Names that never go through search, where it would pick an unrelated Solana token: an xStock
/// symbol, ticker or company name (`TSLAx`, `TSLA`, `Tesla`) is its CoinGecko coin, labelled
/// `TSLAx`; gold and silver are the gold-backed
/// `tether-gold` and silver-backed `kinesis-silver` (longest `ohlc/range` history), labelled XAU and XAG.
fn pinned(q: &str) -> Option<SeriesSpec> {
    let q = q.trim_start_matches('$');
    let (id, label) = match q.to_ascii_lowercase().as_str() {
        "xau" | "gold" => ("tether-gold", "XAU"),
        "xag" | "silver" => ("kinesis-silver", "XAG"),
        _ => xstocks::find(q).map(|x| (x.id, x.symbol))?,
    };
    Some(SeriesSpec::Coin {
        id: id.to_owned(),
        label: label.to_owned(),
    })
}

/// Resolves one name the user (or the LLM) wrote. A mint skips search; otherwise the top-ranked
/// coin whose symbol, name or id matches exactly wins. No exact match is `token_not_found`
/// with the closest candidates, because guessing the wrong token is worse than asking.
pub async fn resolve(cg: &CoinGecko, name: &str) -> Result<Resolved, AppError> {
    let q = name.trim().trim_start_matches('$');
    resolve_inner(cg, q).await.map_err(|e| e.with_query(q))
}

async fn resolve_inner(cg: &CoinGecko, q: &str) -> Result<Resolved, AppError> {
    // A supported pair is its stablecoin, no search and no onchain attempt.
    if let Some(pair) = fx::parse_pair(q) {
        return Ok(Resolved {
            series: SeriesSpec::Coin {
                id: pair.coin_id.to_owned(),
                label: pair.label.to_owned(),
            },
            coin_fallback: None,
        });
    }
    // Any other `ABC/DEF` is refused as is: no fuzzy matching of currencies.
    if fx::is_slash_pair(q) {
        return Err(AppError::TokenNotFound {
            message: format!("\"{q}\" is not a supported pair, try EUR/USD, JPY/USD, GBP/USD or AUD/USD"),
            query: Some(q.to_owned()),
            candidates: Vec::new(),
        });
    }
    if let Some(series) = pinned(q) {
        return Ok(Resolved {
            series,
            coin_fallback: None,
        });
    }
    if is_solana_address(q) {
        let t = mint_result(cg, q).await?;
        return Ok(Resolved {
            series: onchain(t),
            coin_fallback: None,
        });
    }
    let coins = cg.search(q).await?;
    let exact = coins
        .iter()
        .find(|c| [&c.symbol, &c.name, &c.id].iter().any(|f| f.eq_ignore_ascii_case(q)));
    let Some(coin) = exact else {
        return Err(AppError::TokenNotFound {
            message: format!("no token matches \"{q}\""),
            query: Some(q.to_owned()),
            candidates: candidates(cg, &with_typo_matches(cg, q, coins).await).await?,
        });
    };
    resolved(cg, coin).await
}

/// Resolves a bare ALL-CAPS word that may not be a ticker at all: only an exact symbol match
/// counts, anything else is `None` (not an error).
pub async fn resolve_guess(cg: &CoinGecko, name: &str) -> Result<Option<Resolved>, AppError> {
    let q = name.trim();
    if let Some(series) = pinned(q) {
        return Ok(Some(Resolved {
            series,
            coin_fallback: None,
        }));
    }
    let coins = cg.search(q).await?;
    match coins.iter().find(|c| c.symbol.eq_ignore_ascii_case(q)) {
        Some(coin) => resolved(cg, coin).await.map(Some),
        None => Ok(None),
    }
}

async fn resolved(cg: &CoinGecko, coin: &SearchCoin) -> Result<Resolved, AppError> {
    let t = to_result(cg, coin).await?;
    let as_coin = SeriesSpec::Coin {
        id: coin.id.clone(),
        label: t.label.clone(),
    };
    Ok(match t.kind {
        TokenKind::Onchain => Resolved {
            series: onchain(t),
            coin_fallback: Some(as_coin),
        },
        TokenKind::Coin => Resolved {
            series: as_coin,
            coin_fallback: None,
        },
    })
}

/// Cheap spelling repairs for a name that matched nothing: repeated letters collapsed
/// (`bonkkk` -> `bonk`), then one trailing letter dropped. At most 3, at least 3 letters long
/// (shorter ones only add noise), never the name itself.
fn typo_variants(q: &str) -> Vec<String> {
    let lower = q.to_lowercase();
    let mut collapsed = String::new();
    for c in lower.chars() {
        if !collapsed.ends_with(c) {
            collapsed.push(c);
        }
    }
    let without_last = |s: &str| s.chars().take(s.chars().count().saturating_sub(1)).collect::<String>();
    let mut out: Vec<String> = Vec::new();
    for v in [collapsed.clone(), without_last(&lower), without_last(&collapsed)] {
        if v.chars().count() >= 3 && v != lower && !out.contains(&v) {
            out.push(v);
        }
    }
    out
}

/// When the search for `q` found few coins, adds the hits of its typo variants (at most 3
/// extra, cached searches) and deduplicates. Coins that match a variant exactly (symbol, name
/// or id) come first, the rest follow by market-cap rank. Failed variant searches are skipped:
/// they only improve the suggestions.
async fn with_typo_matches(cg: &CoinGecko, q: &str, coins: Vec<SearchCoin>) -> Vec<SearchCoin> {
    if coins.len() >= CANDIDATES {
        return coins;
    }
    let variants = typo_variants(q);
    let extra = join_all(variants.iter().map(|v| cg.search(v))).await;
    let mut merged = coins;
    for coin in extra.into_iter().filter_map(Result::ok).flatten() {
        if !merged.iter().any(|c| c.id == coin.id) {
            merged.push(coin);
        }
    }
    let matches_variant = |c: &SearchCoin| {
        variants
            .iter()
            .any(|v| [&c.symbol, &c.name, &c.id].iter().any(|f| f.eq_ignore_ascii_case(v)))
    };
    merged.sort_by_key(|c| (!matches_variant(c), c.market_cap_rank.unwrap_or(u32::MAX)));
    merged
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
    async fn search_returns_coin_image() {
        let cg = mock_coingecko().await;

        let found = search(&cg, "eth").await.expect("search");
        assert_eq!(
            found[0].image.as_deref(),
            Some("https://coin-images.coingecko.com/coins/images/ethereum/large.png")
        );
    }

    /// A client that fails every request: resolving an xStock must not reach CoinGecko at all.
    fn offline() -> CoinGecko {
        CoinGecko::new("k".into())
            .expect("client")
            .with_base_url("http://127.0.0.1:1")
    }

    #[tokio::test]
    async fn xstock_tickers_resolve_to_their_coin_without_a_search() {
        let cases = [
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
        for (ticker, id) in cases {
            let plain = ticker.trim_end_matches('x');
            for typed in [
                ticker.to_owned(),
                ticker.to_lowercase(),
                format!("${ticker}"),
                plain.to_owned(),
            ] {
                let r = resolve(&offline(), &typed).await.expect(&typed);
                assert_eq!(
                    r.series,
                    SeriesSpec::Coin {
                        id: id.into(),
                        label: ticker.into()
                    },
                    "{typed}"
                );
                assert!(r.coin_fallback.is_none());
            }
            let guess = resolve_guess(&offline(), &ticker.to_uppercase()).await.expect("guess");
            let guessed = guess.expect("an xStock is never a miss").series;
            assert!(matches!(&guessed, SeriesSpec::Coin { id: got, .. } if got == id));
        }
    }

    #[tokio::test]
    async fn xstock_candidates_are_coins_not_their_solana_mint() {
        // The mock lists a Solana mint for tesla-xstock, as CoinGecko does.
        let cg = mock_coingecko().await;

        let found = search(&cg, "tslax").await.expect("search");
        assert_eq!(found[0].kind, TokenKind::Coin);
        assert_eq!(found[0].label, "TSLAx");
        assert_eq!(found[0].coingecko_id.as_deref(), Some("tesla-xstock"));
        assert_eq!((found[0].network.as_deref(), found[0].address.as_deref()), (None, None));

        // Resolved by its full name instead of the ticker: same series.
        let by_name = resolve(&cg, "Tesla xStock").await.expect("by name");
        assert_eq!(
            by_name.series,
            SeriesSpec::Coin {
                id: "tesla-xstock".into(),
                label: "TSLAx".into()
            }
        );
        assert!(by_name.coin_fallback.is_none());
    }

    #[tokio::test]
    async fn gold_and_silver_resolve_to_their_coin_without_a_search() {
        for (typed, id, label) in [
            ("XAU", "tether-gold", "XAU"),
            ("$gold", "tether-gold", "XAU"),
            ("Gold", "tether-gold", "XAU"),
            ("xag", "kinesis-silver", "XAG"),
            ("SILVER", "kinesis-silver", "XAG"),
        ] {
            let want = SeriesSpec::Coin {
                id: id.into(),
                label: label.into(),
            };
            assert_eq!(resolve(&offline(), typed).await.expect(typed).series, want, "{typed}");
            let guess = resolve_guess(&offline(), typed).await.expect(typed);
            assert_eq!(guess.expect("never a miss").series, want, "{typed} guess");
        }
    }

    #[tokio::test]
    async fn plain_tickers_still_go_through_search() {
        let cg = mock_coingecko().await;

        // Not xStocks: unchanged behaviour (a memecoin stays onchain, no match is an error).
        let bonk = resolve(&cg, "BONK").await.expect("bonk");
        assert!(matches!(&bonk.series, SeriesSpec::Onchain { label, .. } if label == "BONK"));
        assert!(matches!(
            resolve(&cg, "zzzzz").await,
            Err(AppError::TokenNotFound { .. })
        ));
    }

    #[tokio::test]
    async fn company_names_resolve_to_their_xstock() {
        for (typed, id, label) in [
            ("tesla", "tesla-xstock", "TSLAx"),
            ("Microsoft", "microsoft-xstock", "MSFTx"),
        ] {
            let r = resolve(&offline(), typed).await.expect(typed);
            assert_eq!(
                r.series,
                SeriesSpec::Coin {
                    id: id.into(),
                    label: label.into()
                },
                "{typed}"
            );
        }
    }

    #[tokio::test]
    async fn resolves_onchain_coin_mint_and_unknown() {
        let cg = mock_coingecko().await;

        let bonk = resolve(&cg, "$bonk").await.expect("bonk");
        assert!(matches!(&bonk.series, SeriesSpec::Onchain { address, label, .. }
            if address == "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" && label == "BONK"));

        let eth = resolve(&cg, "ETH").await.expect("eth");
        assert!(matches!(&eth.series, SeriesSpec::Coin { id, .. } if id == "ethereum"));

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

        // typos: repeated letters collapse, the query is kept as typed
        for (typo, expect) in [("bonkkk", "bonk"), ("sollll", "solana")] {
            let Err(AppError::TokenNotFound { query, candidates, .. }) = resolve(&cg, typo).await else {
                panic!("{typo} should not resolve to a token by itself");
            };
            assert_eq!(query.as_deref(), Some(typo));
            assert_eq!(candidates[0].coingecko_id.as_deref(), Some(expect), "{typo}");
        }
        let Err(AppError::TokenNotFound { candidates, .. }) = resolve(&cg, "zzzzz").await else {
            panic!("expected token_not_found");
        };
        assert!(candidates.is_empty());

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

    #[tokio::test]
    async fn pairs_resolve_without_any_network_call() {
        // nothing listens on port 9: a search or onchain lookup would fail
        let cg = CoinGecko::new("test-key".into())
            .expect("client")
            .with_base_url("http://127.0.0.1:9");
        for (name, label, id) in [
            ("EUR/USD", "EUR/USD", "euro-coin"),
            ("jpyusd", "JPY/USD", "jpysc"),
            ("$gbp/usd", "GBP/USD", "tokenised-gbp"),
            ("AUDUSD", "AUD/USD", "novatti-australian-digital-dollar"),
        ] {
            let r = resolve(&cg, name).await.expect(name);
            assert_eq!(
                r.series,
                SeriesSpec::Coin {
                    id: id.into(),
                    label: label.into()
                },
                "{name}"
            );
            assert!(r.coin_fallback.is_none());
        }
        let Err(AppError::TokenNotFound {
            query,
            candidates,
            message,
        }) = resolve(&cg, "CHF/USD").await
        else {
            panic!("an unknown pair is token_not_found, and needs no network to say so");
        };
        assert_eq!(query.as_deref(), Some("CHF/USD"));
        assert!(candidates.is_empty() && message.contains("EUR/USD"));
    }

    #[tokio::test]
    async fn search_lists_matching_pairs_first_with_their_image() {
        let cg = mock_coingecko().await;
        for q in ["jpy", "JPY/USD", "jpyusd", "yen", " $jpy "] {
            let found = search(&cg, q).await.expect(q);
            let first = &found[0];
            assert_eq!(
                (first.label.as_str(), first.name.as_str()),
                ("JPY/USD", "Japanese Yen / US Dollar"),
                "{q}"
            );
            assert_eq!(first.kind, TokenKind::Coin);
            assert_eq!(first.coingecko_id.as_deref(), Some("jpysc"));
            assert_eq!(first.image.as_deref(), Some("https://img.test/jpysc.png"));
            assert!(first.address.is_none() && first.network.is_none());
        }
        let eur = search(&cg, "eurusd").await.expect("eurusd");
        assert_eq!(eur[0].label, "EUR/USD");
        // normal results follow the pair
        let sol = search(&cg, "sol").await.expect("sol");
        assert!(sol.iter().all(|r| !r.label.contains('/')));
        // under 3 characters, or the quote side only: no pair
        for q in ["eu", "us", "usd", "bonk"] {
            let found = search(&cg, q).await.expect(q);
            assert!(found.iter().all(|r| !r.label.contains('/')), "{q}");
        }
    }

    #[test]
    fn typo_variants_are_few_and_never_the_input() {
        assert_eq!(typo_variants("bonkkk"), ["bonk", "bonkk", "bon"]);
        assert_eq!(typo_variants("sollll"), ["sol", "solll"]);
        assert_eq!(typo_variants("Bonkk"), ["bonk", "bon"]);
        assert_eq!(typo_variants("abcc"), ["abc"]);
        assert!(typo_variants("x").is_empty());
        assert!(typo_variants("abcdefgh").len() <= 3);
    }

    #[tokio::test]
    async fn guesses_need_an_exact_symbol() {
        let cg = mock_coingecko().await;
        assert!(resolve_guess(&cg, "BONK").await.expect("bonk").is_some());
        // "Bonk" is the coin's name and "bonk" its id, but a guess only counts symbols
        assert!(resolve_guess(&cg, "BONKK").await.expect("typo").is_none());
        assert!(resolve_guess(&cg, "ZZZ").await.expect("unknown").is_none());
    }
}
