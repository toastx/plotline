//! Chart CRUD, `/v1/me` and the internal chart routes.

use std::sync::Arc;

use axum::{
    Extension, Json,
    extract::{Path, State},
    http::StatusCode,
};
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use serde::Deserialize;
use sqlx::PgPool;

use super::{builder, validate::validate};
use crate::{
    api::routes::AppState,
    auth::User,
    db,
    error::{ApiJson, ApiQuery, AppError},
    types::{
        AnchorKind, AnchorSpec, Annotation, ChartData, ChartListResponse, ChartSpec, CreateChartRequest,
        CreateChartResponse, InternalChartResponse, MeResponse, Plan, Range, SeriesSpec, Theme, Usage, Variant,
        WalletSpec,
    },
};

/// Free-plan charts per UTC day.
const FREE_DAILY_LIMIT: u32 = 5;
const DEFAULT_PAGE: u32 = 20;
const MAX_PAGE: u32 = 100;

/// Seconds from `now` to the next UTC midnight, when the daily quota window resets.
fn seconds_until_utc_midnight(now: DateTime<Utc>) -> u32 {
    let next = (now.date_naive() + chrono::Days::new(1))
        .and_hms_opt(0, 0, 0)
        .map_or(now, |t| t.and_utc());
    u32::try_from((next - now).num_seconds())
        .unwrap_or(86_400)
        .clamp(1, 86_400)
}

/// Daily cap of a plan; `None` means unlimited.
fn daily_limit(plan: Plan) -> Option<u32> {
    (plan == Plan::Free).then_some(FREE_DAILY_LIMIT)
}

/// Makes sure the caller has a profile row and returns it.
async fn profile_of(pool: &PgPool, user: &str) -> Result<db::Profile, AppError> {
    db::ensure_profile(pool, user).await?;
    db::profile(pool, user).await
}

/// `GET /v1/me`
pub async fn me(
    State(state): State<AppState>,
    Extension(User(user)): Extension<User>,
) -> Result<Json<MeResponse>, AppError> {
    let pool = state.pool()?;
    let profile = profile_of(pool, &user).await?;
    Ok(Json(MeResponse {
        id: user.clone(),
        email: profile.email,
        wallet: profile.wallet,
        plan: profile.plan,
        plan_until: profile.plan_until,
        usage: Usage {
            charts_today: db::charts_today(pool, &user).await?,
            limit: daily_limit(profile.plan),
        },
    }))
}

/// `POST /v1/charts`. `call` stamps the anchor with the server clock; any spec with an anchor
/// gets its anchor price frozen from the candles at creation.
pub async fn create(
    State(state): State<AppState>,
    Extension(User(user)): Extension<User>,
    ApiJson(req): ApiJson<CreateChartRequest>,
) -> Result<(StatusCode, Json<CreateChartResponse>), AppError> {
    let pool = state.pool()?;
    let now = Utc::now();
    let mut spec = req.spec;
    if req.call {
        spec.anchor = Some(AnchorSpec {
            at: now,
            kind: AnchorKind::Called,
        });
        spec.range.to = None;
    }
    validate(&spec, now)?;

    let profile = profile_of(pool, &user).await?;
    let limit = daily_limit(profile.plan);
    let over = |used: u32| limit.is_some_and(|l| used >= l);
    let quota_error = || AppError::QuotaExceeded {
        message: format!("Free plan: {FREE_DAILY_LIMIT} charts per day"),
        retry_after: seconds_until_utc_midnight(Utc::now()),
    };
    if over(db::charts_today(pool, &user).await?) {
        return Err(quota_error());
    }

    let anchor = match spec.anchor {
        Some(_) => {
            builder::build(&state.cg, state.db.as_ref(), &spec, now, &[])
                .await?
                .anchor
        }
        None => None,
    };
    let anchor_price = anchor.as_ref().map(|a| a.price);
    let id = nanoid::nanoid!(8);
    let prices = anchor.as_ref().map(|a| a.prices.as_slice());
    if !db::insert_chart(pool, &id, &user, anchor_price, prices, &spec, limit).await? {
        return Err(quota_error());
    }
    tracing::info!(chart_id = %id, call = req.call, "chart created");
    Ok((
        StatusCode::CREATED,
        Json(CreateChartResponse {
            url: format!("{}/c/{id}", state.config.public_web_url),
            id,
            anchor_price,
        }),
    ))
}

#[derive(Deserialize)]
pub struct ListParams {
    cursor: Option<String>,
    limit: Option<u32>,
}

/// `GET /v1/charts`
pub async fn list(
    State(state): State<AppState>,
    Extension(User(user)): Extension<User>,
    ApiQuery(p): ApiQuery<ListParams>,
) -> Result<Json<ChartListResponse>, AppError> {
    let limit = p.limit.unwrap_or(DEFAULT_PAGE).clamp(1, MAX_PAGE);
    Ok(Json(
        db::list_charts(state.pool()?, &user, p.cursor.as_deref(), limit).await?,
    ))
}

