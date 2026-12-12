//! Process configuration, loaded once from the environment.

use std::collections::HashSet;

use anyhow::{Context, Result};
use axum::http::HeaderName;
use secrecy::SecretString;

/// OpenAI-compatible chat-completions endpoint (Groq, Gemini, ...).
pub struct LlmConfig {
    pub base_url: String,
    pub api_key: SecretString,
    pub model: String,
}

/// Runtime settings. No `Debug` impl on purpose: it holds secrets.
pub struct Config {
    pub coingecko_api_key: String,
    pub internal_api_key: String,
    pub internal_api_key_next: Option<String>,
    pub database_url: Option<String>,
    /// Base URL of the Supabase project; its JWKS verifies session tokens.
    pub supabase_url: Option<String>,
    /// Browser origin allowed by CORS and used to build share URLs.
    pub public_web_url: String,
    pub llm: Option<LlmConfig>,
    /// Header that carries the real client IP behind a proxy; unset means the socket address.
    pub client_ip_header: Option<HeaderName>,
    /// Mint addresses or coin ids whose holder count `POST /v1/charts/stats` fetches. Empty: nobody.
    pub holders_allowlist: HashSet<String>,
    /// Previews per minute and IP for callers without an account.
    pub anon_preview_per_min: u32,
    /// Debug builds only: `Authorization: Bearer dev` acts as this user.
    #[cfg(debug_assertions)]
    pub auth_dev_user_id: Option<String>,
    pub port: u16,
}

fn optional(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

/// Comma-separated entries, trimmed, blanks dropped.
fn parse_list(raw: &str) -> HashSet<String> {
    raw.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect()
}

impl Config {
    /// Reads `.env` (if present) and then the process environment.
    pub fn from_env() -> Result<Self> {
        dotenvy::dotenv().ok();
        let required = |name: &str| optional(name).with_context(|| format!("{name} is not set"));
        let llm = match (optional("LLM_BASE_URL"), optional("LLM_API_KEY"), optional("LLM_MODEL")) {
            (Some(base_url), Some(key), Some(model)) => Some(LlmConfig {
                base_url: base_url.trim_end_matches('/').to_owned(),
                api_key: key.into(),
                model,
            }),
            _ => None,
        };
        #[cfg(debug_assertions)]
        let auth_dev_user_id = optional("AUTH_DEV_USER_ID")
            .map(|id| {
                crate::auth::is_uuid(&id)
                    .then_some(id)
                    .context("AUTH_DEV_USER_ID is not a uuid")
            })
            .transpose()?;
        Ok(Self {
            coingecko_api_key: required("COINGECKO_API_KEY")?,
            internal_api_key: required("INTERNAL_API_KEY")?,
            internal_api_key_next: optional("INTERNAL_API_KEY_NEXT"),
            database_url: optional("DATABASE_URL"),
            supabase_url: optional("SUPABASE_URL").map(|u| u.trim_end_matches('/').to_owned()),
            public_web_url: optional("PUBLIC_WEB_URL")
                .unwrap_or_else(|| "http://localhost:3000".into())
                .trim_end_matches('/')
                .to_owned(),
            llm,
            client_ip_header: optional("CLIENT_IP_HEADER")
                .map(|h| HeaderName::from_bytes(h.trim().to_ascii_lowercase().as_bytes()))
                .transpose()
                .context("CLIENT_IP_HEADER is not a valid header name")?,
            holders_allowlist: parse_list(&optional("HOLDERS_ALLOWLIST").unwrap_or_default()),
            anon_preview_per_min: optional("ANON_PREVIEW_PER_MIN")
                .map(|n| n.parse().context("ANON_PREVIEW_PER_MIN is not a number"))
                .transpose()?
                .unwrap_or(10),
            #[cfg(debug_assertions)]
            auth_dev_user_id,
            port: optional("PORT")
                .map(|p| p.parse().context("PORT is not a valid port"))
                .transpose()?
                .unwrap_or(8080),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlist_is_trimmed_and_ignores_blanks() {
        assert_eq!(parse_list(""), HashSet::new());
        assert_eq!(
            parse_list(" bonk, DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 ,,"),
            HashSet::from([
                "bonk".to_owned(),
                "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263".to_owned()
            ])
        );
    }
}
