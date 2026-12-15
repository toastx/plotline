//! `POST /v1/charts/news`: headlines for the annotations drawer.
//!
//! CoinGecko's `/news` filters by coin but not by date, so each coin's pages are read newest
//! first until one reaches back past `from`. An onchain series maps to its coin through the
//! token info; an unlisted token has none and adds nothing. A 404 means "no news"; any other
//! upstream failure fails the request.

use std::{collections::HashSet, time::Duration};

use axum::{Extension, Json, extract::State};
use chrono::{DateTime, Utc};
use futures::future::try_join_all;
use serde::Deserialize;

use crate::{
    api::{
        coingecko::CoinGecko,
        preview::{Budget, rate_limit},
        routes::AppState,
        stats::{self, Attrs, Data, TOKENS, fetch},
    },
    auth::Caller,
    charts::validate::validate_series,
    error::{ApiJson, AppError},
    types::{NewsItem, NewsRequest, NewsResponse, SeriesSpec},
};

const TTL: Duration = Duration::from_secs(600);
const PER_PAGE: usize = 20;
/// ponytail: 100 articles per coin, so a busy coin's older ranges come back empty. Raise to
/// CoinGecko's cap of 20 pages if that matters.
const MAX_PAGES: usize = 5;
const MAX_ITEMS: usize = 20;

#[derive(Deserialize)]
struct Article {
    title: String,
    url: String,
    source_name: String,
    posted_at: DateTime<Utc>,
}

#[derive(Deserialize)]
struct Info {
    coingecko_coin_id: Option<String>,
}

/// The series' CoinGecko coin id, if it has one.
async fn coin_id(cg: &CoinGecko, series: &SeriesSpec) -> Result<Option<String>, AppError> {
    match series {
        SeriesSpec::Coin { id, .. } => Ok(Some(id.clone())),
        SeriesSpec::Onchain { address, .. } => {
            // Same path as the stats tiles, so the response is shared with them.
            let info = fetch::<Data<Attrs<Info>>>(cg, &format!("{TOKENS}/{address}/info"), &[], stats::TTL).await?;
            Ok(info.and_then(|i| i.data.attributes.coingecko_coin_id))
        }
    }
}

/// The coin's news, newest first, back until a page reaches past `from`.
async fn coin_news(cg: &CoinGecko, coin: &str, from: DateTime<Utc>) -> Result<Vec<Article>, AppError> {
    let mut out = Vec::new();
    for page in 1..=MAX_PAGES {
        let query = [
            ("coin_id", coin.to_owned()),
            ("type", "news".to_owned()),
            ("per_page", PER_PAGE.to_string()),
            ("page", page.to_string()),
        ];
        let Some(articles) = fetch::<Vec<Article>>(cg, "/news", &query, TTL).await? else {
            break;
        };
        let last_page = articles.len() < PER_PAGE || articles.last().is_some_and(|a| a.posted_at < from);
        out.extend(articles);
        if last_page {
            break;
        }
    }
    Ok(out)
}

/// `POST /v1/charts/news`
pub async fn news(
    State(state): State<AppState>,
    Extension(caller): Extension<Caller>,
    ApiJson(req): ApiJson<NewsRequest>,
) -> Result<Json<NewsResponse>, AppError> {
    rate_limit(&state, &caller, Budget::Preview).await?;
    validate_series(&req.series)?;
    let to = req.to.unwrap_or_else(Utc::now);
    if req.from >= to {
        return Err(AppError::InvalidSpec("from must be before to".into()));
    }
    let mut coins: Vec<String> = try_join_all(req.series.iter().map(|s| coin_id(&state.cg, s)))
        .await?
        .into_iter()
        .flatten()
        .collect();
    coins.sort();
    coins.dedup();
    let mut articles: Vec<Article> = try_join_all(coins.iter().map(|c| coin_news(&state.cg, c, req.from)))
        .await?
        .into_iter()
        .flatten()
        .filter(|a| (req.from..=to).contains(&a.posted_at))
        .collect();
    articles.sort_by_key(|a| std::cmp::Reverse(a.posted_at));
    let mut seen = HashSet::new();
    let items = articles
        .into_iter()
        .filter(|a| seen.insert(a.url.clone()))
        .take(MAX_ITEMS)
        .map(|a| NewsItem {
            t: a.posted_at.timestamp_millis(),
            title: a.title,
            source: a.source_name,
            url: a.url,
            desc: String::new(),
        })
        .collect();
    Ok(Json(NewsResponse { items }))
}

#[cfg(test)]
mod tests {
    use std::{
        collections::HashMap,
        sync::{Arc, Mutex},
    };

