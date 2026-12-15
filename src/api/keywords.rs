//! Keyword fallback when the LLM is unset, down or rate limited (ARCHITECTURE §4.1 step 5).
//!
//! Understands `$TICKER` and mints, bare ALL-CAPS tickers, `A vs B`, `since <date>`,
//! `last N days|weeks|months|years`, `YTD`, `dark|light` and a style word. It never invents
//! annotations: "mark the mainnet launch" is ignored.

use chrono::{DateTime, Datelike, Duration, Months, NaiveDate, Utc};

use super::{coingecko::fx, llm::LlmSpec, xstocks};
use crate::{
    charts::validate::is_solana_address,
    types::{ThemeMode, Variant},
};

/// A range reaches back at most this many days: strictly under the 2 year validation limit,
/// whatever the time of day.
const MAX_BACK_DAYS: i64 = 729;
/// Resolution cost cap: more candidate names than this is treated as noise.
const MAX_NAMES: usize = 6;

/// ALL-CAPS words that are not tickers: grammar, units, currencies, months and spec keywords.
const STOP_WORDS: &[&str] = &[
    "VS", "VERSUS", "AND", "THE", "FOR", "WITH", "FROM", "SINCE", "OVER", "LAST", "PAST", "THIS", "NEXT", "OF", "TO",
    "IN", "ON", "AT", "BY", "OR", "IS", "IT", "NO", "OK", "UTC", "GMT", "YTD", "ATH", "ATL", "ROI", "PNL", "API",
    "USD", "EUR", "GBP", "JPY", "DAY", "DAYS", "WEEK", "WEEKS", "MONTH", "MONTHS", "YEAR", "YEARS", "DARK", "LIGHT",
    "HEAT", "REPORT", "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "SEPT", "OCT", "NOV", "DEC",
    "CHART", "WHY", "WHAT", "WHEN", "HOW", "WHO", "SHOW", "ME", "MY", "YOU", "ARE", "WAS", "ALL", "ANY", "CAN", "NOT",
    "AUD", "CAD", "CHF", "NZD", "CNY", "BUT", "ITS", "NOW", "NEW", "GET", "SEE", "HAS", "HAD", "PLEASE", "TODAY",
];

/// Words with surrounding punctuation removed (`$` kept for tickers).
fn clean(word: &str) -> &str {
    word.trim_matches(|c: char| !c.is_alphanumeric() && c != '$')
}

fn midnight(d: NaiveDate) -> Option<DateTime<Utc>> {
    d.and_hms_opt(0, 0, 0).map(|d| d.and_utc())
}

/// Month number of a full name or 3-letter abbreviation (`october`, `oct`, `sept`).
fn month_of(word: &str) -> Option<u32> {
    const NAMES: [&str; 12] = [
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
    ];
    let w = word.to_lowercase();
    NAMES
        .iter()
        .position(|n| *n == w || (w.len() >= 3 && n.starts_with(w.as_str()) && w.len() <= 4))
        .map(|i| i as u32 + 1)
}

/// Date after `since`/`from`: tries 3, 2, then 1 words (`Oct 3, 2026`, `Oct 3`, `October 2025`,
/// `2026-10-03`). A missing year means the latest such day that is not in the future.
fn parse_date(words: &[&str], now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    const WITH_YEAR: [&str; 3] = ["%B %d %Y", "%d %B %Y", "%Y-%m-%d"];
    const NO_YEAR: [&str; 2] = ["%B %d %Y", "%d %B %Y"];
    let year_ok = |d: NaiveDate| (d.year() >= 2000).then_some(d).and_then(midnight);
    for n in (1..=words.len().min(3)).rev() {
        let text = words[..n].iter().map(|w| clean(w)).collect::<Vec<_>>().join(" ");
        // "October 2025" is read as the first of that month. Dates with an implausible year
        // ("1 Oct 3" -> year 3) do not count, so the next shape gets its turn.
        let month_year = format!("1 {text}");
        let full = WITH_YEAR
            .iter()
            .map(|f| NaiveDate::parse_from_str(&text, f))
            .chain([NaiveDate::parse_from_str(&month_year, "%d %B %Y")])
            .find_map(|d| d.ok().and_then(year_ok));
        if full.is_some() {
            return full;
        }
        for year in [now.year(), now.year() - 1] {
            let with = format!("{text} {year}");
            let found = NO_YEAR
                .iter()
                .find_map(|f| NaiveDate::parse_from_str(&with, f).ok())
                .and_then(year_ok)
                .filter(|d| *d <= now);
            if found.is_some() {
                return found;
            }
        }
    }
    None
}

