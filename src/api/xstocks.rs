//! Every xStock CoinGecko lists (`xstocks-ecosystem`), so "tesla vs microsoft" charts TSLAx vs MSFTx.
//!
//! The wrapped (`wTSLAx`) duplicates are left out. A plain ticker is an alias only when it is not
//! also a live crypto symbol or an everyday word: CVX (Convex), ABT (ArcBlock), OPEN, WEN, MA
//! (moving average), PM and HD are reachable by name or as `CVXx` only.

pub struct XStock {
    /// The card label and token symbol, e.g. `TSLAx`.
    pub symbol: &'static str,
    /// CoinGecko coin id.
    pub id: &'static str,
    /// Lowercase tickers and names a user writes instead of the symbol.
    aliases: &'static [&'static str],
}

const fn x(symbol: &'static str, id: &'static str, aliases: &'static [&'static str]) -> XStock {
    XStock { symbol, id, aliases }
}

pub const XSTOCKS: &[XStock] = &[
    // Mega caps and tech
    x("AAPLx", "apple-xstock", &["aapl", "apple"]),
    x("MSFTx", "microsoft-xstock", &["msft", "microsoft"]),
    x("NVDAx", "nvidia-xstock", &["nvda", "nvidia"]),
    x("GOOGLx", "alphabet-xstock", &["googl", "goog", "google", "alphabet"]),
    x("AMZNx", "amazon-xstock", &["amzn", "amazon"]),
    x("METAx", "meta-xstock", &["meta", "facebook"]),
    x("TSLAx", "tesla-xstock", &["tsla", "tesla"]),
    x("AVGOx", "broadcom-xstock", &["avgo", "broadcom"]),
    x("TSMx", "tsmc-xstock", &["tsm", "tsmc", "taiwan semiconductor"]),
    x("ORCLx", "oracle-xstock", &["orcl", "oracle"]),
    x("NFLXx", "netflix-xstock", &["nflx", "netflix"]),
    x("AMDx", "amd-xstock", &["amd"]),
    x("INTCx", "intel-xstock", &["intc", "intel"]),
    x(
        "MUx",
        "micron-technology-xstock",
        &["mu", "micron", "micron technology"],
    ),
    x("MRVLx", "marvell-xstock", &["mrvl", "marvell"]),
    x("ASMLx", "asml-xstock", &["asml"]),
    x("SNDKx", "sandisk-corporation-xstock", &["sndk", "sandisk"]),
    x("SKHYx", "sk-hynix-xstock", &["skhy", "sk hynix", "hynix"]),
    x("IBMx", "international-business-machines-xstock", &["ibm"]),
    x("CSCOx", "cisco-xstock", &["csco", "cisco"]),
    x("CRMx", "salesforce-xstock", &["crm", "salesforce"]),
    x("ADBEx", "adobe-xstock", &["adbe", "adobe"]),
    x("ACNx", "accenture-xstock", &["acn", "accenture"]),
    x("PLTRx", "palantir-xstock", &["pltr", "palantir"]),
    x("CRWDx", "crowdstrike-xstock", &["crwd", "crowdstrike"]),
    x(
        "PANWx",
        "palo-alto-networks-xstock",
        &["panw", "palo alto", "palo alto networks"],
    ),
    x("APPx", "applovin-xstock", &["app", "applovin"]),
    x("RBLXx", "roblox-xstock", &["rblx", "roblox"]),
    x("UBERx", "uber-xstock", &["uber"]),
    x("ASTSx", "ast-spacemobile-xstock", &["asts", "ast spacemobile"]),
    // Crypto-adjacent
    x("MSTRx", "microstrategy-xstock", &["mstr", "microstrategy"]),
    x("STRCx", "strategy-pp-variable-xstock", &["strc"]),
    x("COINx", "coinbase-xstock", &["coin", "coinbase"]),
    x("CRCLx", "circle-xstock", &["crcl", "circle"]),
    x("HOODx", "robinhood-xstock", &["hood", "robinhood"]),
    x("MARAx", "mara-xstock", &["mara", "marathon digital"]),
    x("RIOTx", "riot-platforms-xstock", &["riot", "riot platforms"]),
    x("BMNRx", "bitmine-xstock", &["bmnr", "bitmine"]),
    x("WULFx", "terawulf-xstock", &["wulf", "terawulf"]),
    x("BTBTx", "bit-digital-xstock", &["btbt", "bit digital"]),
    x("GLXYx", "galaxy-digital-xstock", &["glxy", "galaxy digital"]),
    x("BTGOx", "bitgo-xstock", &["btgo", "bitgo"]),
    x("SBETx", "sharplink-gaming-xstock", &["sbet", "sharplink"]),
    x("DFDVx", "dfdv-xstock", &["dfdv", "defi development"]),
    x("TONXx", "ton-xstock", &["tonx", "ton strategy"]),
    x("AMBRx", "amber-xstock", &["ambr", "amber"]),
    // Finance
    x(
        "BRK.Bx",
        "berkshire-hathaway-xstock",
        &["brk.b", "brk", "berkshire", "berkshire hathaway"],
    ),
    x("JPMx", "jpmorgan-chase-xstock", &["jpm", "jpmorgan", "jp morgan"]),
    x("BACx", "bank-of-america-xstock", &["bac", "bank of america"]),
    x("GSx", "goldman-sachs-xstock", &["gs", "goldman", "goldman sachs"]),
    x("Vx", "visa-xstock", &["v", "visa"]),
    x("MAx", "mastercard-xstock", &["mastercard"]),
    x("PYPLx", "paypal-xstock", &["pypl", "paypal"]),
    // Consumer
    x("KOx", "coca-cola-xstock", &["ko", "coca-cola", "coca cola", "coke"]),
    x("PEPx", "pepsico-xstock", &["pep", "pepsi", "pepsico"]),
    x("MCDx", "mcdonald-s-xstock", &["mcd", "mcdonalds", "mcdonald's"]),
    x("WENx", "wendy-s-xstock", &["wendys", "wendy's"]),
    x("WMTx", "walmart-xstock", &["wmt", "walmart"]),
    x("HDx", "home-depot-xstock", &["home depot"]),
    x(
        "PGx",
        "procter-gamble-xstock",
        &["pg", "procter & gamble", "procter and gamble"],
    ),
    x("PMx", "philip-morris-xstock", &["philip morris"]),
    x("CMCSAx", "comcast-xstock", &["cmcsa", "comcast"]),
    x("GMEx", "gamestop-xstock", &["gme", "gamestop"]),
    x("OPENx", "open-xstock", &["opendoor"]),
    x("SHEINx", "shein-xstock", &["shein"]),
    x(
        "JMKEx",
        "jersey-mike-s-subs-xstock",
        &["jmke", "jersey mike's", "jersey mikes"],
    ),
    // Health
    x("LLYx", "eli-lilly-xstock", &["lly", "eli lilly", "lilly"]),
    x("NVOx", "novo-nordisk-xstock", &["nvo", "novo nordisk"]),
    x("UNHx", "unitedhealth-xstock", &["unh", "unitedhealth"]),
    x(
        "JNJx",
        "johnson-johnson-xstock",
        &["jnj", "johnson & johnson", "johnson and johnson"],
    ),
    x("ABBVx", "abbvie-xstock", &["abbv", "abbvie"]),
    x("PFEx", "pfizer-xstock", &["pfe", "pfizer"]),
    x("MRKx", "merck-xstock", &["mrk", "merck"]),
    x("MRNAx", "moderna-xstock", &["mrna", "moderna"]),
    x("AZNx", "astrazeneca-xstock", &["azn", "astrazeneca"]),
    x("ABTx", "abbott-xstock", &["abbott"]),
    x("TMOx", "thermo-fisher-xstock", &["tmo", "thermo fisher"]),
    x("DHRx", "danaher-xstock", &["dhr", "danaher"]),
    x("MDTx", "medtronic-xstock", &["mdt", "medtronic"]),
    // Energy and industrials
    x("XOMx", "exxon-mobil-xstock", &["xom", "exxon", "exxon mobil"]),
    x("CVXx", "chevron-xstock", &["chevron"]),
    x(
        "CEGx",
        "constellation-energy-corporation-xstock",
        &["ceg", "constellation energy"],
    ),
    x("OKLOx", "oklo-xstock", &["oklo"]),
    x("LINx", "linde-xstock", &["lin", "linde"]),
    x("HONx", "honeywell-xstock", &["hon", "honeywell"]),
    x("SPCEx", "virgin-galactic-xstock", &["spce", "virgin galactic"]),
    // Private companies
    x("SPCXx", "spacex-xstocks", &["spcx", "spacex"]),
    x("ANTx", "anthropic-xstock", &["anthropic"]),
    x("VIDAx", "vida-global-xstock", &["vida", "vida global"]),
    x("BSPx", "bending-spoons-xstock", &["bending spoons"]),
    x("VCXx", "fundrise-innovation-fund-llc-xstock", &["vcx", "fundrise"]),
    // ETFs. Plain "gold" and "silver" are pinned to the metals before this table is read.
    x("SPYx", "sp500-xstock", &["spy", "sp500", "s&p 500", "s&p500", "s&p"]),
    x("QQQx", "nasdaq-xstock", &["qqq", "nasdaq", "nasdaq 100"]),
    x("TQQQx", "tqqq-xstock", &["tqqq"]),
    x("IWMx", "russell-2000-xstock", &["iwm", "russell 2000", "russell"]),
    x("VTIx", "vanguard-xstock", &["vti", "vanguard total stock market"]),
    x("VTx", "vanguard-total-world-xstock", &["vt", "vanguard total world"]),
    x("GLDx", "gold-xstock", &["gld"]),
    x("SLVx", "ishares-silver-trust-xstock", &["slv"]),
    x("PPLTx", "abrdn-physical-platinum-shares-xstock", &["pplt", "platinum"]),
    x(
        "PALLx",
        "abrdn-physical-palladium-shares-xstock",
        &["pall", "palladium"],
    ),
    x("COPXx", "global-x-copper-miners-xstock", &["copx", "copper miners"]),
    x("URAx", "global-x-uranium-etf-xstock", &["ura", "uranium"]),
    x("XLEx", "energy-select-sector-spdr-fund-xstock", &["xle"]),
    x(
        "IEMGx",
        "core-msci-emerging-markets-xstock",
        &["iemg", "emerging markets"],
    ),
    x("SCHFx", "schwab-international-equity-xstock", &["schf"]),
    x("TBLLx", "tbll-xstock", &["tbll"]),
];