    use axum::{
        Router,
        extract::{Path, Query, Request},
        http::StatusCode,
        middleware::{self, Next},
        routing::get,
    };
    use chrono::{Duration as Span, SubsecRound};
    use serde_json::{Value, json};

    use super::*;
    use crate::testutil::{BONK, serve, spawn_app, state_tweaked};

    /// Mint CoinGecko has no coin for.
    const UNLISTED: &str = "Fosy2TNLZ8ksFD9d7um4KZPtTb3jXfMspWYUuHVgpump";

    fn article(title: &str, url: &str, at: DateTime<Utc>) -> Value {
        json!({"title": title, "url": url, "posted_at": at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
            "source_name": "Wire", "type": "news", "author": null, "image": null, "related_coin_ids": []})
    }

    /// Newest first, like CoinGecko. `bonk` has 30 hourly articles and shares one with `solana`.
    fn coin_news(coin: &str, now: DateTime<Utc>) -> Option<Vec<Value>> {
        let shared = article("Shared", "https://n/shared", now - Span::minutes(90));
        let mut all = match coin {
            "bonk" => (0..30)
                .map(|h| {
                    article(
                        &format!("bonk {h}"),
                        &format!("https://n/bonk-{h}"),
                        now - Span::hours(h),
                    )
                })
                .chain([shared])
                .collect::<Vec<_>>(),
            "solana" => vec![article("sol", "https://n/sol", now - Span::minutes(10)), shared],
            _ => return None,
        };
        all.sort_by(|a, b| b["posted_at"].as_str().cmp(&a["posted_at"].as_str()));
        Some(all)
    }

    /// Mock CoinGecko; every request is recorded as `path?query`.
    async fn mock_cg(now: DateTime<Utc>) -> (CoinGecko, Arc<Mutex<Vec<String>>>) {
        let log = Arc::new(Mutex::new(Vec::new()));
        let seen = log.clone();
        let app = Router::new()
            .route(
                "/news",
                get(move |Query(q): Query<HashMap<String, String>>| async move {
                    assert_eq!(q["type"], "news");
                    assert_eq!(q["per_page"], "20");
                    let (page, coin) = (q["page"].parse::<usize>().expect("page"), q["coin_id"].as_str());
                    if coin == "broken" {
                        return Err(StatusCode::INTERNAL_SERVER_ERROR);
                    }
                    let all = coin_news(coin, now).ok_or(StatusCode::NOT_FOUND)?;
                    Ok(axum::Json(
                        all.into_iter().skip((page - 1) * 20).take(20).collect::<Vec<_>>(),
                    ))
                }),
            )
            .route(
                "/onchain/networks/solana/tokens/{mint}/info",
                get(|Path(mint): Path<String>| async move {
                    let coin = if mint == BONK { json!("bonk") } else { json!(null) };
                    axum::Json(json!({"data": {"attributes": {"coingecko_coin_id": coin}}}))
                }),
            )
            .layer(middleware::from_fn(move |req: Request, next: Next| {
                let seen = seen.clone();
                async move {
                    let query = req.uri().query().unwrap_or_default();
                    seen.lock().expect("log").push(format!("{}?{query}", req.uri().path()));
                    next.run(req).await
                }
            }));
        let cg = CoinGecko::new("test-key".into())
            .expect("client")
            .with_base_url(&serve(app).await);
        (cg, log)
    }

    async fn app(now: DateTime<Utc>) -> (String, Arc<Mutex<Vec<String>>>) {
        let mut state = state_tweaked(|_, _| {}).await;
        let (cg, log) = mock_cg(now).await;
        state.cg = cg;
        (spawn_app(state).await, log)
    }

    /// Whole seconds, since that is all CoinGecko sends.
    fn now() -> DateTime<Utc> {
        Utc::now().trunc_subsecs(0)
    }

    fn body(series: Value, from: DateTime<Utc>, to: Option<DateTime<Utc>>) -> Value {
        json!({"series": series, "from": from.to_rfc3339(), "to": to.map(|t| t.to_rfc3339())})
    }

    fn onchain(mint: &str) -> Value {
        json!({"kind": "onchain", "network": "solana", "address": mint, "label": "X"})
    }

    fn coin(id: &str) -> Value {
        json!({"kind": "coin", "id": id, "label": "X"})
    }

    async fn post(base: &str, body: &Value) -> reqwest::Response {
        reqwest::Client::new()
            .post(format!("{base}/v1/charts/news"))
            .json(body)
            .send()
            .await
            .expect("request")
    }

