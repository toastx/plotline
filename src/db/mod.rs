//! Postgres access (ARCHITECTURE §10). Runtime-checked queries only; user ids travel as text
//! and are cast to `uuid` in SQL.

use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{AssertSqlSafe, PgPool, postgres::PgPoolOptions, types::Json};

use crate::{
    error::AppError,
    types::{ChartListItem, ChartListResponse, ChartSpec, Plan},
};

// The SQL below is assembled only from these constants, never from request data.

/// SQL for the plan a profile is entitled to right now (`p` is the profiles alias).
const EFFECTIVE_PLAN: &str = "case when p.plan = 'pro' and (p.plan_until is null \
     or p.plan_until > now()) then 'pro' else 'free' end";

/// Start of the current UTC day, the quota window.
const DAY_START: &str = "date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'";

/// Lazy pool: the server boots even when the database is down, queries then fail with 503.
pub fn connect(url: &str) -> anyhow::Result<PgPool> {
    Ok(PgPoolOptions::new().max_connections(5).connect_lazy(url)?)
}

/// Runs every `*.sql` in `dir` in file-name order over the simple-query protocol. The files are
/// idempotent, so this is safe to repeat; it is how `plotline-api migrate` applies them to
/// Supabase without the Supabase CLI.
pub async fn apply_migrations(pool: &PgPool, dir: &std::path::Path) -> anyhow::Result<()> {
    let mut files: Vec<_> = std::fs::read_dir(dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "sql"))
        .collect();
    files.sort();
    for file in files {
        sqlx::raw_sql(AssertSqlSafe(std::fs::read_to_string(&file)?))
            .execute(pool)
            .await?;
        tracing::info!(file = %file.display(), "migration applied");
    }
    Ok(())
}

fn plan_of(s: &str) -> Plan {
    if s == "pro" { Plan::Pro } else { Plan::Free }
}

/// Creates the profiles row on first sight (covers a missing auth trigger). A user missing
/// from `auth.users` breaks the foreign key and is reported as [`AppError::UnknownUser`].
pub async fn ensure_profile(pool: &PgPool, user: &str) -> Result<(), AppError> {
    sqlx::query("insert into profiles (id) values ($1::uuid) on conflict (id) do nothing")
        .bind(user)
        .execute(pool)
        .await
        .map_err(|e| match e {
            sqlx::Error::Database(d) if d.is_foreign_key_violation() => AppError::UnknownUser,
            e => e.into(),
        })?;
    Ok(())
}

/// A profile as shown by `/v1/me`; `plan` is already expiry-aware.
pub struct Profile {
    pub email: Option<String>,
    pub wallet: Option<String>,
    pub plan: Plan,
    pub plan_until: Option<DateTime<Utc>>,
}

pub async fn profile(pool: &PgPool, user: &str) -> Result<Profile, AppError> {
    let sql = format!("select p.email, p.wallet, {EFFECTIVE_PLAN}, p.plan_until from profiles p where p.id = $1::uuid");
    let (email, wallet, plan, plan_until) =
        sqlx::query_as::<_, (Option<String>, Option<String>, String, Option<DateTime<Utc>>)>(AssertSqlSafe(sql))
            .bind(user)
            .fetch_one(pool)
            .await?;
    Ok(Profile {
        email,
        wallet,
        plan: plan_of(&plan),
        plan_until,
    })
}

pub async fn charts_today(pool: &PgPool, user: &str) -> Result<u32, AppError> {
    let sql = format!("select count(*) from charts where owner = $1::uuid and created_at >= {DAY_START}");
    let n: i64 = sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(user)
        .fetch_one(pool)
        .await?;
    Ok(u32::try_from(n).unwrap_or(u32::MAX))
}