/// `since October`: the first of that month this year when it has started, otherwise last year.
fn parse_month(word: &str, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let month = month_of(clean(word))?;
    let year = if month <= now.month() {
        now.year()
    } else {
        now.year() - 1
    };
    midnight(NaiveDate::from_ymd_opt(year, month, 1)?)
}

/// `last|past [N] day|week|month|year(s)`, `YTD`, `this year|month`.
fn parse_relative(lower: &[String], now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let start_of = |year, month| midnight(NaiveDate::from_ymd_opt(year, month, 1)?);
    if lower.iter().any(|w| w == "ytd") {
        return start_of(now.year(), 1);
    }
    for (i, w) in lower.iter().enumerate() {
        let next = lower.get(i + 1).map(String::as_str);
        match (w.as_str(), next) {
            ("this", Some("year")) => return start_of(now.year(), 1),
            ("this", Some("month")) => return start_of(now.year(), now.month()),
            ("last" | "past", Some(next)) => {
                let (n, unit) = match next.parse::<u32>() {
                    Ok(n) => (n, lower.get(i + 2).map(String::as_str)),
                    Err(_) => (1, Some(next)),
                };
                let back = match unit.map(|u| u.trim_end_matches('s')) {
                    Some("day") => now.checked_sub_signed(Duration::days(n.into())),
                    Some("week") => now.checked_sub_signed(Duration::weeks(n.into())),
                    Some("month") => now.checked_sub_months(Months::new(n)),
                    Some("year") => now.checked_sub_months(Months::new(n.checked_mul(12)?)),
                    _ => continue,
                };
                if n > 0 {
                    return back.and_then(|t| midnight(t.date_naive()));
                }
            }
            _ => {}
        }
    }
    None
}

/// Keeps `from` inside the 2 year limit.
fn clamp_from(from: DateTime<Utc>, now: DateTime<Utc>) -> DateTime<Utc> {
    let earliest = midnight((now - Duration::days(MAX_BACK_DAYS)).date_naive()).unwrap_or(from);
    from.max(earliest)
}

/// 2-10 chars, letters and digits only (upper case unless `require_caps` is off), with at least
/// two letters so years and amounts never count.
fn looks_like_ticker(word: &str, require_caps: bool) -> bool {
    let ok_len = (2..=10).contains(&word.len());
    let chars = word
        .chars()
        .all(|c| c.is_ascii_alphanumeric() && (!require_caps || !c.is_ascii_lowercase()));
    let letters = word.chars().filter(char::is_ascii_alphabetic).count();
    ok_len && chars && letters >= 2 && month_of(word).is_none() && !STOP_WORDS.contains(&word.to_uppercase().as_str())
}

