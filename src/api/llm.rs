//! Prompt -> token names + dates (ARCHITECTURE §4.1 steps 1-2, 5).
//!
//! The LLM never sees or produces addresses; [`crate::api::coingecko::resolve`] maps names to series.

use std::time::Duration;

use chrono::{DateTime, NaiveDate, Utc};
use secrecy::ExposeSecret;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{
    config::LlmConfig,
    error::AppError,
    types::{AnchorKind, ThemeMode, Variant},
};

/// What the model returns, and what `llm_cache` stores. Dates are resolved against "today".
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LlmSpec {
    pub tokens: Vec<String>,
    /// Names in `tokens` that are only guesses from the keyword fallback (a bare ALL-CAPS word):
    /// they are dropped, not an error, when search has no exact symbol match. The LLM never sets it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub guesses: Vec<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    pub from: Option<DateTime<Utc>>,
    #[serde(default, deserialize_with = "lenient_opt")]
    pub to: Option<DateTime<Utc>>,
    #[serde(default)]
    pub anchor: Option<LlmAnchor>,
    #[serde(default)]
    pub annotations: Vec<LlmAnnotation>,
    #[serde(default)]
    pub variant: Option<Variant>,
    #[serde(default)]
    pub theme: Option<ThemeMode>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub highs: bool,
    #[serde(default)]
    pub lows: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LlmAnchor {
    #[serde(deserialize_with = "lenient")]
    pub at: DateTime<Utc>,
    pub kind: AnchorKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LlmAnnotation {
    #[serde(deserialize_with = "lenient")]
    pub at: DateTime<Utc>,
    pub label: String,
    #[serde(default)]
    pub short: Option<String>,
}

/// RFC 3339 or a bare `YYYY-MM-DD` (midnight UTC); models drift between the two.
fn parse_ts(s: &str) -> Option<DateTime<Utc>> {
    s.parse().ok().or_else(|| {
        NaiveDate::parse_from_str(s, "%Y-%m-%d")
            .ok()?
            .and_hms_opt(0, 0, 0)
            .map(|d| d.and_utc())
    })
}

fn lenient<'de, D: Deserializer<'de>>(d: D) -> Result<DateTime<Utc>, D::Error> {
    let s = String::deserialize(d)?;
    parse_ts(&s).ok_or_else(|| serde::de::Error::custom("unrecognised date"))
}

fn lenient_opt<'de, D: Deserializer<'de>>(d: D) -> Result<Option<DateTime<Utc>>, D::Error> {
    Option::<String>::deserialize(d)?
        .filter(|s| !s.is_empty())
        .map(|s| parse_ts(&s).ok_or_else(|| serde::de::Error::custom("unrecognised date")))
        .transpose()
}

/// Cache key: normalised prompt plus the UTC day, because "last 3 months" means something
/// different tomorrow.
pub fn cache_key(prompt: &str, today: NaiveDate) -> String {
    let normalised = prompt.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    Sha256::digest(format!("v2|{today}|{normalised}"))
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn schema() -> Value {
    let variants: Vec<Value> = Variant::ALL
        .iter()
        .map(|v| json!(v.name()))
        .chain([Value::Null])
        .collect();
    let themes: Vec<Value> = ThemeMode::ALL
        .iter()
        .map(|m| json!(m.name()))
        .chain([Value::Null])
        .collect();
    let nullable = |t: &str| json!({ "type": [t, "null"] });
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["tokens", "from", "to", "anchor", "annotations", "variant", "theme", "title", "highs", "lows"],
        "properties": {
            "tokens": { "type": "array", "items": { "type": "string" } },
            "from": nullable("string"),
            "to": nullable("string"),
            "anchor": {
                "type": ["object", "null"],
                "additionalProperties": false,
                "required": ["at", "kind"],
                "properties": {
                    "at": { "type": "string" },
                    "kind": { "type": "string", "enum": ["called", "published"] }
                }
            },
            "annotations": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["at", "label", "short"],
                    "properties": {
                        "at": { "type": "string" },
                        "label": { "type": "string" },
                        "short": { "type": "string" }
                    }
                }
            },
            "variant": { "type": ["string", "null"], "enum": variants },
            "theme": { "type": ["string", "null"], "enum": themes },
            "title": { "type": "string" },
            "highs": { "type": "boolean" },
            "lows": { "type": "boolean" }
        }
    })
}

fn system_prompt(today: NaiveDate) -> String {
    let variants = Variant::ALL.map(|v| format!("{} ({})", v.name(), v.title())).join(", ");
    let themes = ThemeMode::ALL.map(ThemeMode::name).join(", ");
    format!(
        "You turn a sentence about crypto token or stock prices into a chart request. Today is {today} (UTC). \
         tokens: 1 to 3 names, tickers or Solana mint addresses exactly as the user wrote them, never invent addresses. \
         from/to: ISO 8601 UTC; null from means the last 3 months, null to means now. \
         anchor: only when the user says they called or published at a moment (kind called or published), else null. \
         annotations: events the user asks to mark, with a short label of at most 12 characters. \
         variant: the style id, one of {variants}; the user may say the id or the name in brackets (\"tide\" or \"heat\" is heat), answer with the id; only if the user names a style, else null. \
         theme: one of {themes}, only if the user asks for one, else null. title: a short chart title. \
         highs: true only when the user asks to mark or show highs, peaks, or all-time highs, else false. \
         lows: true only when the user asks to mark or show lows, bottoms, or troughs, else false."
    )
}

