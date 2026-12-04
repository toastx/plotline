//! Prompt -> token names + dates (ARCHITECTURE §4.1 steps 1-2, 5).
//!
//! The LLM never sees or produces addresses; [`crate::api::coingecko::resolve`] maps names to series.

use std::time::Duration;

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use secrecy::ExposeSecret;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{
    charts::validate::is_solana_address,
    config::LlmConfig,
    error::AppError,
    types::{AnchorKind, ThemeMode, Variant},
};

/// What the model returns, and what `llm_cache` stores. Dates are resolved against "today".
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LlmSpec {
    pub tokens: Vec<String>,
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
    let normalised = prompt
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    Sha256::digest(format!("{today}|{normalised}"))
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn schema() -> Value {
    let nullable = |t: &str| json!({ "type": [t, "null"] });
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["tokens", "from", "to", "anchor", "annotations", "variant", "theme", "title"],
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
            "variant": { "type": ["string", "null"], "enum": ["heat", "hairline", "report", null] },
            "theme": { "type": ["string", "null"], "enum": ["dark", "light", null] },
            "title": { "type": "string" }
        }
    })
}

fn system_prompt(today: NaiveDate) -> String {
    format!(
        "You turn a sentence about crypto token prices into a chart request. Today is {today} (UTC). \
         tokens: 1 to 3 names, tickers or Solana mint addresses exactly as the user wrote them, never invent addresses. \
         from/to: ISO 8601 UTC; null from means the last 3 months, null to means now. \
         anchor: only when the user says they called or published at a moment (kind called or published), else null. \
         annotations: events the user asks to mark, with a short label of at most 12 characters. \
         variant: heat, hairline or report only if the user names a style, else null. \
         theme: dark or light only if stated, else null. title: a short chart title."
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
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(20))
                .build()?,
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
        let reply: Value = res
            .json()
            .await
            .map_err(|_| unavailable("unreadable body"))?;
        reply
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .and_then(|c| serde_json::from_str(c).ok())
            .ok_or_else(|| unavailable("unexpected output"))
    }
}

/// Words with surrounding punctuation removed (`$` kept for tickers).
fn clean(word: &str) -> &str {
    word.trim_matches(|c: char| !c.is_alphanumeric() && c != '$')
}

/// Date after `since`/`from`/`on`: tries 3, 2, then 1 words (`Oct 3, 2026`, `Oct 3`,
/// `2026-10-03`). A missing year means the latest such day that is not in the future.
fn parse_date(words: &[&str], now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    const WITH_YEAR: [&str; 3] = ["%B %d %Y", "%d %B %Y", "%Y-%m-%d"];
    const NO_YEAR: [&str; 2] = ["%B %d %Y", "%d %B %Y"];
    // "October 2026" must not parse as day 20, year 26.
    let to_utc = |d: NaiveDate| {
        d.and_hms_opt(0, 0, 0)
            .filter(|_| d.year() >= 2000)
            .map(|d| d.and_utc())
    };
    for n in (1..=words.len().min(3)).rev() {
        let text = words[..n]
            .iter()
            .map(|w| clean(w))
            .collect::<Vec<_>>()
            .join(" ");
        if let Some(d) = WITH_YEAR
            .iter()
            .find_map(|f| NaiveDate::parse_from_str(&text, f).ok())
        {
            return to_utc(d);
        }
        for year in [now.year(), now.year() - 1] {
            let with = format!("{text} {year}");
            if let Some(d) = NO_YEAR
                .iter()
                .find_map(|f| NaiveDate::parse_from_str(&with, f).ok())
                .and_then(to_utc)
                .filter(|d| *d <= now)
            {
                return Some(d);
            }
        }
    }
    None
}

