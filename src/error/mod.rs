//! One error type for every route, rendered as the API.md error shape.

use axum::{
    Json,
    extract::Request,
    http::{
        HeaderValue, StatusCode,
        header::{CONTENT_LENGTH, CONTENT_TYPE, RETRY_AFTER},
    },
    middleware::Next,
    response::{IntoResponse, Response},
};

use crate::types::{ApiError, ApiErrorBody, TokenResult};

/// Every failure a handler can return.
#[derive(Debug, Clone, thiserror::Error)]
pub enum AppError {
    #[error("missing or invalid credential")]
    Unauthorized,
    /// A valid credential for a user that has no row in `auth.users` (deleted, or a wrong
    /// `AUTH_DEV_USER_ID`).
    #[error("{}", if cfg!(debug_assertions) { "AUTH_DEV_USER_ID not found in auth.users" } else { "user not found" })]
    UnknownUser,
    #[error("this credential is not valid for this route")]
    Forbidden,
    #[error("not found")]
    NotFound,
    #[error("{0}")]
    InvalidSpec(String),
    /// `query` is the name that failed to resolve (unset for upstream 404s); `candidates` are
    /// near matches from the search, empty when there are none.
    #[error("{message}")]
    TokenNotFound {
        message: String,
        query: Option<String>,
        candidates: Vec<TokenResult>,
    },
    /// A per-minute limit (previews, searches); retry in `retry_after` seconds.
    #[error("{message}")]
    RateLimited { message: String, retry_after: u32 },
    /// The daily chart quota of the plan; it resets at the next UTC midnight.
    #[error("{message}")]
    QuotaExceeded { message: String, retry_after: u32 },
    #[error("{0}")]
    UpstreamUnavailable(String),
}

impl AppError {
    /// A `token_not_found` without a failing name or candidates.
    pub fn token_not_found(message: impl Into<String>) -> Self {
        Self::TokenNotFound {
            message: message.into(),
            query: None,
            candidates: Vec::new(),
        }
    }

    /// Names the failing input on a `token_not_found` that does not carry one yet.
    pub fn with_query(self, name: &str) -> Self {
        match self {
            Self::TokenNotFound {
                message,
                query: None,
                candidates,
            } => Self::TokenNotFound {
                message,
                query: Some(name.to_owned()),
                candidates,
            },
            other => other,
        }
    }

    fn status(&self) -> StatusCode {
        match self {
            Self::Unauthorized | Self::UnknownUser => StatusCode::UNAUTHORIZED,
            Self::Forbidden => StatusCode::FORBIDDEN,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::InvalidSpec(_) => StatusCode::BAD_REQUEST,
            Self::TokenNotFound { .. } => StatusCode::UNPROCESSABLE_ENTITY,
            Self::RateLimited { .. } | Self::QuotaExceeded { .. } => StatusCode::TOO_MANY_REQUESTS,
            Self::UpstreamUnavailable(_) => StatusCode::SERVICE_UNAVAILABLE,
        }
    }

    fn code(&self) -> &'static str {
        match self {
            Self::Unauthorized | Self::UnknownUser => "unauthorized",
            Self::Forbidden => "forbidden",
            Self::NotFound => "not_found",
            Self::InvalidSpec(_) => "invalid_spec",
            Self::TokenNotFound { .. } => "token_not_found",
            Self::RateLimited { .. } => "rate_limited",
            Self::QuotaExceeded { .. } => "quota_exceeded",
            Self::UpstreamUnavailable(_) => "upstream_unavailable",
        }
    }
}

/// Carried in the response extensions until [`error_envelope`] adds the request id.
#[derive(Clone)]
struct ErrorInfo {
    code: &'static str,
    message: String,
    query: Option<String>,
    candidates: Vec<TokenResult>,
    retry_after: Option<u32>,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let mut res = self.status().into_response();
        let (query, candidates) = match &self {
            Self::TokenNotFound { query, candidates, .. } => (query.clone(), candidates.clone()),
            _ => (None, Vec::new()),
        };
        let retry_after = match &self {
            Self::RateLimited { retry_after, .. } | Self::QuotaExceeded { retry_after, .. } => Some(*retry_after),
            _ => None,
        };
        res.extensions_mut().insert(ErrorInfo {
            retry_after,
            code: self.code(),
            message: self.to_string(),
            query,
            candidates,
        });
        res
    }
}

/// Middleware: renders [`AppError`] responses as `{ "error": { code, message, req_id } }`.
/// Must sit inside the layer that sets `X-Request-Id`.
pub async fn error_envelope(req: Request, next: Next) -> Response {
    let req_id = req.headers().get("x-request-id").cloned();
    let res = next.run(req).await;
    let Some(info) = res.extensions().get::<ErrorInfo>().cloned() else {
        return res;
    };
    let req_id = req_id
        .as_ref()
        .and_then(|v: &HeaderValue| v.to_str().ok())
        .unwrap_or_default();
    let body = ApiError {
        error: ApiErrorBody {
            code: info.code.into(),
            message: info.message,
            req_id: req_id.into(),
            query: info.query,
            candidates: info.candidates,
            retry_after: info.retry_after,
        },
    };
    // Keep the headers added further in (CORS above all), or browsers hide the error body.
    let (mut parts, _) = res.into_parts();
    parts.headers.remove(CONTENT_LENGTH);
    parts.headers.remove(CONTENT_TYPE);
    let mut out = (parts.status, Json(body)).into_response();
    out.headers_mut().extend(parts.headers);
    if let Some(secs) = info.retry_after {
        out.headers_mut().insert(RETRY_AFTER, HeaderValue::from(secs));
    }
    out
}

impl From<sqlx::Error> for AppError {
    fn from(e: sqlx::Error) -> Self {
        tracing::error!(error = %e, "database error");
        Self::UpstreamUnavailable("database error".into())
    }
}
