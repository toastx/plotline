mod api;
mod auth;
mod charts;
mod config;
mod db;
mod error;
#[cfg(test)]
mod testutil;
mod types;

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

use crate::{
    api::{coingecko::CoinGecko, prices, routes},
    config::Config,
};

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
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    if std::env::args().nth(1).as_deref() == Some("migrate") {
        let url = config.database_url.as_deref().context("DATABASE_URL is not set")?;
        return db::apply_migrations(&db::connect(url)?, std::path::Path::new("supabase/migrations")).await;
    }

    let port = config.port;
    let cg = CoinGecko::new(config.coingecko_api_key.clone())?;
    #[cfg(debug_assertions)]
    if let Some(id) = &config.auth_dev_user_id {
        tracing::warn!(user = %id, "AUTH_DEV_USER_ID is set: `Authorization: Bearer dev` bypasses session auth");
    }

    let pool = config.database_url.as_deref().map(db::connect).transpose()?;
    let pool_handle = pool.clone();
    if pool.is_none() {
        tracing::warn!("DATABASE_URL is not set: routes that need the database return 503");
    }
    let state = routes::AppState::new(config, cg, pool)?;
    // Without a database there is nothing to cache into, so only requests fetch.
    let scheduler = match state.db {
        Some(_) => Some(prices::start(state.clone()).await?),
        None => None,
    };
    let app = routes::router(state)?
        .layer(middleware::from_fn(error::error_envelope))
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(|req: &Request| {
                    let req_id = req
                        .headers()
                        .get("x-request-id")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or_default();
                    info_span!("req", req_id, method = %req.method(), route = req.uri().path(), caller = "anon")
                })
                .on_request(())
                .on_response(|res: &Response, latency: Duration, _: &Span| {
                    info!(
                        status = res.status().as_u16(),
                        ms = latency.as_millis() as u64,
                        "request"
                    );
                })
                .on_failure(|_: tower_http::classify::ServerErrorsFailureClass, _: Duration, _: &Span| {}),
        )
        .layer(PropagateRequestIdLayer::x_request_id())
        .layer(SetRequestIdLayer::x_request_id(MakeReqId::default()));

    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], port))).await?;
    info!(port, "listening");
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    if let Some(mut scheduler) = scheduler {
        scheduler.shutdown().await?;
    }
    if let Some(pool) = pool_handle {
        pool.close().await;
    }
    Ok(())
}

/// Resolves on Ctrl-C, SIGTERM (unix) or after `SHUTDOWN_AFTER_SECS` (unset = never). The server
/// then stops accepting connections and lets in-flight requests finish.
async fn shutdown_signal() {
    let ttl = std::env::var("SHUTDOWN_AFTER_SECS")
        .ok()
        .and_then(|s| s.parse::<u64>().ok());
    let ttl = async {
        match ttl {
            Some(secs) => tokio::time::sleep(Duration::from_secs(secs)).await,
            None => std::future::pending().await,
        }
    };
    #[cfg(unix)]
    let term = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut sig) => sig.recv().await,
            Err(_) => std::future::pending().await,
        };
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        _ = tokio::signal::ctrl_c() => info!(reason = "signal", "shutting down"),
        _ = term => info!(reason = "signal", "shutting down"),
        _ = ttl => info!(reason = "ttl", "TTL reached, shutting down"),
    }
}
