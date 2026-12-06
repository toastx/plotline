//! Prompt -> spec -> data (ARCHITECTURE §4.1) and the token search route.

use std::sync::{
    Arc,
    atomic::{AtomicU32, Ordering},
};
use std::time::{Duration, Instant};

use axum::{
    Extension, Json,
    extract::{Query, State},
};
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use futures::future::join_all;
use moka::future::Cache;
use serde::Deserialize;

use crate::{
    api::{
        coingecko::resolve,
        keywords,
        llm::{self, LlmSpec},
        routes::AppState,
    },
    auth::{Caller, client_ip},
    charts::builder,
    db,
    error::AppError,
    types::{AnchorSpec, Annotation, ChartSpec, PreviewRequest, PreviewResponse, Range, Theme, TokenSearchResponse},
};

const WINDOW: Duration = Duration::from_secs(60);
const PREVIEWS_PER_MINUTE: u32 = 30;
const ANON_SEARCHES_PER_MINUTE: u32 = 60;
const MAX_PROMPT_CHARS: usize = 500;
const MAX_SERIES: usize = 3;
const DEFAULT_RANGE_DAYS: i64 = 90;

/// One counting window: when it opened and how many calls it has seen.
struct Window {
    opened: Instant,
    hits: AtomicU32,
}

/// Fixed-window counter per key. Entries expire with their minute and the table is capped, so
/// memory stays bounded even under a flood of distinct IPs. ponytail: in-memory, so it resets
/// on restart and is per instance; move to Postgres/Redis if the API ever runs on more than one box.
#[derive(Clone)]
pub struct Limiter {
    windows: Cache<String, Arc<Window>>,
}

impl Limiter {
    pub fn new() -> Self {
        Self {
            windows: Cache::builder().max_capacity(50_000).time_to_live(WINDOW).build(),
        }
    }

    /// Counts one hit for `key`: `Ok` while within `limit` for the current minute, otherwise
    /// the seconds until the window resets.
    pub async fn allow(&self, key: &str, limit: u32) -> Result<(), u32> {
        let window = self
            .windows
            .get_with(key.to_owned(), async {
                Arc::new(Window {
                    opened: Instant::now(),
                    hits: AtomicU32::new(0),
                })
            })
            .await;
        if window.hits.fetch_add(1, Ordering::Relaxed) < limit {
            return Ok(());
        }
        let left = WINDOW.saturating_sub(window.opened.elapsed()).as_secs_f64().ceil();
        Err((left as u32).clamp(1, WINDOW.as_secs() as u32))
    }
}

/// Which budget a call draws from.
#[derive(Clone, Copy)]
enum Budget {
    Preview,
    Search,
}

/// Applies the per-minute limit that fits the caller. Users: 30 previews, search unlimited.
/// Anonymous: `ANON_PREVIEW_PER_MIN` previews and a separate, looser search budget per IP
/// bucket, so typing in the token picker does not eat the preview budget but anonymous search
/// cannot drain the CoinGecko quota either.
async fn rate_limit(state: &AppState, caller: &Caller, budget: Budget) -> Result<(), AppError> {
    let (key, limit, message) = match (caller, budget) {
        (Caller::User(user), Budget::Preview) => (
            format!("preview:{user}"),
            PREVIEWS_PER_MINUTE,
            format!("Previews are limited to {PREVIEWS_PER_MINUTE} per minute"),
        ),
        (Caller::User(_), Budget::Search) => return Ok(()),
        (Caller::Anon(ip), Budget::Preview) => {
            let limit = state.config.anon_preview_per_min;
            (
                format!("preview-ip:{}", client_ip::bucket(*ip)),
                limit,
                format!("Previews are limited to {limit} per minute without an account. Sign in for more"),
            )
        }
        (Caller::Anon(ip), Budget::Search) => (
            format!("search-ip:{}", client_ip::bucket(*ip)),
            ANON_SEARCHES_PER_MINUTE,
            format!("Searches are limited to {ANON_SEARCHES_PER_MINUTE} per minute without an account"),
        ),
    };
    state
        .limiter
        .allow(&key, limit)
        .await
        .map_err(|retry_after| AppError::RateLimited { message, retry_after })
}