/// Candidate names in prompt order, each flagged `true` when it is only a guess.
fn candidate_names(words: &[&str]) -> Vec<(String, bool)> {
    let mut names: Vec<(String, bool)> = Vec::new();
    let mut add = |name: &str, guess: bool| {
        let name = name.trim_start_matches('$');
        // `eurusd` and `EUR/USD` are the same series: keep the canonical label.
        let name = fx::parse_pair(name).map_or(name, |p| p.label);
        match names.iter_mut().find(|(n, _)| n.eq_ignore_ascii_case(name)) {
            Some(existing) => existing.1 &= guess,
            None => names.push((name.to_owned(), guess)),
        }
    };
    for (i, w) in words.iter().enumerate() {
        let c = clean(w);
        let bare = w.trim_matches(|c: char| ",.;:!?".contains(c));
        let parenthesised = bare.starts_with('(') && bare.ends_with(')');
        let unprefixed = c.trim_start_matches('$');
        if fx::parse_pair(unprefixed).is_some() || fx::is_slash_pair(unprefixed) {
            // A currency pair is one explicit name; an unsupported one (CHF/USD) is refused later.
            add(unprefixed, false);
        } else if (c.starts_with('$') && c.len() > 1) || is_solana_address(c) || xstocks::find(c).is_some() {
            // `TSLAx` and `tesla` have lowercase letters, so they would never pass `looks_like_ticker`.
            add(c, false);
        } else if matches!(c.to_lowercase().as_str(), "vs" | "versus") {
            // The words on both sides of "vs" are explicit: an unknown one is an error.
            for n in [i.checked_sub(1), Some(i + 1)].into_iter().flatten() {
                let word = words.get(n).map(|w| clean(w));
                if let Some(n) = word.filter(|n| (2..=12).contains(&n.len()) && n.chars().all(char::is_alphanumeric)) {
                    add(n, false);
                }
            }
        } else if looks_like_ticker(c, !parenthesised) {
            // ALL-CAPS words, or any parenthesised word: only guesses
            add(c, true);
        }
    }
    names
}

