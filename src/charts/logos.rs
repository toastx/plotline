//! Series logos, kept in `coin_logos` so CoinGecko is asked once per token, not once per chart.

use std::collections::HashMap;

use futures::future::join_all;
use sqlx::PgPool;

use crate::{api::coingecko::CoinGecko, error::AppError, types::SeriesSpec};

/// Row key: the CoinGecko coin id, or `network:address` for an onchain token.
fn key(series: &SeriesSpec) -> String {
    match series {
        SeriesSpec::Coin { id, .. } => id.clone(),
        SeriesSpec::Onchain { network, address, .. } => format!("{network}:{address}"),
    }
}

/// One logo per series, in series order. Never fails: a missing or failed lookup is `None`.
/// Stored rows win; the rest is fetched from CoinGecko and stored. Without `db`, nothing is stored.
pub async fn for_series(cg: &CoinGecko, db: Option<&PgPool>, series: &[SeriesSpec]) -> Vec<Option<String>> {
    let keys: Vec<String> = series.iter().map(key).collect();
    let mut logos = match db {
        Some(pool) => stored(pool, &keys).await.unwrap_or_else(|e| {
            tracing::error!(error = %e, "reading coin_logos failed");
            HashMap::new()
        }),
        None => HashMap::new(),
    };
    let misses: Vec<&SeriesSpec> = series.iter().filter(|s| !logos.contains_key(&key(s))).collect();
    if !misses.is_empty() {
        // ponytail: a token without a logo is looked up on every build (CoinGecko's cache absorbs
        // repeats for an hour); add a negative row if that call volume matters.
        let fetched = fetch(cg, &misses).await;
        if let Some(pool) = db
            && let Err(e) = upsert(pool, &fetched).await
        {
            tracing::error!(error = %e, "writing coin_logos failed");
        }
        logos.extend(fetched);
    }
    keys.iter().map(|k| logos.get(k).cloned()).collect()
}

/// Logos from CoinGecko by row key: one `/coins/markets` call for all coins, one token call per mint.
async fn fetch(cg: &CoinGecko, series: &[&SeriesSpec]) -> HashMap<String, String> {
    let coin_ids: Vec<&str> = series
        .iter()
        .filter_map(|s| match s {
            SeriesSpec::Coin { id, .. } => Some(id.as_str()),
            SeriesSpec::Onchain { .. } => None,
        })
        .collect();
    let onchain = join_all(series.iter().filter_map(|s| match s {
        SeriesSpec::Onchain { address, .. } => Some(async move { (key(s), cg.onchain_image(address).await) }),
        SeriesSpec::Coin { .. } => None,
    }));
    let (mut logos, onchain) = futures::join!(cg.coin_images(&coin_ids), onchain);
    logos.extend(onchain.into_iter().filter_map(|(k, image)| Some((k, image?))));
    logos
}

async fn stored(pool: &PgPool, keys: &[String]) -> Result<HashMap<String, String>, AppError> {
    let rows = sqlx::query_as::<_, (String, String)>("select id, logo_url from coin_logos where id = any($1)")
        .bind(keys)
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().collect())
}

/// Rows whose logo is unchanged are not rewritten, so repeated seeding leaves the table alone.
async fn upsert(pool: &PgPool, logos: &HashMap<String, String>) -> Result<(), AppError> {
    if logos.is_empty() {
        return Ok(());
    }
    let (ids, urls): (Vec<&str>, Vec<&str>) = logos.iter().map(|(k, v)| (k.as_str(), v.as_str())).unzip();
    sqlx::query(
        "insert into coin_logos (id, logo_url) select * from unnest($1::text[], $2::text[]) \
         on conflict (id) do update set logo_url = excluded.logo_url, updated_at = now() \
         where coin_logos.logo_url is distinct from excluded.logo_url",
    )
    .bind(ids)
    .bind(urls)
    .execute(pool)
    .await?;
    Ok(())
}