    async fn items(base: &str, body: &Value) -> Vec<Value> {
        let res = post(base, body).await;
        assert_eq!(res.status(), 200);
        let json: Value = res.json().await.expect("json");
        json["items"].as_array().expect("items").clone()
    }

    fn news_calls(log: &Mutex<Vec<String>>) -> usize {
        log.lock()
            .expect("log")
            .iter()
            .filter(|p| p.starts_with("/news"))
            .count()
    }

    #[tokio::test]
    async fn onchain_series_use_their_coin_and_unlisted_ones_add_nothing() {
        let now = now();
        let (base, _) = app(now).await;

        let out = items(
            &base,
            &body(json!([onchain(BONK), onchain(UNLISTED)]), now - Span::hours(3), None),
        )
        .await;

        let urls: Vec<_> = out.iter().map(|i| i["url"].as_str().expect("url")).collect();
        assert_eq!(
            urls,
            [
                "https://n/bonk-0",
                "https://n/bonk-1",
                "https://n/shared",
                "https://n/bonk-2",
                "https://n/bonk-3"
            ]
        );
        assert_eq!(
            out[0],
            json!({"t": now.timestamp_millis(), "title": "bonk 0", "source": "Wire",
                "url": "https://n/bonk-0", "desc": ""})
        );
    }

    #[tokio::test]
    async fn coins_merge_newest_first_and_dedupe_by_url() {
        let now = now();
        let (base, _) = app(now).await;

        let out = items(
            &base,
            &body(json!([coin("bonk"), coin("solana")]), now - Span::hours(2), None),
        )
        .await;

        let titles: Vec<_> = out.iter().map(|i| i["title"].as_str().expect("title")).collect();
        assert_eq!(titles, ["bonk 0", "sol", "bonk 1", "Shared", "bonk 2"]);
    }

    #[tokio::test]
    async fn only_the_window_is_returned_and_one_page_is_enough_when_it_reaches_past_from() {
        let now = now();
        let (base, log) = app(now).await;

        let out = items(
            &base,
            &body(json!([coin("bonk")]), now - Span::hours(5), Some(now - Span::hours(2))),
        )
        .await;

        let titles: Vec<_> = out.iter().map(|i| i["title"].as_str().expect("title")).collect();
        assert_eq!(titles, ["bonk 2", "bonk 3", "bonk 4", "bonk 5"]);
        assert_eq!(news_calls(&log), 1);
    }

    #[tokio::test]
    async fn older_ranges_page_on_and_results_stop_at_twenty() {
        let now = now();
        let (base, log) = app(now).await;

        let out = items(&base, &body(json!([coin("bonk")]), now - Span::hours(25), None)).await;

        assert_eq!(out.len(), 20);
        assert_eq!(out[0]["title"], "bonk 0");
        assert_eq!(news_calls(&log), 2);

        let old = items(
            &base,
            &body(
                json!([coin("bonk")]),
                now - Span::hours(29),
                Some(now - Span::hours(27)),
            ),
        )
        .await;
        let titles: Vec<_> = old.iter().map(|i| i["title"].as_str().expect("title")).collect();
        assert_eq!(titles, ["bonk 27", "bonk 28", "bonk 29"]);
    }

    #[tokio::test]
    async fn unknown_coins_are_empty_and_other_failures_fail() {
        let now = now();
        let (base, _) = app(now).await;
        let from = now - Span::hours(1);

        assert!(items(&base, &body(json!([coin("ghost")]), from, None)).await.is_empty());

        let res = post(&base, &body(json!([coin("broken")]), from, None)).await;
        assert_eq!(res.status(), 503);
    }

    #[tokio::test]
    async fn repeating_a_request_costs_no_upstream_calls() {
        let now = now();
        let (base, log) = app(now).await;
        let req = body(json!([onchain(BONK), coin("solana")]), now - Span::hours(3), None);
        items(&base, &req).await;
        let after_first = log.lock().expect("log").len();

        items(&base, &req).await;

        assert!(after_first > 0);
        assert_eq!(log.lock().expect("log").len(), after_first);
    }

    #[tokio::test]
    async fn bad_requests_are_400() {
        let now = now();
        let (base, log) = app(now).await;
        let from = now - Span::hours(1);

        assert_eq!(post(&base, &body(json!([]), from, None)).await.status(), 400);
        assert_eq!(
            post(&base, &body(json!([coin("bonk")]), now, Some(from)))
                .await
                .status(),
            400
        );
        assert_eq!(
            post(&base, &body(json!([onchain("../../x")]), from, None))
                .await
                .status(),
            400
        );
        assert!(log.lock().expect("log").is_empty());
    }
}
