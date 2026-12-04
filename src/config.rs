//! Process configuration, loaded once from the environment.

use anyhow::{Context, Result};
use secrecy::SecretString;

/// OpenAI-compatible chat-completions endpoint (Groq, Gemini, ...).
pub struct LlmConfig {
    pub base_url: String,
    pub api_key: SecretString,
    pub model: String,
}

/// Solana Pay plan checkout (ARCHITECTURE §9.1). Unset means the checkout routes return 503.
pub struct CheckoutConfig {
    /// May embed a provider key, hence a secret.
    pub rpc_url: SecretString,
    pub treasury: String,
    pub usdc_mint: String,
    /// Price of one 30-day plan in USDC base units (6 decimals).
    pub price_base: u64,
}

/// Mainnet USDC.
const MAINNET_USDC: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const DEFAULT_PLAN_PRICE: &str = "5";

/// `"5"` or `"5.25"` -> base units of a 6-decimal token. No floats, at most 6 decimals, > 0.
pub fn parse_usdc(s: &str) -> Option<u64> {
    let (whole, frac) = s.trim().split_once('.').unwrap_or((s.trim(), ""));
    let digits = |p: &str| p.bytes().all(|b| b.is_ascii_digit());
    if whole.is_empty() || frac.len() > 6 || !digits(whole) || !digits(frac) {
        return None;
    }
    let base = whole.parse::<u64>().ok()?.checked_mul(1_000_000)?;
    let frac = format!("{frac:0<6}").parse::<u64>().ok()?;
    base.checked_add(frac).filter(|v| *v > 0)
}

/// Base units back to the shortest decimal string (`5_000_000` -> `"5"`).
pub fn format_usdc(base: u64) -> String {
    let (whole, frac) = (base / 1_000_000, base % 1_000_000);
    if frac == 0 {
        return whole.to_string();
    }
    format!("{whole}.{}", format!("{frac:06}").trim_end_matches('0'))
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
    pub checkout: Option<CheckoutConfig>,
    /// Debug builds only: `Authorization: Bearer dev` acts as this user.
    #[cfg(debug_assertions)]
    pub auth_dev_user_id: Option<String>,
    pub port: u16,
}

fn optional(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

impl Config {
    /// Reads `.env` (if present) and then the process environment.
    pub fn from_env() -> Result<Self> {
        dotenvy::dotenv().ok();
        let required = |name: &str| optional(name).with_context(|| format!("{name} is not set"));
        let llm = match (
            optional("LLM_BASE_URL"),
            optional("LLM_API_KEY"),
            optional("LLM_MODEL"),
        ) {
            (Some(base_url), Some(key), Some(model)) => Some(LlmConfig {
                base_url: base_url.trim_end_matches('/').to_owned(),
                api_key: key.into(),
                model,
            }),
            _ => None,
        };
        let checkout = match (optional("SOLANA_RPC_URL"), optional("TREASURY_WALLET")) {
            (Some(rpc_url), Some(treasury)) => {
                let usdc_mint = optional("USDC_MINT").unwrap_or_else(|| MAINNET_USDC.into());
                let price =
                    optional("PLAN_PRICE_USDC").unwrap_or_else(|| DEFAULT_PLAN_PRICE.into());
                for (name, key) in [("TREASURY_WALLET", &treasury), ("USDC_MINT", &usdc_mint)] {
                    anyhow::ensure!(
                        crate::validate::is_solana_address(key),
                        "{name} is not a Solana address"
                    );
                }
                Some(CheckoutConfig {
                    rpc_url: rpc_url.into(),
                    treasury,
                    usdc_mint,
                    price_base: parse_usdc(&price)
                        .context("PLAN_PRICE_USDC is not a valid amount")?,
                })
            }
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
            checkout,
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
    fn usdc_amounts_roundtrip() {
        for (text, base) in [
            ("5", 5_000_000),
            ("5.25", 5_250_000),
            ("0.000001", 1),
            (" 12.5 ", 12_500_000),
        ] {
            assert_eq!(parse_usdc(text), Some(base), "{text}");
        }
        for bad in [
            "",
            "0",
            "0.0",
            "-1",
            "1.1234567",
            "1e3",
            "1,5",
            ".5",
            "abc",
            "99999999999999999999",
        ] {
            assert_eq!(parse_usdc(bad), None, "{bad}");
        }
        assert_eq!(format_usdc(5_000_000), "5");
        assert_eq!(format_usdc(5_250_000), "5.25");
        assert_eq!(format_usdc(1), "0.000001");
    }
}