/// Inserts a chart unless the owner already has `daily_limit` charts today. Returns `false`
/// when the quota blocked it. ponytail: count and insert are one statement but not
/// serialised, so two simultaneous requests can overshoot the limit by one.
pub async fn insert_chart(
    pool: &PgPool,
    id: &str,
    owner: &str,
    anchor_price: Option<f64>,
    anchor_prices: Option<&[Option<f64>]>,
    spec: &ChartSpec,
    daily_limit: Option<u32>,
) -> Result<bool, AppError> {
    let sql = format!(
        "insert into charts (id, anchor_price, owner, source, spec, anchor_prices) \
         select $1::text, $2::float8, $3::uuid, 'web', $4::jsonb, $6::float8[] \
         where $5::bigint is null or (select count(*) from charts \
             where owner = $3::uuid and created_at >= {DAY_START}) < $5::bigint"
    );
    let done = sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .bind(anchor_price)
        .bind(owner)
        .bind(Json(spec))
        .bind(daily_limit.map(i64::from))
        .bind(anchor_prices)
        .execute(pool)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// A stored chart joined with its owner's plan.
pub struct ChartRow {
    pub spec: ChartSpec,
    pub anchor_price: Option<f64>,
    /// Per series; charts stored before `anchor_prices` get just `[anchor_price]`.
    pub anchor_prices: Vec<Option<f64>>,
    pub owner_plan: Plan,
    pub owner_wallet: Option<String>,
    pub created_at: DateTime<Utc>,
}

pub async fn get_chart(pool: &PgPool, id: &str) -> Result<Option<ChartRow>, AppError> {
    let sql = format!(
        "select c.spec, c.anchor_price::float8, c.anchor_prices, coalesce({EFFECTIVE_PLAN}, 'free'), \
         (select i.identity_data->'custom_claims'->>'address' from auth.identities i \
          where i.user_id = c.owner and i.provider = 'web3' limit 1), c.created_at \
         from charts c left join profiles p on p.id = c.owner where c.id = $1"
    );
    let row = sqlx::query_as::<
        _,
        (
            Json<ChartSpec>,
            Option<f64>,
            Option<Vec<Option<f64>>>,
            String,
            Option<String>,
            DateTime<Utc>,
        ),
    >(AssertSqlSafe(sql))
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(
        |(spec, anchor_price, anchor_prices, plan, owner_wallet, created_at)| ChartRow {
            spec: spec.0,
            anchor_price,
            anchor_prices: anchor_prices.unwrap_or_else(|| vec![anchor_price]),
            owner_plan: plan_of(&plan),
            owner_wallet,
            created_at,
        },
    ))
}

/// Cursor = `<created_at micros>_<id>`; ids may contain `_`, so split once.
fn parse_cursor(cursor: &str) -> Result<(DateTime<Utc>, &str), AppError> {
    let bad = || AppError::InvalidSpec("invalid cursor".into());
    let (micros, id) = cursor.split_once('_').ok_or_else(bad)?;
    let at = micros
        .parse()
        .ok()
        .and_then(DateTime::from_timestamp_micros)
        .ok_or_else(bad)?;
    Ok((at, id))
}

/// The user's charts, newest first, `limit` per page.
pub async fn list_charts(
    pool: &PgPool,
    user: &str,
    cursor: Option<&str>,
    limit: u32,
) -> Result<ChartListResponse, AppError> {
    let (at, id) = cursor.map(parse_cursor).transpose()?.unzip();
    let rows = sqlx::query_as::<_, (String, Option<String>, Option<String>, Option<f64>, Option<String>, DateTime<Utc>)>(
        "select id, spec->>'title', spec->>'variant', anchor_price::float8, spec->'anchor'->>'at', created_at from charts \
         where owner = $1::uuid and ($2::timestamptz is null or (created_at, id) < ($2, $3)) \
         order by created_at desc, id desc limit $4",
    )
    .bind(user)
    .bind(at)
    .bind(id)
    .bind(i64::from(limit) + 1)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() > limit as usize;
    let charts: Vec<ChartListItem> = rows
        .into_iter()
        .take(limit as usize)
        .map(
            |(id, title, variant, anchor_price, anchor_at, created_at)| ChartListItem {
                id,
                title: title.unwrap_or_default(),
                // The enum is the source of truth; an unknown or missing value shows as the default.
                variant: variant
                    .and_then(|v| serde_json::from_value(Value::String(v)).ok())
                    .unwrap_or_default(),
                anchor_price,
                anchor_at: anchor_at.and_then(|s| s.parse::<DateTime<Utc>>().ok()),
                created_at,
            },
        )
        .collect();
    let next_cursor = charts
        .last()
        .filter(|_| has_more)
        .map(|c| format!("{}_{}", c.created_at.timestamp_micros(), c.id));
    Ok(ChartListResponse { charts, next_cursor })
}

