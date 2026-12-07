//! One error type for every route, rendered as the API.md error shape.

use axum::http::request::Parts;
use axum::{
    Json,
    extract::{
        FromRequest, FromRequestParts, Query, Request,
        rejection::{JsonRejection, QueryRejection},
    },
    http::{
        HeaderValue, StatusCode,
        header::{CONTENT_LENGTH, CONTENT_TYPE, RETRY_AFTER},
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde::de::DeserializeOwned;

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

/// Longest rejection detail sent to clients.
const MAX_DETAIL_CHARS: usize = 300;

/// Readable one-line detail for an axum rejection: serde's message without axum's wrapper
/// prefixes, capped in length.
fn clean_rejection(text: &str) -> String {
    const PREFIXES: [&str; 3] = [
        "Failed to deserialize the JSON body into the target type: ",
        "Failed to parse the request body as JSON: ",
        "Failed to deserialize query string: ",
    ];
    let text = PREFIXES
        .iter()
        .find_map(|p| text.strip_prefix(p))
        .unwrap_or(text)
        .trim();
    match text.char_indices().nth(MAX_DETAIL_CHARS) {
        Some((end, _)) => format!("{}...", &text[..end]),
        None => text.to_owned(),
    }
}

impl From<JsonRejection> for AppError {
    fn from(r: JsonRejection) -> Self {
        Self::InvalidSpec(clean_rejection(&r.body_text()))
    }
}

impl From<QueryRejection> for AppError {
    fn from(r: QueryRejection) -> Self {
        Self::InvalidSpec(clean_rejection(&r.body_text()))
    }
}

/// `Json<T>` whose rejections use the API error envelope (400 `invalid_spec`).
pub struct ApiJson<T>(pub T);

impl<T, S> FromRequest<S> for ApiJson<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(req: Request, state: &S) -> Result<Self, AppError> {
        Ok(Self(Json::<T>::from_request(req, state).await?.0))
    }
}

/// `Query<T>` whose rejections use the API error envelope (400 `invalid_spec`).
pub struct ApiQuery<T>(pub T);

impl<T, S> FromRequestParts<S> for ApiQuery<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, AppError> {
        Ok(Self(Query::<T>::from_request_parts(parts, state).await?.0))
    }
}

impl From<sqlx::Error> for AppError {
    fn from(e: sqlx::Error) -> Self {
        tracing::error!(error = %e, "database error");
        Self::UpstreamUnavailable("database error".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejection_details_are_trimmed_and_capped() {
        let wrapped =
            "Failed to deserialize the JSON body into the target type: variant: unknown variant `neon` at line 1";
        assert_eq!(clean_rejection(wrapped), "variant: unknown variant `neon` at line 1");
        assert_eq!(
            clean_rejection("Failed to deserialize query string: missing field `q`"),
            "missing field `q`"
        );
        assert_eq!(clean_rejection("plain"), "plain");
        let long = clean_rejection(&"x".repeat(1_000));
        assert_eq!(long.chars().count(), MAX_DETAIL_CHARS + 3);
        assert!(long.ends_with("..."));
        assert_eq!(clean_rejection(&"é".repeat(300)).chars().count(), 300);
    }
}