/// Stores the logos of the 250 top coins by market cap (the largest page `/coins/markets` allows).
pub async fn seed_top(cg: &CoinGecko, pool: &PgPool) -> Result<(), AppError> {
    let query = [
        ("order", "market_cap_desc".to_owned()),
        ("per_page", "250".into()),
        ("page", "1".into()),
    ];
    upsert(pool, &cg.market_images(&query).await?).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{BONK, NO_POOL_MINT, mock_coingecko, reset_db};

    fn coin(id: &str) -> SeriesSpec {
        SeriesSpec::Coin {
            id: id.into(),
            label: id.to_uppercase(),
        }
    }

    fn onchain(address: &str) -> SeriesSpec {
        SeriesSpec::Onchain {
            network: "solana".into(),
            address: address.into(),
            label: "T".into(),
        }
    }

    /// A client whose every request fails: any CoinGecko call is visible as a missing logo.
    fn dead_coingecko() -> CoinGecko {
        CoinGecko::new("k".into())
            .expect("client")
            .with_base_url("http://127.0.0.1:1")
    }

    async fn row(pool: &PgPool, id: &str) -> Option<String> {
        sqlx::query_scalar("select logo_url from coin_logos where id = $1")
            .bind(id)
            .fetch_optional(pool)
            .await
            .expect("select")
    }

    #[tokio::test]
    async fn coin_and_onchain_series_get_their_logo() {
        let cg = mock_coingecko().await;

        let logos = for_series(&cg, None, &[coin("bitcoin"), onchain(BONK)]).await;

        assert_eq!(
            logos,
            [
                Some("https://img.test/bitcoin.png".into()),
                Some("https://img.test/bonk-onchain.png".into())
            ]
        );
    }

    #[tokio::test]
    async fn failed_or_missing_logo_is_none() {
        let cg = mock_coingecko().await;

        // unknown mint (404), a token whose logo is `missing.png`, and CoinGecko being down
        let logos = for_series(&cg, None, &[onchain("unknown"), onchain(NO_POOL_MINT)]).await;
        assert_eq!(logos, [None, None]);
        assert_eq!(for_series(&dead_coingecko(), None, &[coin("bitcoin")]).await, [None]);
    }

    #[tokio::test]
    #[ignore = "needs TEST_DATABASE_URL, run scripts/test-db.sh"]
    async fn stored_logo_is_used_and_a_miss_is_fetched_then_stored() {
        let pool = reset_db().await;
        sqlx::query("insert into coin_logos (id, logo_url) values ('bitcoin', 'https://db.test/btc.png')")
            .execute(&pool)
            .await
            .expect("insert");

        // the stored row needs no CoinGecko call ...
        let logos = for_series(&dead_coingecko(), Some(&pool), &[coin("bitcoin")]).await;
        assert_eq!(logos, [Some("https://db.test/btc.png".into())]);

        // ... a miss is fetched, stored, and then served without CoinGecko
        let cg = mock_coingecko().await;
        let both = [coin("bitcoin"), coin("ethereum"), onchain(BONK)];
        let logos = for_series(&cg, Some(&pool), &both).await;
        assert_eq!(logos[0].as_deref(), Some("https://db.test/btc.png"));
        assert_eq!(logos[1].as_deref(), Some("https://img.test/ethereum.png"));
        assert_eq!(row(&pool, "ethereum").await, logos[1]);
        assert_eq!(row(&pool, &format!("solana:{BONK}")).await, logos[2]);
        assert_eq!(for_series(&dead_coingecko(), Some(&pool), &both).await, logos);
    }

    #[tokio::test]
    #[ignore = "needs TEST_DATABASE_URL, run scripts/test-db.sh"]
    async fn failed_lookup_stores_nothing_and_seeding_fills_the_table() {
        let pool = reset_db().await;

        let logos = for_series(&dead_coingecko(), Some(&pool), &[coin("bitcoin")]).await;
        assert_eq!(logos, [None]);
        assert_eq!(row(&pool, "bitcoin").await, None);

        seed_top(&mock_coingecko().await, &pool).await.expect("seed");
        assert_eq!(
            row(&pool, "bitcoin").await.as_deref(),
            Some("https://img.test/bitcoin.png")
        );
        assert_eq!(
            for_series(&dead_coingecko(), Some(&pool), &[coin("ethereum")]).await,
            [Some("https://img.test/ethereum.png".into())]
        );
    }
}