/// Names and dates for `prompt`: cached LLM output, a fresh LLM call, or the keyword fallback.
async fn extract(state: &AppState, prompt: &str, now: DateTime<Utc>, warnings: &mut Vec<String>) -> LlmSpec {
    let Some(llm) = &state.llm else {
        return keywords::keyword_spec(prompt, now);
    };
    let key = llm::cache_key(prompt, now.date_naive());
    if let Some(pool) = &state.db {
        let hit = db::llm_cache_get(pool, &key).await.ok().flatten();
        if let Some(spec) = hit.and_then(|v| serde_json::from_value(v).ok()) {
            return spec;
        }
    }
    match llm.extract(prompt, now.date_naive()).await {
        Ok(spec) => {
            if let (Some(pool), Ok(v)) = (&state.db, serde_json::to_value(&spec))
                && let Err(e) = db::llm_cache_put(pool, &key, &v).await
            {
                tracing::warn!(error = %e, "llm cache write failed");
            }
            spec
        }
        Err(_) => {
            warnings.push("The language model is unavailable, parsed the prompt by keywords".into());
            keywords::keyword_spec(prompt, now)
        }
    }
}

/// Sentence -> validated spec plus warnings. Defaults: heat, last 3 months, dark.
pub async fn spec_from_prompt(
    state: &AppState,
    prompt: &str,
    now: DateTime<Utc>,
) -> Result<(ChartSpec, Vec<String>), AppError> {
    let prompt = prompt.trim();
    if prompt.is_empty() || prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err(AppError::InvalidSpec("the prompt must be 1 to 500 characters".into()));
    }
    let mut warnings = Vec::new();
    let parsed = extract(state, prompt, now, &mut warnings).await;
    let is_guess = |name: &str| parsed.guesses.iter().any(|g| g.eq_ignore_ascii_case(name));
    let named = parsed.tokens.len() - parsed.guesses.len().min(parsed.tokens.len());
    if parsed.tokens.is_empty() || named > MAX_SERIES {
        return Err(AppError::InvalidSpec(
            "name 1 to 3 tokens, e.g. $BONK or a mint address".into(),
        ));
    }
    // Explicit names must resolve (the first one in prompt order that fails is the error);
    // a guessed word that is not an exact ticker is silently not a token.
    let resolved = join_all(parsed.tokens.iter().map(|t| async move {
        if is_guess(t) {
            resolve::resolve_guess(&state.cg, t).await
        } else {
            resolve::resolve(&state.cg, t).await.map(Some)
        }
    }))
    .await
    .into_iter()
    .collect::<Result<Vec<_>, _>>()?;
    let resolved: Vec<_> = resolved.into_iter().flatten().collect();
    if resolved.is_empty() || resolved.len() > MAX_SERIES {
        return Err(AppError::InvalidSpec(
            "name 1 to 3 tokens, e.g. $BONK or a mint address".into(),
        ));
    }
    warnings.extend(resolved.iter().filter_map(|r| r.warning.clone()));
    let series: Vec<_> = resolved.into_iter().map(|r| r.series).collect();

    let title = parsed
        .title
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| series.iter().map(|s| s.label()).collect::<Vec<_>>().join(" vs "));
    let spec = ChartSpec {
        v: 1,
        variant: parsed.variant.unwrap_or_default(),
        title,
        series,
        range: Range {
            from: parsed.from.unwrap_or(now - ChronoDuration::days(DEFAULT_RANGE_DAYS)),
            to: parsed.to,
        },
        anchor: parsed.anchor.map(|a| AnchorSpec { at: a.at, kind: a.kind }),
        annotations: parsed
            .annotations
            .into_iter()
            .map(|a| Annotation {
                at: a.at,
                label: a.label,
                short: a.short,
            })
            .collect(),
        wallet: None,
        theme: Theme {
            mode: parsed.theme.unwrap_or_default(),
            ..Theme::default()
        },
        prompt: Some(prompt.to_owned()),
    };
    Ok((spec, warnings))
}

/// `POST /v1/charts/preview`
pub async fn preview(
    State(state): State<AppState>,
    Extension(caller): Extension<Caller>,
    Json(req): Json<PreviewRequest>,
) -> Result<Json<PreviewResponse>, AppError> {
    rate_limit(&state, &caller, Budget::Preview).await?;
    let now = Utc::now();
    let (spec, warnings) = match (req.prompt, req.spec) {
        (Some(prompt), None) => spec_from_prompt(&state, &prompt, now).await?,
        (None, Some(spec)) => (spec, Vec::new()),
        _ => {
            return Err(AppError::InvalidSpec("send either \"prompt\" or \"spec\"".into()));
        }
    };
    let data = builder::build(&state.cg, &spec, now, None).await?;
    Ok(Json(PreviewResponse { spec, data, warnings }))
}

#[derive(Deserialize)]
pub struct SearchParams {
    q: String,
}