/// OpenAI-compatible chat-completions client (Groq, Gemini, ...).
#[derive(Clone)]
pub struct Llm {
    http: reqwest::Client,
    base_url: String,
    key: secrecy::SecretString,
    model: String,
}

impl Llm {
    pub fn new(cfg: &LlmConfig) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder().timeout(Duration::from_secs(20)).build()?,
            base_url: cfg.base_url.clone(),
            key: cfg.api_key.clone(),
            model: cfg.model.clone(),
        })
    }

    /// Extracts a [`LlmSpec`] with a strict JSON-schema response. Any failure (network, 429,
    /// malformed output) is `upstream_unavailable` so the caller can fall back to keywords.
    pub async fn extract(&self, prompt: &str, today: NaiveDate) -> Result<LlmSpec, AppError> {
        let unavailable = |what: &str| {
            tracing::error!(what, "llm request failed");
            AppError::UpstreamUnavailable("the language model is unavailable".into())
        };
        let body = json!({
            "model": self.model,
            "temperature": 0,
            "messages": [
                { "role": "system", "content": system_prompt(today) },
                { "role": "user", "content": prompt }
            ],
            "response_format": {
                "type": "json_schema",
                "json_schema": { "name": "chart_request", "strict": true, "schema": schema() }
            }
        });
        let res = self
            .http
            .post(format!("{}/chat/completions", self.base_url))
            .bearer_auth(self.key.expose_secret())
            .json(&body)
            .send()
            .await
            .map_err(|_| unavailable("unreachable"))?;
        if !res.status().is_success() {
            tracing::error!(status = res.status().as_u16(), "llm error status");
            return Err(unavailable("error status"));
        }
        let reply: Value = res.json().await.map_err(|_| unavailable("unreadable body"))?;
        reply
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .and_then(|c| serde_json::from_str(c).ok())
            .ok_or_else(|| unavailable("unexpected output"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> DateTime<Utc> {
        "2026-12-04T10:00:00Z".parse().expect("now")
    }

    #[test]
    fn schema_and_prompt_list_every_variant() {
        let schema = schema();
        let allowed = schema["properties"]["variant"]["enum"].as_array().expect("enum");
        assert_eq!(allowed.len(), Variant::ALL.len() + 1, "all variants plus null");
        assert!(allowed.contains(&json!("report")) && allowed.contains(&Value::Null));
        let prompt = system_prompt("2026-12-07".parse().expect("date"));
        // The UI names map to the ids, so users typing either get the same style.
        assert!(
            prompt.contains(
                "heat (Tide), hairline (Thread), report (Ledger), layers (Strata), curve (Flow), bench (Rival)"
            )
        );
        assert!(prompt.contains("answer with the id"));
        let s: LlmSpec = serde_json::from_str(r#"{"tokens":["BONK"],"variant":"report"}"#).expect("spec");
        assert_eq!(s.variant, Some(Variant::Report));
        // Strict mode: every property is required, and chart kind is not the LLM's to set.
        let props = schema["properties"].as_object().expect("properties");
        assert_eq!(schema["required"].as_array().expect("required").len(), props.len());
        assert!(!props.contains_key("kind"));
        let themes = schema["properties"]["theme"]["enum"].as_array().expect("enum");
        assert_eq!(themes.len(), ThemeMode::ALL.len() + 1, "all modes plus null");
        assert!(prompt.contains("theme: one of dark, light, ink, orange,"));
    }

    #[test]
    fn lenient_llm_output_and_cache_key() {
        let s: LlmSpec = serde_json::from_str(
            r#"{"tokens":["BONK"],"from":"2026-10-03","to":null,
                "anchor":{"at":"2026-10-03T15:00:00Z","kind":"called"},
                "annotations":[{"at":"2026-10-25","label":"Mainnet launch","short":"Mainnet"}],
                "variant":null,"theme":"light","title":"Bonk"}"#,
        )
        .expect("llm output");
        assert_eq!(s.from, Some("2026-10-03T00:00:00Z".parse().expect("d")));
        assert_eq!(s.annotations[0].at.timestamp(), 1_792_886_400);
        assert!(serde_json::from_str::<LlmSpec>(r#"{"tokens":[],"from":"soon"}"#).is_err());

        let day = now().date_naive();
        assert_eq!(cache_key("  BONK  vs\nWIF ", day), cache_key("bonk vs wif", day));
        assert_ne!(cache_key("bonk", day), cache_key("bonk", day.succ_opt().expect("next")));
    }
}
