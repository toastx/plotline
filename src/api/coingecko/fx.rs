//! The supported currency pairs: users type `EUR/USD`, the data comes from a USD stablecoin.
//! The single table here feeds the home-page cards, the prompt parser, the resolver and search.

/// One pair, priced as USD per one unit of the base currency (JPY/USD is about 0.0062).
pub struct FxPair {
    pub label: &'static str,
    /// Shown in token search, for example "Japanese Yen / US Dollar".
    pub name: &'static str,
    /// CoinGecko id of the stablecoin that tracks the base currency.
    pub coin_id: &'static str,
}

/// Home-page card order.
pub const FX_PAIRS: [FxPair; 4] = [
    FxPair {
        label: "EUR/USD",
        name: "Euro / US Dollar",
        coin_id: "euro-coin",
    },
    FxPair {
        label: "JPY/USD",
        name: "Japanese Yen / US Dollar",
        coin_id: "jpysc",
    },
    FxPair {
        label: "GBP/USD",
        name: "British Pound / US Dollar",
        coin_id: "tokenised-gbp",
    },
    FxPair {
        label: "AUD/USD",
        name: "Australian Dollar / US Dollar",
        coin_id: "novatti-australian-digital-dollar",
    },
];

/// Upper-cased `(base, quote)` of `ABC/DEF` (`slash` true) or `ABCDEF`.
fn split(text: &str) -> Option<(String, String, bool)> {
    let letters = |s: &str| s.len() == 3 && s.bytes().all(|b| b.is_ascii_alphabetic());
    let (base, quote, slash) = match text.len() {
        7 => (&text[..3], &text[4..], text.as_bytes()[3] == b'/'),
        6 => (&text[..3], &text[3..], false),
        _ => return None,
    };
    let valid = text.is_ascii() && letters(base) && letters(quote) && (text.len() == 6 || slash);
    valid.then(|| (base.to_ascii_uppercase(), quote.to_ascii_uppercase(), slash))
}

/// `EUR/USD`, `eur/usd`, `EURUSD` and `eurusd` (any case, slash optional) to its table row.
pub fn parse_pair(text: &str) -> Option<&'static FxPair> {
    let (base, quote, _) = split(text)?;
    FX_PAIRS.iter().find(|p| p.label == format!("{base}/{quote}"))
}

/// True for `ABC/DEF`-shaped text, whether or not the pair is supported. Used to refuse an
/// unknown pair such as `CHF/USD` instead of guessing a token for it.
pub fn is_slash_pair(text: &str) -> bool {
    split(text).is_some_and(|(_, _, slash)| slash)
}

/// Pairs a search query points at, in table order. Needs 3 or more characters: the query is a
/// prefix of the pair without its slash (`eur`, `jpy/us`, `eurusd`) or of a word of the base
/// currency's name (`yen`, `pound`, `australian`).
pub fn search_matches(query: &str) -> Vec<&'static FxPair> {
    let q: String = query
        .chars()
        .filter(|c| *c != '/')
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if q.chars().count() < 3 {
        return Vec::new();
    }
    FX_PAIRS
        .iter()
        .filter(|p| {
            let compact = p.label.replace('/', "").to_ascii_lowercase();
            let base_name = p.name.split(" / ").next().unwrap_or_default().to_ascii_lowercase();
            compact.starts_with(&q) || base_name.split_whitespace().any(|w| w.starts_with(&q))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_every_spelling_of_every_pair() {
        for p in &FX_PAIRS {
            let compact = p.label.replace('/', "");
            for text in [
                p.label.to_owned(),
                p.label.to_lowercase(),
                compact.clone(),
                compact.to_lowercase(),
            ] {
                assert_eq!(parse_pair(&text).map(|p| p.label), Some(p.label), "{text}");
            }
        }
        for text in [
            "CHF/USD", "USD", "EUR", "EUR/", "EUR/EUR", "USD/EUR", "EUR-USD", "EUR USD", "EURUSDX", "E/URUSD",
            "ÉUR/USD", "",
        ] {
            assert!(parse_pair(text).is_none(), "{text}");
        }
        assert!(is_slash_pair("CHF/USD") && is_slash_pair("eur/usd"));
        assert!(!is_slash_pair("EURUSD") && !is_slash_pair("EUR") && !is_slash_pair("ABC-DEF"));
    }

    #[test]
    fn search_needs_three_characters_and_is_a_prefix_match() {
        let labels = |q: &str| search_matches(q).iter().map(|p| p.label).collect::<Vec<_>>();
        assert_eq!(labels("eur"), ["EUR/USD"]);
        assert_eq!(labels("JPY"), ["JPY/USD"]);
        assert_eq!(labels("jpy/usd"), ["JPY/USD"]);
        assert_eq!(labels("eurusd"), ["EUR/USD"]);
        assert_eq!(labels("yen"), ["JPY/USD"]);
        assert_eq!(labels("pound"), ["GBP/USD"]);
        assert_eq!(labels("aus"), ["AUD/USD"]);
        assert!(labels("eu").is_empty() && labels("").is_empty() && labels("e/").is_empty());
        assert!(labels("usd").is_empty(), "the quote side matches nothing");
        assert!(labels("bonk").is_empty() && labels("chf").is_empty());
    }
}
