//! Session gate: Supabase JWT verification against the project's JWKS (API.md, access model).

pub mod client_ip;

use std::{
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::Duration,
};

use axum::{
    extract::{ConnectInfo, Request, State},
    http::{HeaderMap, header::AUTHORIZATION},
    middleware::Next,
    response::Response,
};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header, jwk::JwkSet};
use moka::future::Cache;
use serde::Deserialize;

use crate::{api::routes::AppState, error::AppError};

/// Authenticated caller, inserted into request extensions by [`session_gate`] and
/// [`optional_session_gate`].
#[derive(Debug, Clone)]
pub struct User(pub String);

/// Who is behind a request on a route that also serves visitors without an account.
#[derive(Debug, Clone)]
pub enum Caller {
    User(String),
    /// No `Authorization` header; the IP is only used for rate limiting, never logged.
    Anon(IpAddr),
}

/// True for the canonical 36-char hex uuid form (what Supabase puts in `sub`).
pub fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
}

/// Fetches and caches the project's signing keys.
#[derive(Clone)]
pub struct Jwks {
    http: reqwest::Client,
    jwks_url: Option<String>,
    issuer: Option<String>,
    cache: Cache<(), Arc<JwkSet>>,
}

impl Jwks {
    pub fn new(supabase_url: Option<&str>) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder().timeout(Duration::from_secs(10)).build()?,
            jwks_url: supabase_url.map(|u| format!("{u}/auth/v1/.well-known/jwks.json")),
            issuer: supabase_url.map(|u| format!("{u}/auth/v1")),
            cache: Cache::builder().time_to_live(Duration::from_secs(3_600)).build(),
        })
    }

    async fn key_set(&self) -> Result<Arc<JwkSet>, AppError> {
        let url = self
            .jwks_url
            .as_deref()
            .ok_or_else(|| AppError::UpstreamUnavailable("session auth is not configured".into()))?;
        self.cache
            .try_get_with((), async {
                let fetched = async {
                    self.http
                        .get(url)
                        .send()
                        .await?
                        .error_for_status()?
                        .json::<JwkSet>()
                        .await
                };
                fetched.await.map(Arc::new).map_err(|e| {
                    tracing::error!(error = %e, "supabase jwks fetch failed");
                    AppError::UpstreamUnavailable("auth keys are unavailable".into())
                })
            })
            .await
            .map_err(|e| (*e).clone())
    }

    /// Verifies `token` and returns the user id (`sub`).
    pub async fn verify(&self, token: &str) -> Result<String, AppError> {
        verify(token, &*self.key_set().await?, self.issuer.as_deref())
    }
}

#[derive(Deserialize)]
struct Claims {
    sub: String,
}

/// Checks signature, `exp`, `aud = authenticated` and (if known) the issuer. Only ES256 and
/// RS256 are accepted, so a forged `alg: none` or HS256 token can never pass.
pub fn verify(token: &str, keys: &JwkSet, issuer: Option<&str>) -> Result<String, AppError> {
    let header = decode_header(token).map_err(|_| AppError::Unauthorized)?;
    if !matches!(header.alg, Algorithm::ES256 | Algorithm::RS256) {
        return Err(AppError::Unauthorized);
    }
    let jwk = header
        .kid
        .as_deref()
        .and_then(|kid| keys.find(kid))
        .ok_or(AppError::Unauthorized)?;
    let key = DecodingKey::from_jwk(jwk).map_err(|_| AppError::Unauthorized)?;
    let mut validation = Validation::new(header.alg);
    validation.set_audience(&["authenticated"]);
    // jsonwebtoken only checks claims that are present, so list the ones that must be.
    validation.set_required_spec_claims(&["exp", "aud", "sub"]);
    if let Some(iss) = issuer {
        validation.set_issuer(&[iss]);
        validation.required_spec_claims.insert("iss".into());
    }
    let claims = decode::<Claims>(token, &key, &validation).map_err(|_| AppError::Unauthorized)?;
    is_uuid(&claims.claims.sub)
        .then_some(claims.claims.sub)
        .ok_or(AppError::Unauthorized)
}

/// Resolves the credential on a session route: `Some(user id)` for a valid bearer token,
/// `None` when there is no `Authorization` header at all. Anything else (wrong scheme, bad
/// token) is 401, so a broken login never silently downgrades to anonymous. An
/// `X-Internal-Key` is the wrong gate (403).
async fn authenticate(
    state: &AppState,
    addr: SocketAddr,
    headers: &HeaderMap,
    route: &str,
) -> Result<Option<String>, AppError> {
    if headers.contains_key("x-internal-key") {
        tracing::warn!(%addr, route, "internal key on a session route");
        return Err(AppError::Forbidden);
    }
    let Some(value) = headers.get(AUTHORIZATION) else {
        return Ok(None);
    };
    let Some(token) = value.to_str().ok().and_then(|v| v.strip_prefix("Bearer ")) else {
        tracing::warn!(%addr, route, "session route with a malformed authorization header");
        return Err(AppError::Unauthorized);
    };
    #[cfg(debug_assertions)]
    let dev_user = state.config.auth_dev_user_id.clone().filter(|_| token == "dev");
    #[cfg(not(debug_assertions))]
    let dev_user: Option<String> = None;
    let user = match dev_user {
        Some(id) => id,
        None => state.auth.verify(token).await.inspect_err(|e| {
            if matches!(e, AppError::Unauthorized) {
                tracing::warn!(%addr, route, "session route with invalid token");
            }
        })?,
    };
    Ok(Some(user))
}