/// The xStock a user means by its symbol (`TSLAx`), ticker (`TSLA`) or name (`Tesla`), ignoring case.
pub fn find(name: &str) -> Option<&'static XStock> {
    XSTOCKS
        .iter()
        .find(|s| s.symbol.eq_ignore_ascii_case(name) || s.aliases.iter().any(|a| a.eq_ignore_ascii_case(name)))
}

/// The xStock with this CoinGecko coin id.
pub fn by_id(id: &str) -> Option<&'static XStock> {
    XSTOCKS.iter().find(|s| s.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_tickers_and_symbols_find_the_same_xstock() {
        for (typed, symbol) in [
            ("Tesla", "TSLAx"),
            ("TSLA", "TSLAx"),
            ("tslax", "TSLAx"),
            ("microsoft", "MSFTx"),
            ("Google", "GOOGLx"),
            ("S&P 500", "SPYx"),
            ("BRK.B", "BRK.Bx"),
            ("chevron", "CVXx"),
        ] {
            assert_eq!(find(typed).map(|s| s.symbol), Some(symbol), "{typed}");
        }
        // crypto symbols and everyday words are not stock aliases
        for typed in ["CVX", "ABT", "OPEN", "WEN", "MA", "PM", "HD", "BTC", "sol", ""] {
            assert!(find(typed).is_none(), "{typed}");
        }
    }

    #[test]
    fn symbols_ids_and_aliases_are_unique() {
        let mut seen = std::collections::HashSet::new();
        for s in XSTOCKS {
            assert!(s.symbol.ends_with('x') && s.id.contains("xstock"), "{}", s.symbol);
            assert!(seen.insert(s.id.to_owned()), "{}", s.id);
            for key in std::iter::once(&s.symbol).chain(s.aliases) {
                assert!(seen.insert(key.to_ascii_lowercase()), "{key}");
                assert_eq!(find(key).map(|f| f.id), Some(s.id), "{key}");
            }
        }
    }
}