/// Built-in charts served without a database: `demo` and `demo-wallet`.
fn builtin_spec(id: &str, now: DateTime<Utc>) -> Option<ChartSpec> {
    match id {
        "demo" => Some(demo_spec(now)),
        "demo-wallet" => Some(demo_wallet_spec()),
        _ => None,
    }
}

/// BONK with a real, low-frequency wallet's trades (22 in range, 11 buys and 11 sells). The
/// range is fixed (29 days, one trades call) so the demo does not drift when the wallet goes quiet.
fn demo_wallet_spec() -> ChartSpec {
    const BONK: &str = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    let day = |month, day| {
        chrono::NaiveDate::from_ymd_opt(2026, month, day)
            .and_then(|d| d.and_hms_opt(0, 0, 0))
            .map_or_else(Utc::now, |d| d.and_utc())
    };
    ChartSpec {
        v: 1,
        variant: Variant::Hairline,
        title: "BONK wallet trades, Nov 2026".into(),
        series: vec![SeriesSpec::Onchain {
            network: "solana".into(),
            address: BONK.into(),
            label: "BONK".into(),
        }],
        range: Range {
            from: day(11, 4),
            to: Some(day(12, 3)),
        },
        anchor: None,
        annotations: vec![],
        wallet: Some(WalletSpec {
            address: "5nnYzhoDxXyooCJb6UVXqDZeCavE7SPwkq6avAxag28p".into(),
            token: BONK.into(),
        }),
        theme: Theme::default(),
        prompt: None,
        aside: None,
        aspect: Default::default(),
        view: None,
    }
}

/// BONK (onchain) vs WIF (coin) over the last 3 months, one annotation. Served without a DB.
fn demo_spec(now: DateTime<Utc>) -> ChartSpec {
    let ago = |days| now - ChronoDuration::days(days);
    ChartSpec {
        v: 1,
        variant: Variant::Report,
        title: "BONK vs WIF, last 3 months".into(),
        series: vec![
            SeriesSpec::Onchain {
                network: "solana".into(),
                address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263".into(),
                label: "BONK".into(),
            },
            SeriesSpec::Coin {
                id: "dogwifcoin".into(),
                label: "WIF".into(),
            },
        ],
        range: Range {
            from: ago(90),
            to: None,
        },
        anchor: Some(AnchorSpec {
            at: ago(60),
            kind: AnchorKind::Called,
        }),
        annotations: vec![Annotation {
            at: ago(30),
            label: "Demo marker".into(),
            short: Some("Demo".into()),
        }],
        wallet: None,
        theme: Theme::default(),
        prompt: None,
        aside: None,
        aspect: Default::default(),
        view: None,
    }
}

/// `GET /internal/charts/:id`
pub async fn internal_chart(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<InternalChartResponse>, AppError> {
    let now = Utc::now();
    if let Some(spec) = builtin_spec(&id, now) {
        return Ok(Json(InternalChartResponse {
            id,
            spec,
            anchor_price: None,
            owner_plan: Plan::Free,
            owner_wallet: None,
            created_at: now,
        }));
    }
    let row = db::get_chart(state.pool()?, &id).await?.ok_or(AppError::NotFound)?;
    Ok(Json(InternalChartResponse {
        id,
        spec: row.spec,
        anchor_price: row.anchor_price,
        owner_plan: row.owner_plan,
        owner_wallet: row.owner_wallet,
        created_at: row.created_at,
    }))
}

/// `GET /internal/charts/:id/data`, cached 60 s per chart id.
pub async fn internal_chart_data(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Arc<ChartData>>, AppError> {
    let data = state
        .data
        .try_get_with(id.clone(), async {
            let now = Utc::now();
            let (spec, frozen) = if let Some(spec) = builtin_spec(&id, now) {
                (spec, vec![])
            } else {
                let row = db::get_chart(state.pool()?, &id).await?.ok_or(AppError::NotFound)?;
                (row.spec, row.anchor_prices)
            };
            builder::build(&state.cg, state.db.as_ref(), &spec, now, &frozen)
                .await
                .map(Arc::new)
        })
        .await
        .map_err(|e| (*e).clone())?;
    Ok(Json(data))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_charts_are_valid_specs() {
        let now = Utc::now();
        for id in ["demo", "demo-wallet"] {
            let spec = builtin_spec(id, now).expect(id);
            validate(&spec, now).expect(id);
        }
        let w = demo_wallet_spec();
        let days = (w.range.to.expect("closed range") - w.range.from).num_days();
        assert_eq!(days, 29, "one 30-day trades window");
        assert!(builtin_spec("nope", now).is_none());
    }

    #[test]
    fn quota_resets_at_the_next_utc_midnight() {
        let at = |s: &str| s.parse::<DateTime<Utc>>().expect("ts");
        assert_eq!(seconds_until_utc_midnight(at("2026-12-06T23:59:59Z")), 1);
        assert_eq!(seconds_until_utc_midnight(at("2026-12-06T12:00:00Z")), 43_200);
        assert_eq!(seconds_until_utc_midnight(at("2026-12-06T00:00:00Z")), 86_400);
        assert_eq!(seconds_until_utc_midnight(at("2026-12-31T23:00:00Z")), 3_600);
    }
}