pub async fn llm_cache_get(pool: &PgPool, hash: &str) -> Result<Option<Value>, AppError> {
    Ok(
        sqlx::query_scalar::<_, Option<Value>>("select spec from llm_cache where prompt_hash = $1")
            .bind(hash)
            .fetch_optional(pool)
            .await?
            .flatten(),
    )
}

pub async fn llm_cache_put(pool: &PgPool, hash: &str, spec: &Value) -> Result<(), AppError> {
    sqlx::query("insert into llm_cache (prompt_hash, spec) values ($1, $2) on conflict do nothing")
        .bind(hash)
        .bind(Json(spec))
        .execute(pool)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{Range, SeriesSpec, Theme, Variant};

    fn spec(title: &str) -> ChartSpec {
        ChartSpec {
            v: 1,
            variant: Variant::Report,
            title: title.into(),
            series: vec![SeriesSpec::Coin {
                id: "bonk".into(),
                label: "BONK".into(),
            }],
            range: Range {
                from: "2026-09-03T00:00:00Z".parse().expect("date"),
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
        }
    }

    #[test]
    fn cursor_roundtrip_keeps_underscores_in_id() {
        let (at, id) = parse_cursor("1788393600000000_ab_c-d").expect("cursor");
        assert_eq!(at.timestamp(), 1_788_393_600);
        assert_eq!(id, "ab_c-d");
        assert!(parse_cursor("nope").is_err());
        assert!(parse_cursor("x_y").is_err());
    }

    /// Needs a throwaway Postgres: `TEST_DATABASE_URL=postgres://... cargo test -- --ignored
    /// --test-threads=1`. Resets the `public` and `auth` schemas.
    #[tokio::test]
    #[ignore]
    async fn db_roundtrip() {
        let pool = crate::testutil::reset_db().await;

        let (u1, u2) = (
            "6f1c0a52-1b7e-4a53-9d0e-0a1b2c3d4e5f",
            "11111111-2222-4333-8444-555555555555",
        );
        // The auth trigger creates the profile.
        sqlx::query("insert into auth.users (id) values ($1::uuid)")
            .bind(u1)
            .execute(&pool)
            .await
            .expect("user");
        let p = profile(&pool, u1).await.expect("trigger made profile");
        assert_eq!(p.plan, Plan::Free);
        // The trigger syncs email and wallet on update; a later login without them keeps them.
        for set in [
            "update auth.users set email = 'a@b.c', raw_user_meta_data = '{\"custom_claims\":{\"address\":\"WaLLet111\"}}' where id = $1::uuid",
            "update auth.users set email = null, raw_user_meta_data = '{}' where id = $1::uuid",
        ] {
            sqlx::query(set).bind(u1).execute(&pool).await.expect("update user");
            let p = profile(&pool, u1).await.expect("profile");
            assert_eq!(
                (p.email.as_deref(), p.wallet.as_deref()),
                (Some("a@b.c"), Some("WaLLet111"))
            );
        }
        // Without the trigger the upsert covers it, and is idempotent.
        sqlx::query("insert into auth.users (id) values ($1::uuid)")
            .bind(u2)
            .execute(&pool)
            .await
            .expect("user2");
        ensure_profile(&pool, u2).await.expect("upsert");
        ensure_profile(&pool, u2).await.expect("upsert again");

        // Quota: limit 2, third insert is refused; other users are unaffected.
        for (i, ok) in [true, true, false].into_iter().enumerate() {
            let inserted = insert_chart(
                &pool,
                &format!("id_{i}"),
                u1,
                Some(1.5),
                Some(&[Some(1.5), None]),
                &spec("t"),
                Some(2),
            )
            .await
            .expect("insert");
            assert_eq!(inserted, ok);
        }
        assert_eq!(charts_today(&pool, u1).await.expect("count"), 2);
        assert!(
            insert_chart(&pool, "other", u2, Some(2.0), None, &spec("u2"), Some(2))
                .await
                .expect("u2")
        );
        assert!(
            insert_chart(&pool, "unlim", u1, None, None, &spec("pro"), None)
                .await
                .expect("none")
        );

        let row = get_chart(&pool, "id_0").await.expect("get").expect("row");
        assert_eq!(row.spec, spec("t"));
        assert_eq!(row.anchor_price, Some(1.5));
        assert_eq!(row.anchor_prices, [Some(1.5), None]);
        assert_eq!(row.owner_plan, Plan::Free);
        assert_eq!(row.owner_wallet, None);
        // A chart stored without `anchor_prices` falls back to its one frozen price.
        let old = get_chart(&pool, "other").await.expect("get").expect("row");
        assert_eq!(old.anchor_prices, [Some(2.0)]);
        sqlx::query(
            "insert into auth.identities (user_id, provider, identity_data) values \
             ($1::uuid, 'web3', '{\"custom_claims\":{\"address\":\"WaLLet111\"}}'), \
             ($2::uuid, 'email', '{\"email\":\"a@b.c\"}')",
        )
        .bind(u1)
        .bind(u2)
        .execute(&pool)
        .await
        .expect("identities");
        let owned = get_chart(&pool, "id_0").await.expect("get").expect("row");
        assert_eq!(owned.owner_wallet.as_deref(), Some("WaLLet111"));
        let email = get_chart(&pool, "other").await.expect("get").expect("row");
        assert_eq!(email.owner_wallet, None, "an email identity is not a wallet");
        assert!(get_chart(&pool, "missing").await.expect("get").is_none());

        // Pro only while plan_until is in the future.
        sqlx::query("update profiles set plan = 'pro', plan_until = now() + interval '1 day' where id = $1::uuid")
            .bind(u1)
            .execute(&pool)
            .await
            .expect("upgrade");
        assert_eq!(profile(&pool, u1).await.expect("p").plan, Plan::Pro);
        sqlx::query("update profiles set plan_until = now() - interval '1 day' where id = $1::uuid")
            .bind(u1)
            .execute(&pool)
            .await
            .expect("expire");
        assert_eq!(profile(&pool, u1).await.expect("p").plan, Plan::Free);

        // Pagination: 3 charts for u1, pages of 2.
        let first = list_charts(&pool, u1, None, 2).await.expect("page 1");
        assert_eq!(first.charts.len(), 2);
        let cursor = first.next_cursor.expect("more");
        let second = list_charts(&pool, u1, Some(&cursor), 2).await.expect("page 2");
        assert_eq!(second.charts.len(), 1);
        assert!(second.next_cursor.is_none());
        assert_eq!(first.charts[0].variant, Variant::Report);
        assert!(list_charts(&pool, u1, Some("junk"), 2).await.is_err());

        // llm_cache
        let v = serde_json::json!({"tokens": ["BONK"]});
        assert!(llm_cache_get(&pool, "h").await.expect("miss").is_none());
        llm_cache_put(&pool, "h", &v).await.expect("put");
        llm_cache_put(&pool, "h", &v).await.expect("put twice");
        assert_eq!(llm_cache_get(&pool, "h").await.expect("hit"), Some(v));
    }
}
