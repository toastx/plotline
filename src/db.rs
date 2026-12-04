//! Postgres access (ARCHITECTURE §10). Runtime-checked queries only; user ids travel as text
//! and are cast to `uuid` in SQL.

use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{AssertSqlSafe, PgPool, postgres::PgPoolOptions, types::Json};

use crate::{
    error::AppError,
    types::{ChartListItem, ChartListResponse, ChartSpec, Plan, Variant},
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
    pub wallet: Option<String>,
    pub plan: Plan,
    pub plan_until: Option<DateTime<Utc>>,
}

pub async fn profile(pool: &PgPool, user: &str) -> Result<Profile, AppError> {
    let sql = format!(
        "select p.wallet, {EFFECTIVE_PLAN}, p.plan_until from profiles p where p.id = $1::uuid"
    );
    let (wallet, plan, plan_until) =
        sqlx::query_as::<_, (Option<String>, String, Option<DateTime<Utc>>)>(AssertSqlSafe(sql))
            .bind(user)
            .fetch_one(pool)
            .await?;
    Ok(Profile {
        wallet,
        plan: plan_of(&plan),
        plan_until,
    })
}

pub async fn charts_today(pool: &PgPool, user: &str) -> Result<u32, AppError> {
    let sql =
        format!("select count(*) from charts where owner = $1::uuid and created_at >= {DAY_START}");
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
    spec: &ChartSpec,
    daily_limit: Option<u32>,
) -> Result<bool, AppError> {
    let sql = format!(
        "insert into charts (id, anchor_price, owner, source, spec) \
         select $1::text, $2::float8, $3::uuid, 'web', $4::jsonb \
         where $5::bigint is null or (select count(*) from charts \
             where owner = $3::uuid and created_at >= {DAY_START}) < $5::bigint"
    );
    let done = sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .bind(anchor_price)
        .bind(owner)
        .bind(Json(spec))
        .bind(daily_limit.map(i64::from))
        .execute(pool)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// A stored chart joined with its owner's plan.
pub struct ChartRow {
    pub spec: ChartSpec,
    pub anchor_price: Option<f64>,
    pub owner_plan: Plan,
    pub created_at: DateTime<Utc>,
}

pub async fn get_chart(pool: &PgPool, id: &str) -> Result<Option<ChartRow>, AppError> {
    let sql = format!(
        "select c.spec, c.anchor_price::float8, coalesce({EFFECTIVE_PLAN}, 'free'), c.created_at \
         from charts c left join profiles p on p.id = c.owner where c.id = $1"
    );
    let row = sqlx::query_as::<_, (Json<ChartSpec>, Option<f64>, String, DateTime<Utc>)>(
        AssertSqlSafe(sql),
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|(spec, anchor_price, plan, created_at)| ChartRow {
        spec: spec.0,
        anchor_price,
        owner_plan: plan_of(&plan),
        created_at,
    }))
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
    let rows = sqlx::query_as::<_, (String, Option<String>, Option<String>, DateTime<Utc>)>(
        "select id, spec->>'title', spec->>'variant', created_at from charts \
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
        .map(|(id, title, variant, created_at)| ChartListItem {
            id,
            title: title.unwrap_or_default(),
            variant: match variant.as_deref() {
                Some("hairline") => Variant::Hairline,
                Some("report") => Variant::Report,
                _ => Variant::Heat,
            },
            created_at,
        })
        .collect();
    let next_cursor = charts
        .last()
        .filter(|_| has_more)
        .map(|c| format!("{}_{}", c.created_at.timestamp_micros(), c.id));
    Ok(ChartListResponse {
        charts,
        next_cursor,
    })
}

/// A `payments` row as the checkout routes see it.
pub struct Payment {
    pub user_id: Option<String>,
    pub reference: String,
    pub status: String,
    pub signature: Option<String>,
    pub created_at: DateTime<Utc>,
}

/// New pending plan payment; returns its id and creation time (expiry is `created_at` + 15 min).
pub async fn create_payment(
    pool: &PgPool,
    user: &str,
    reference: &str,
    amount_base: u64,
) -> Result<(String, DateTime<Utc>), AppError> {
    Ok(sqlx::query_as(
        "insert into payments (id, user_id, kind, reference, amount_base, status) \
         values (gen_random_uuid(), $1::uuid, 'plan', $2, $3, 'pending') \
         returning id::text, created_at",
    )
    .bind(user)
    .bind(reference)
    .bind(i64::try_from(amount_base).unwrap_or(i64::MAX))
    .fetch_one(pool)
    .await?)
}

pub async fn get_payment(pool: &PgPool, id: &str) -> Result<Option<Payment>, AppError> {
    let row = sqlx::query_as::<
        _,
        (
            Option<String>,
            String,
            String,
            Option<String>,
            DateTime<Utc>,
        ),
    >(
        "select user_id::text, reference, status, signature, created_at \
         from payments where id = $1::uuid",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(
        |(user_id, reference, status, signature, created_at)| Payment {
            user_id,
            reference,
            status,
            signature,
            created_at,
        },
    ))
}

pub async fn expire_payment(pool: &PgPool, id: &str) -> Result<(), AppError> {
    sqlx::query(
        "update payments set status = 'expired' where id = $1::uuid and status = 'pending'",
    )
    .bind(id)
    .execute(pool)
    .await?;
    Ok(())
}

/// What happened when a payment was confirmed.
#[derive(Debug, PartialEq)]
pub enum Activation {
    /// Confirmed; the user's new `plan_until`.
    Done(DateTime<Utc>),
    /// Another poll already confirmed or expired it.
    NotPending,
    /// This signature already activated a payment (unique constraint).
    SignatureUsed,
}

/// Marks the payment confirmed and extends the plan by 30 days, in one transaction. The
/// `status = 'pending'` guard and the unique `signature` stop a second activation.
pub async fn confirm_payment(
    pool: &PgPool,
    id: &str,
    user: &str,
    signature: &str,
) -> Result<Activation, AppError> {
    let mut tx = pool.begin().await?;
    let confirmed = sqlx::query(
        "update payments set status = 'confirmed', signature = $2, confirmed_at = now() \
         where id = $1::uuid and status = 'pending'",
    )
    .bind(id)
    .bind(signature)
    .execute(&mut *tx)
    .await;
    match confirmed {
        Ok(done) if done.rows_affected() == 1 => {}
        Ok(_) => return Ok(Activation::NotPending),
        Err(sqlx::Error::Database(d)) if d.is_unique_violation() => {
            return Ok(Activation::SignatureUsed);
        }
        Err(e) => return Err(e.into()),
    }
    let plan_until: DateTime<Utc> = sqlx::query_scalar(
        "update profiles set plan = 'pro', \
             plan_until = greatest(now(), coalesce(plan_until, now())) + interval '30 days' \
         where id = $1::uuid returning plan_until",
    )
    .bind(user)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Activation::Done(plan_until))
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
    use crate::types::{Range, SeriesSpec, Theme};

    fn spec(title: &str) -> ChartSpec {
        ChartSpec {
            v: 1,
            variant: Variant::Hairline,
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
                &spec("t"),
                Some(2),
            )
            .await
            .expect("insert");
            assert_eq!(inserted, ok);
        }
        assert_eq!(charts_today(&pool, u1).await.expect("count"), 2);
        assert!(
            insert_chart(&pool, "other", u2, None, &spec("u2"), Some(2))
                .await
                .expect("u2")
        );
        assert!(
            insert_chart(&pool, "unlim", u1, None, &spec("pro"), None)
                .await
                .expect("none")
        );

        let row = get_chart(&pool, "id_0").await.expect("get").expect("row");
        assert_eq!(row.spec, spec("t"));
        assert_eq!(row.anchor_price, Some(1.5));
        assert_eq!(row.owner_plan, Plan::Free);
        assert!(get_chart(&pool, "missing").await.expect("get").is_none());

        // Pro only while plan_until is in the future.
        sqlx::query("update profiles set plan = 'pro', plan_until = now() + interval '1 day' where id = $1::uuid")
            .bind(u1).execute(&pool).await.expect("upgrade");
        assert_eq!(profile(&pool, u1).await.expect("p").plan, Plan::Pro);
        sqlx::query(
            "update profiles set plan_until = now() - interval '1 day' where id = $1::uuid",
        )
        .bind(u1)
        .execute(&pool)
        .await
        .expect("expire");
        assert_eq!(profile(&pool, u1).await.expect("p").plan, Plan::Free);

        // Pagination: 3 charts for u1, pages of 2.
        let first = list_charts(&pool, u1, None, 2).await.expect("page 1");
        assert_eq!(first.charts.len(), 2);
        let cursor = first.next_cursor.expect("more");
        let second = list_charts(&pool, u1, Some(&cursor), 2)
            .await
            .expect("page 2");
        assert_eq!(second.charts.len(), 1);
        assert!(second.next_cursor.is_none());
        assert_eq!(first.charts[0].variant, Variant::Hairline);
        assert!(list_charts(&pool, u1, Some("junk"), 2).await.is_err());

        // llm_cache
        let v = serde_json::json!({"tokens": ["BONK"]});
        assert!(llm_cache_get(&pool, "h").await.expect("miss").is_none());
        llm_cache_put(&pool, "h", &v).await.expect("put");
        llm_cache_put(&pool, "h", &v).await.expect("put twice");
        assert_eq!(llm_cache_get(&pool, "h").await.expect("hit"), Some(v));
    }
}