/// Builds a spec from keywords. `now` makes relative ranges deterministic.
pub fn keyword_spec(prompt: &str, now: DateTime<Utc>) -> LlmSpec {
    let words: Vec<&str> = prompt.split_whitespace().collect();
    let mut names = candidate_names(&words);
    names.truncate(MAX_NAMES);

    let lower: Vec<String> = words.iter().map(|w| clean(w).to_lowercase()).collect();
    let has = |k: &str| lower.iter().any(|w| w == k);
    let since = lower
        .iter()
        .position(|w| matches!(w.as_str(), "since" | "from"))
        .and_then(|i| parse_date(&words[i + 1..], now).or_else(|| words.get(i + 1).and_then(|w| parse_month(w, now))));
    let from = since
        .or_else(|| parse_relative(&lower, now))
        .map(|t| clamp_from(t, now));

    LlmSpec {
        guesses: names.iter().filter(|(_, g)| *g).map(|(n, _)| n.clone()).collect(),
        tokens: names.into_iter().map(|(n, _)| n).collect(),
        from,
        theme: match (has("light"), has("dark")) {
            _ if has("classic") || has("candles") || has("candlestick") || has("candlesticks") => {
                Some(ThemeMode::Classic)
            }
            (true, false) => Some(ThemeMode::Light),
            (false, true) => Some(ThemeMode::Dark),
            _ => None,
        },
        variant: Variant::ALL.into_iter().find(|v| has(v.name())),
        highs: has("high") || has("highs") || has("peak") || has("peaks") || has("ath"),
        lows: has("low") || has("lows") || has("trough") || has("troughs") || has("bottom") || has("atl"),
        ..LlmSpec::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> DateTime<Utc> {
        s.parse().expect("timestamp")
    }

    /// Thursday, 6 December 2026.
    fn now() -> DateTime<Utc> {
        at("2026-12-06T10:00:00Z")
    }

    #[test]
    fn hero_sentences() {
        let cases = [
            (
                "BONK vs WIF since October, mark the mainnet launch",
                vec!["BONK", "WIF"],
                "2026-10-01",
            ),
            ("SOL vs ETH over the last 6 months", vec!["SOL", "ETH"], "2026-06-06"),
            // two years back is clamped to the 729 day limit
            (
                "Gold (PAXG) vs BTC over the last 2 years",
                vec!["PAXG", "BTC"],
                "2024-12-07",
            ),
        ];
        for (prompt, tokens, from) in cases {
            let s = keyword_spec(prompt, now());
            assert_eq!(s.tokens, tokens, "{prompt}");
            assert_eq!(s.from, Some(at(&format!("{from}T00:00:00Z"))), "{prompt}");
            assert!(s.annotations.is_empty(), "{prompt}");
        }
        // PAXG is a guess until search confirms it as an exact symbol; vs-neighbours are explicit
        let s = keyword_spec("Gold (PAXG) vs BTC over the last 2 years", now());
        assert!(s.guesses.is_empty(), "both sit next to vs, so both are explicit");
    }

    #[test]
    fn ranges_table() {
        let cases: &[(&str, &str, Option<&str>)] = &[
            // (now, prompt, expected from)
            ("2026-12-06T10:00:00Z", "BONK since December", Some("2026-12-01")),
            ("2026-12-06T10:00:00Z", "BONK since January", Some("2026-01-01")),
            ("2026-12-06T10:00:00Z", "BONK since october", Some("2026-10-01")),
            ("2026-02-10T10:00:00Z", "BONK since December", Some("2025-12-01")),
            ("2026-02-10T10:00:00Z", "BONK since March", Some("2025-03-01")),
            ("2026-12-06T10:00:00Z", "BONK since Oct 3", Some("2026-10-03")),
            ("2026-12-06T10:00:00Z", "BONK since Dec 25", Some("2025-12-25")),
            ("2026-12-06T10:00:00Z", "BONK since Oct 3, 2025", Some("2025-10-03")),
            ("2026-12-06T10:00:00Z", "BONK since October 3, 2025", Some("2025-10-03")),
            ("2026-12-06T10:00:00Z", "BONK since 2026-10-03", Some("2026-10-03")),
            ("2026-12-06T10:00:00Z", "BONK since December 2025", Some("2025-12-01")),
            ("2026-12-06T10:00:00Z", "BONK since Jan 5, 2020", Some("2024-12-07")),
            ("2026-12-06T10:00:00Z", "BONK last 30 days", Some("2026-11-06")),
            ("2026-12-06T10:00:00Z", "BONK over the past 2 weeks", Some("2026-11-22")),
            ("2026-12-06T10:00:00Z", "BONK last week", Some("2026-11-29")),
            ("2026-12-06T10:00:00Z", "BONK last month", Some("2026-11-06")),
            ("2026-12-06T10:00:00Z", "BONK last year", Some("2025-12-06")),
            ("2026-03-31T10:00:00Z", "BONK last 1 month", Some("2026-02-28")),
            ("2026-12-06T10:00:00Z", "BONK last 18 months", Some("2025-06-06")),
            ("2026-12-06T10:00:00Z", "BONK last 10 years", Some("2024-12-07")),
            ("2026-12-06T10:00:00Z", "BONK YTD", Some("2026-01-01")),
            ("2026-12-06T10:00:00Z", "BONK this year", Some("2026-01-01")),
            ("2026-12-06T10:00:00Z", "BONK this month", Some("2026-12-01")),
            // no usable range: the caller applies its default
            ("2026-12-06T10:00:00Z", "BONK last 0 days", None),
            ("2026-12-06T10:00:00Z", "BONK last night", None),
            ("2026-12-06T10:00:00Z", "BONK since forever", None),
            ("2026-12-06T10:00:00Z", "BONK", None),
        ];
        for (now, prompt, from) in cases {
            let got = keyword_spec(prompt, at(now)).from;
            assert_eq!(got, from.map(|d| at(&format!("{d}T00:00:00Z"))), "{prompt} @ {now}");
        }
    }

    #[test]
    fn any_range_passes_validation_at_any_time_of_day() {
        for now in ["2026-12-06T00:00:00Z", "2026-12-06T23:59:59Z", "2028-03-01T12:00:00Z"] {
            let now = at(now);
            let from = keyword_spec("BONK last 5 years", now).from.expect("from");
            assert!(now - from <= Duration::days(730), "{now}");
        }
    }

    #[test]
    fn bare_tickers_and_false_positives() {
        let tokens = |p: &str| keyword_spec(p, now()).tokens;
        assert_eq!(tokens("SOL over the last 3 months"), ["SOL"]);
        assert_eq!(keyword_spec("SOL over the last 3 months", now()).guesses, ["SOL"]);
        assert_eq!(tokens("show me BONK and WIF"), ["BONK", "WIF"]);
        assert_eq!(tokens("1INCH since October"), ["1INCH"]);
        assert_eq!(tokens("Gold (paxg) price"), ["paxg"]);
        // `$` and mints are explicit, not guesses
        let mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
        let s = keyword_spec(&format!("$bonk and {mint}"), now());
        assert_eq!(s.tokens, ["bonk", mint]);
        assert!(s.guesses.is_empty());
        // words that must never become series
        for noise in [
            "I want A look at USD since JANUARY",
            "YTD in UTC, OK? DARK mode",
            "the MAY and DEC chart for last 3 MONTHS",
            "WHY is it up? SHOW ME the CHART PLEASE",
            "what is the weather",
            "lowercase sol is not a ticker",
            "X",
            "2026 2027",
        ] {
            assert!(tokens(noise).is_empty(), "{noise}: {:?}", tokens(noise));
        }
        // xStock tickers have a lowercase x, yet they are explicit names, never guesses
        let s = keyword_spec("TSLAx over the last 3 months", now());
        assert_eq!(s.tokens, ["TSLAx"]);
        assert!(s.guesses.is_empty());
        assert_eq!(tokens("compare SPYx and qqqx since October"), ["SPYx", "qqqx"]);
        assert_eq!(tokens("tesla and microsoft since October"), ["tesla", "microsoft"]);
        assert_eq!(tokens("bonk vs"), ["bonk"]);
        // lowercase around vs is explicit, uppercase noise is dropped later by search
        assert_eq!(tokens("bonk vs wif"), ["bonk", "wif"]);
        assert_eq!(tokens("BONK vs WIF since October").len(), 2);
        // never more than MAX_NAMES candidates
        assert_eq!(tokens("AA BB CC DD EE FF GG HH").len(), MAX_NAMES);
    }

    #[test]
    fn currency_pairs_in_every_spelling() {
        let tokens = |p: &str| keyword_spec(p, now()).tokens;
        for pair in &fx::FX_PAIRS {
            let compact = pair.label.replace('/', "");
            for spelling in [
                pair.label.to_owned(),
                pair.label.to_lowercase(),
                compact.clone(),
                compact.to_lowercase(),
            ] {
                for prompt in [
                    format!("{spelling} last 90 days"),
                    format!("show {spelling}, dark"),
                    format!("({spelling})"),
                ] {
                    assert_eq!(tokens(&prompt), [pair.label], "{prompt}");
                    assert!(
                        keyword_spec(&prompt, now()).guesses.is_empty(),
                        "{prompt}: pairs are explicit"
                    );
                }
            }
        }
        assert_eq!(tokens("BONK vs EUR/USD"), ["BONK", "EUR/USD"]);
        assert_eq!(tokens("bonk vs eurusd"), ["bonk", "EUR/USD"]);
        assert_eq!(
            tokens("$eur/usd and EURUSD"),
            ["EUR/USD"],
            "one series, however it is spelled"
        );
        let s = keyword_spec("eur/usd vs gbp/usd since Oct 3", now());
        assert_eq!(s.tokens, ["EUR/USD", "GBP/USD"]);
        assert_eq!(s.from, Some(at("2026-10-03T00:00:00Z")));
        assert_eq!(
            keyword_spec("jpy/usd last 90 days", now()).from,
            Some(at("2026-09-07T00:00:00Z"))
        );
        // an unsupported pair is kept as written so the resolver can refuse it by name
        assert_eq!(tokens("CHF/USD last 90 days"), ["CHF/USD"]);
        // no stray currencies out of a pair, and none from the bare words
        for noise in [
            "USD",
            "show USD chart",
            "EUR and GBP and AUD and JPY",
            "price in USD since Oct 3",
        ] {
            assert!(tokens(noise).is_empty(), "{noise}: {:?}", tokens(noise));
        }
    }

    #[test]
    fn other_keywords() {
        let mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
        let s = keyword_spec(
            &format!("bonk vs wif and {mint}, light hairline since 2026-01-15"),
            now(),
        );
        assert_eq!(s.tokens, ["bonk", "wif", mint]);
        assert_eq!(s.from, Some(at("2026-01-15T00:00:00Z")));
        assert_eq!((s.theme, s.variant), (Some(ThemeMode::Light), Some(Variant::Hairline)));
        let dark = keyword_spec("$BONK vs $WIF since Oct 3, dark", now());
        assert_eq!((dark.theme, dark.variant), (Some(ThemeMode::Dark), None));
        assert_eq!(keyword_spec("dark light $A1", now()).theme, None);
    }
}