/// Session gate: `Authorization: Bearer <Supabase access token>` is required.
pub async fn session_gate(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    mut req: Request,
    next: Next,
) -> Result<Response, AppError> {
    let route = req.uri().path().to_owned();
    let Some(user) = authenticate(&state, addr, req.headers(), &route).await? else {
        tracing::warn!(%addr, route, "session route without bearer token");
        return Err(AppError::Unauthorized);
    };
    tracing::Span::current().record("caller", format!("user:{user}"));
    req.extensions_mut().insert(User(user));
    Ok(next.run(req).await)
}

/// Optional session gate for routes that are free without an account: a valid token is a
/// [`Caller::User`] (and also inserts [`User`]), a missing header is [`Caller::Anon`] with the
/// client IP from `CLIENT_IP_HEADER`, and an invalid token is still 401.
pub async fn optional_session_gate(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    mut req: Request,
    next: Next,
) -> Result<Response, AppError> {
    let route = req.uri().path().to_owned();
    let caller = match authenticate(&state, addr, req.headers(), &route).await? {
        Some(user) => {
            tracing::Span::current().record("caller", format!("user:{user}"));
            req.extensions_mut().insert(User(user.clone()));
            Caller::User(user)
        }
        None => {
            let ip = client_ip::client_ip(req.headers(), addr, state.config.client_ip_header.as_ref());
            tracing::Span::current().record("caller", format!("anon:{}", client_ip::anon_tag(&state.anon_salt, ip)));
            Caller::Anon(ip)
        }
    };
    req.extensions_mut().insert(caller);
    Ok(next.run(req).await)
}

#[cfg(test)]
mod tests {
    use super::*;
    use jsonwebtoken::{EncodingKey, Header, jwk::JwkSet};
    use serde_json::json;

    const PRIVATE_PEM: &str = "-----BEGIN PRIVATE KEY-----\n\
        MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg+x2BFHCy6j5JQlf0\n\
        MuY0/wvXT4N6LhaxvaliVlv0pqGhRANCAAQNvKSIrZSo6vNPXURVWovNCe99GiYO\n\
        a3l17qzSB32mNF8mj3rCRWnE0OfHBvYUszoNIBXySrkTJXX/w0JOPNCh\n\
        -----END PRIVATE KEY-----\n";
    const USER: &str = "6f1c0a52-1b7e-4a53-9d0e-0a1b2c3d4e5f";

    fn keys() -> JwkSet {
        serde_json::from_value(json!({"keys": [{
            "kty": "EC", "crv": "P-256", "alg": "ES256", "use": "sig", "kid": "k1",
            "x": "DbykiK2UqOrzT11EVVqLzQnvfRomDmt5de6s0gd9pjQ",
            "y": "XyaPesJFacTQ58cG9hSzOg0gFfJKuRMldf_DQk480KE"
        }]}))
        .expect("jwks fixture")
    }

    fn token(kid: &str, claims: serde_json::Value) -> String {
        let mut header = Header::new(Algorithm::ES256);
        header.kid = Some(kid.into());
        let key = EncodingKey::from_ec_pem(PRIVATE_PEM.as_bytes()).expect("test key");
        jsonwebtoken::encode(&header, &claims, &key).expect("sign")
    }

    fn exp(offset: i64) -> i64 {
        chrono::Utc::now().timestamp() + offset
    }

    #[test]
    fn accepts_valid_token() {
        let t = token(
            "k1",
            json!({"sub": USER, "aud": "authenticated", "exp": exp(600), "iss": "https://p.supabase.co/auth/v1"}),
        );
        assert_eq!(
            verify(&t, &keys(), Some("https://p.supabase.co/auth/v1")).unwrap(),
            USER
        );
        assert_eq!(verify(&t, &keys(), None).unwrap(), USER);
    }

    #[test]
    fn rejects_bad_tokens() {
        let ok = json!({"sub": USER, "aud": "authenticated", "exp": exp(600)});
        let cases = [
            token("k1", json!({"sub": USER, "aud": "authenticated", "exp": exp(-600)})),
            token("k1", json!({"sub": USER, "aud": "anon", "exp": exp(600)})),
            token("k1", json!({"sub": USER, "exp": exp(600)})),
            token(
                "k1",
                json!({"sub": "not-a-uuid", "aud": "authenticated", "exp": exp(600)}),
            ),
            token("other-kid", ok.clone()),
            "garbage".into(),
        ];
        for t in cases {
            assert!(matches!(verify(&t, &keys(), None), Err(AppError::Unauthorized)));
        }
        let wrong_issuer = token("k1", ok);
        assert!(verify(&wrong_issuer, &keys(), Some("https://x/auth/v1")).is_err());
    }

    #[test]
    fn rejects_tampered_signature() {
        let t = token("k1", json!({"sub": USER, "aud": "authenticated", "exp": exp(600)}));
        let mut parts: Vec<&str> = t.split('.').collect();
        let forged = token(
            "k1",
            json!({"sub": "00000000-0000-0000-0000-000000000000", "aud": "authenticated", "exp": exp(600)}),
        );
        parts[1] = forged.split('.').nth(1).expect("payload");
        assert!(verify(&parts.join("."), &keys(), None).is_err());
    }

    #[test]
    fn uuid_shape() {
        assert!(is_uuid(USER));
        assert!(!is_uuid("6f1c0a52-1b7e-4a53-9d0e-0a1b2c3d4e5"));
        assert!(!is_uuid("6f1c0a52x1b7e-4a53-9d0e-0a1b2c3d4e5f"));
    }
}
