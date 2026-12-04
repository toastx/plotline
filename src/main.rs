mod auth;
mod builder;
mod charts;
mod coingecko;
mod config;
mod db;
mod error;
mod llm;
mod plans;
mod preview;
mod resolve;
mod routes;
mod solana;
#[cfg(test)]
mod testutil;
mod types;
mod validate;
mod wallet;

use anyhow::Context;
use std::{
    net::SocketAddr,
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};

use axum::{extract::Request, http::HeaderValue, middleware, response::Response};
use tower_http::{
    request_id::{MakeRequestId, PropagateRequestIdLayer, RequestId, SetRequestIdLayer},
    trace::TraceLayer,
};
use tracing::{Span, info, info_span};

use crate::{coingecko::CoinGecko, config::Config, routes::AppState};

/// Time-prefixed hex id: sortable and unique per process.
#[derive(Clone, Default)]
struct MakeReqId(std::sync::Arc<AtomicU64>);

impl MakeRequestId for MakeReqId {
    fn make_request_id<B>(&mut self, _: &axum::http::Request<B>) -> Option<RequestId> {
        let ms = chrono::Utc::now().timestamp_millis();
        let n = self.0.fetch_add(1, Ordering::Relaxed);
        HeaderValue::from_str(&format!("{ms:011x}{n:05x}"))
            .ok()
            .map(RequestId::new)
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let config = Config::from_env()?;
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();

    if std::env::args().nth(1).as_deref() == Some("migrate") {
        let url = config
            .database_url
            .as_deref()
            .context("DATABASE_URL is not set")?;
        return db::apply_migrations(
            &db::connect(url)?,
            std::path::Path::new("supabase/migrations"),
        )
        .await;
    }

    let port = config.port;
    let cg = CoinGecko::new(config.coingecko_api_key.clone())?;
    #[cfg(debug_assertions)]
    if let Some(id) = &config.auth_dev_user_id {
        tracing::warn!(user = %id, "AUTH_DEV_USER_ID is set: `Authorization: Bearer dev` bypasses session auth");
    }
    let pool = config
        .database_url
        .as_deref()
        .map(db::connect)
        .transpose()?;
    if pool.is_none() {
        tracing::warn!("DATABASE_URL is not set: routes that need the database return 503");
    }
    let app = routes::router(AppState::new(config, cg, pool)?)?
        .layer(middleware::from_fn(error::error_envelope))
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(|req: &Request| {
                    let req_id = req.headers().get("x-request-id").and_then(|v| v.to_str().ok()).unwrap_or_default();
                    info_span!("req", req_id, method = %req.method(), route = req.uri().path(), caller = "anon")
                })
                .on_request(())
                .on_response(|res: &Response, latency: Duration, _: &Span| {
                    info!(status = res.status().as_u16(), ms = latency.as_millis() as u64, "request");
                })
                .on_failure(|_: tower_http::classify::ServerErrorsFailureClass, _: Duration, _: &Span| {}),
        )
        .layer(PropagateRequestIdLayer::x_request_id())
        .layer(SetRequestIdLayer::x_request_id(MakeReqId::default()));

    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], port))).await?;
    info!(port, "listening");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}