/// `GET /v1/tokens/search?q=`
pub async fn token_search(
    State(state): State<AppState>,
    Extension(caller): Extension<Caller>,
    Query(params): Query<SearchParams>,
) -> Result<Json<TokenSearchResponse>, AppError> {
    rate_limit(&state, &caller, Budget::Search).await?;
    Ok(Json(TokenSearchResponse {
        results: resolve::search(&state.cg, &params.q).await?,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{testutil::test_state, types::TokenKind};

    #[tokio::test]
    async fn limiter_counts_per_key_and_limit() {
        let l = Limiter::new();
        for _ in 0..3 {
            assert_eq!(l.allow("a", 3).await, Ok(()));
        }
        let wait = l.allow("a", 3).await.expect_err("fourth hit is refused");
        assert!((1..=60).contains(&wait), "{wait}");
        assert_eq!(l.allow("b", 3).await, Ok(()), "other key is separate");
        assert!(l.allow("zero", 0).await.is_err(), "a limit of 0 blocks everyone");
    }

    #[tokio::test]
    async fn keyword_prompt_becomes_a_spec_with_defaults() {
        let state = test_state(false).await;
        let now: DateTime<Utc> = "2026-12-04T10:00:00Z".parse().expect("now");
        let (spec, warnings) = spec_from_prompt(&state, "$BONK vs $ETH since Oct 3, dark", now)
            .await
            .expect("spec");
        assert_eq!(spec.series.len(), 2);
        assert_eq!(
            spec.range.from,
            "2026-10-03T00:00:00Z".parse::<DateTime<Utc>>().expect("d")
        );
        assert_eq!(spec.variant, Default::default());
        assert_eq!(warnings, ["ETH has no Solana pool, using CEX price"]);
        assert_eq!(spec.title, "BONK vs ETH");

        let (d, _) = spec_from_prompt(&state, "$BONK", now).await.expect("defaults");
        assert_eq!(d.range.from, now - ChronoDuration::days(90));

        for bad in ["", "hello there", "$A $B $C $D"] {
            assert!(matches!(
                spec_from_prompt(&state, bad, now).await,
                Err(AppError::InvalidSpec(_))
            ));
        }
        let kind = resolve::search(&state.cg, "bonk").await.expect("s")[0].kind;
        assert_eq!(kind, TokenKind::Onchain);
    }

    #[tokio::test]
    async fn keyword_fallback_hero_sentences() {
        let state = test_state(false).await;
        let now: DateTime<Utc> = "2026-12-06T10:00:00Z".parse().expect("now");
        let day = |d: &str| format!("{d}T00:00:00Z").parse::<DateTime<Utc>>().expect("date");
        let cases = [
            (
                "BONK vs WIF since October, mark the Coinbase listing",
                vec!["BONK", "WIF"],
                "2026-10-01",
            ),
            ("SOL vs ETH over the last 6 months", vec!["SOL", "ETH"], "2026-06-06"),
            (
                "Gold (PAXG) vs BTC over the last 2 years",
                vec!["PAXG", "BTC"],
                "2024-12-07",
            ),
            // a bare ticker needs no `$`; a shouted word that is no ticker is dropped, not an error
            ("SOL over the last 3 months", vec!["SOL"], "2026-09-06"),
            ("WHY is SOL up since March", vec!["SOL"], "2026-03-01"),
        ];
        for (prompt, labels, from) in cases {
            let (spec, _) = spec_from_prompt(&state, prompt, now).await.expect(prompt);
            let got: Vec<&str> = spec.series.iter().map(|s| s.label()).collect();
            assert_eq!(got, labels, "{prompt}");
            assert_eq!(spec.range.from, day(from), "{prompt}");
            assert!(spec.annotations.is_empty());
        }
        // an explicit `$` name that does not exist is still an error; so is nothing at all
        let err = spec_from_prompt(&state, "$ZZZNOPE since March", now).await;
        assert!(matches!(err, Err(AppError::TokenNotFound { .. })));
        let err = spec_from_prompt(&state, "WHY IS IT UP", now).await;
        assert!(matches!(err, Err(AppError::InvalidSpec(_))));
    }

    #[tokio::test]
    async fn llm_output_is_used_and_failure_falls_back() {
        let now: DateTime<Utc> = "2026-12-04T10:00:00Z".parse().expect("now");
        let state = test_state(true).await;
        let (spec, warnings) = spec_from_prompt(&state, "bonk since I called it", now)
            .await
            .expect("llm spec");
        assert!(warnings.is_empty());
        assert_eq!(spec.title, "Bonk since the call");
        assert_eq!(spec.anchor.as_ref().map(|a| a.at.timestamp()), Some(1_791_039_600));
        assert_eq!(spec.annotations.len(), 1);

        // The mock answers 500 for this prompt: keywords take over and the user is told.
        let (spec, warnings) = spec_from_prompt(&state, "$BONK llm-down", now).await.expect("fallback");
        assert_eq!(spec.series.len(), 1);
        assert_eq!(warnings.len(), 1);
    }
}