/// Keyword fallback when the LLM is unset, down or rate limited: `$TICKER` / mint extraction,
/// `A vs B`, `since <date>`, `dark|light`, and a style word.
pub fn keyword_spec(prompt: &str, now: DateTime<Utc>) -> LlmSpec {
    let words: Vec<&str> = prompt.split_whitespace().collect();
    let mut tokens: Vec<String> = Vec::new();
    let mut add = |t: &str| {
        let t = t.trim_start_matches('$');
        if !t.is_empty() && !tokens.iter().any(|x| x.eq_ignore_ascii_case(t)) {
            tokens.push(t.to_owned());
        }
    };
    for (i, w) in words.iter().enumerate() {
        let c = clean(w);
        let is_vs = matches!(c.to_lowercase().as_str(), "vs" | "versus");
        if c.starts_with('$') && c.len() > 1 || is_solana_address(c) {
            add(c);
        } else if is_vs {
            for n in [i.checked_sub(1), Some(i + 1)].into_iter().flatten() {
                if let Some(n) = words
                    .get(n)
                    .map(|w| clean(w))
                    .filter(|n| (2..=12).contains(&n.len()) && n.chars().all(char::is_alphanumeric))
                {
                    add(n);
                }
            }
        }
    }
    let lower: Vec<String> = words.iter().map(|w| clean(w).to_lowercase()).collect();
    let has = |k: &str| lower.iter().any(|w| w == k);
    let from = lower
        .iter()
        .position(|w| matches!(w.as_str(), "since" | "from"))
        .and_then(|i| parse_date(&words[i + 1..], now));
    LlmSpec {
        title: (!tokens.is_empty()).then(|| tokens.join(" vs ").to_uppercase()),
        tokens,
        from,
        theme: match (has("light"), has("dark")) {
            (true, false) => Some(ThemeMode::Light),
            (false, true) => Some(ThemeMode::Dark),
            _ => None,
        },
        variant: ["heat", "hairline", "report"]
            .iter()
            .find(|k| has(k))
            .map(|k| match *k {
                "hairline" => Variant::Hairline,
                "report" => Variant::Report,
                _ => Variant::Heat,
            }),
        ..LlmSpec::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> DateTime<Utc> {
        "2026-12-04T10:00:00Z".parse().expect("now")
    }

    #[test]
    fn keyword_fallback_from_the_brief() {
        let s = keyword_spec("$BONK vs $WIF since Oct 3, dark", now());
        assert_eq!(s.tokens, ["BONK", "WIF"]);
        assert_eq!(s.from, Some("2026-10-03T00:00:00Z".parse().expect("date")));
        assert_eq!(s.theme, Some(ThemeMode::Dark));
        assert_eq!(s.variant, None);
        assert_eq!(s.title.as_deref(), Some("BONK VS WIF"));
    }

    #[test]
    fn keyword_fallback_variants() {
        let mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
        let s = keyword_spec(
            &format!("bonk vs wif and {mint}, light hairline since 2026-01-15"),
            now(),
        );
        assert_eq!(s.tokens, ["bonk", "wif", mint]);
        assert_eq!(s.from, Some("2026-01-15T00:00:00Z".parse().expect("date")));
        assert_eq!(
            (s.theme, s.variant),
            (Some(ThemeMode::Light), Some(Variant::Hairline))
        );
        let none = keyword_spec("what is the weather", now());
        assert!(none.tokens.is_empty() && none.from.is_none());
    }

    #[test]
    fn dates_without_a_year_never_land_in_the_future() {
        let w = |s: &str| parse_date(&s.split_whitespace().collect::<Vec<_>>(), now());
        assert_eq!(
            w("Dec 25"),
            Some("2025-12-25T00:00:00Z".parse().expect("d"))
        );
        assert_eq!(
            w("3 October, 2025"),
            Some("2025-10-03T00:00:00Z".parse().expect("d"))
        );
        assert_eq!(w("October 3rd nonsense"), None);
        assert_eq!(w("garbage"), None);
    }

    #[test]
    fn lenient_llm_output_and_cache_key() {
        let s: LlmSpec = serde_json::from_str(
            r#"{"tokens":["BONK"],"from":"2026-10-03","to":null,
                "anchor":{"at":"2026-10-03T15:00:00Z","kind":"called"},
                "annotations":[{"at":"2026-10-25","label":"Coinbase listing","short":"Coinbase"}],
                "variant":null,"theme":"light","title":"Bonk"}"#,
        )
        .expect("llm output");
        assert_eq!(s.from, Some("2026-10-03T00:00:00Z".parse().expect("d")));
        assert_eq!(s.annotations[0].at.timestamp(), 1_792_886_400);
        assert!(serde_json::from_str::<LlmSpec>(r#"{"tokens":[],"from":"soon"}"#).is_err());

        let day = now().date_naive();
        assert_eq!(
            cache_key("  BONK  vs\nWIF ", day),
            cache_key("bonk vs wif", day)
        );
        assert_ne!(
            cache_key("bonk", day),
            cache_key("bonk", day.succ_opt().expect("next"))
        );
    }
}
