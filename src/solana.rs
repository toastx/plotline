//! Minimal Solana JSON-RPC client and Solana Pay payment validation (ARCHITECTURE §9.1).

use std::time::Duration;

use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::error::AppError;

const TOKEN_PROGRAM: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
/// How many signatures to inspect per poll; a fresh random reference has one or two.
const SIGNATURE_LIMIT: u32 = 10;

/// Plain JSON-RPC over HTTP; no Solana SDK needed for two read calls.
#[derive(Clone)]
pub struct Rpc {
    http: reqwest::Client,
    url: SecretString,
}

/// One entry of `getSignaturesForAddress`.
#[derive(Debug, Deserialize)]
pub struct SignatureInfo {
    pub signature: String,
    pub err: Option<Value>,
    #[serde(rename = "confirmationStatus")]
    pub confirmation_status: Option<String>,
}

impl Rpc {
    pub fn new(url: SecretString) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .build()?,
            url,
        })
    }

    /// Calls `method`; the URL can carry an API key, so it never reaches a log line.
    async fn call(&self, method: &str, params: Value) -> Result<Value, AppError> {
        let unavailable = |what: &str| {
            tracing::error!(method, what, "solana rpc failed");
            AppError::UpstreamUnavailable("the Solana RPC is unavailable".into())
        };
        let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        let res = self
            .http
            .post(self.url.expose_secret())
            .json(&body)
            .send()
            .await
            .map_err(|e| unavailable(&e.without_url().to_string()))?;
        if !res.status().is_success() {
            return Err(unavailable(res.status().as_str()));
        }
        let mut reply: Value = res
            .json()
            .await
            .map_err(|_| unavailable("unreadable body"))?;
        if reply.get("error").is_some() {
            return Err(unavailable("rpc error"));
        }
        Ok(reply["result"].take())
    }

    /// Newest-first signatures that touched `address` (here: a payment's reference key).
    pub async fn signatures_for(&self, address: &str) -> Result<Vec<SignatureInfo>, AppError> {
        let params = json!([address, { "limit": SIGNATURE_LIMIT, "commitment": "confirmed" }]);
        let result = self.call("getSignaturesForAddress", params).await?;
        serde_json::from_value(result).map_err(|e| {
            tracing::error!(error = %e, "unexpected getSignaturesForAddress shape");
            AppError::UpstreamUnavailable("the Solana RPC sent an unexpected response".into())
        })
    }

    /// The parsed transaction, or `None` when the node does not have it (yet).
    pub async fn transaction(&self, signature: &str) -> Result<Option<Value>, AppError> {
        let params = json!([signature, {
            "encoding": "jsonParsed",
            "commitment": "confirmed",
            "maxSupportedTransactionVersion": 1
        }]);
        Ok(Some(self.call("getTransaction", params).await?).filter(|v| !v.is_null()))
    }
}

/// What a valid plan payment looks like.
pub struct Expected<'a> {
    pub reference: &'a str,
    pub treasury: &'a str,
    pub usdc_mint: &'a str,
    pub amount_base: u64,
    /// Unix seconds; a transaction that landed later does not count.
    pub deadline: i64,
}

/// Checks a `jsonParsed` transaction: it succeeded, contains the reference key, and has a
/// top-level SPL `transferChecked` of exactly `amount_base` of the USDC mint into a token
/// account that the treasury owns. The owner comes from the transaction's own token balances,
/// so no address derivation is needed. Returns why a transaction was rejected.
pub fn check_payment(tx: &Value, exp: &Expected) -> Result<(), &'static str> {
    if !tx.pointer("/meta/err").is_some_and(Value::is_null) {
        return Err("transaction failed");
    }
    match tx["blockTime"].as_i64() {
        Some(t) if t <= exp.deadline => {}
        _ => return Err("transaction is too late or has no block time"),
    }
    let keys: Vec<&str> = tx
        .pointer("/transaction/message/accountKeys")
        .and_then(Value::as_array)
        .ok_or("no account keys")?
        .iter()
        .filter_map(|k| k["pubkey"].as_str().or_else(|| k.as_str()))
        .collect();
    if !keys.contains(&exp.reference) {
        return Err("reference key is missing");
    }
    let instructions = tx
        .pointer("/transaction/message/instructions")
        .and_then(Value::as_array)
        .ok_or("no instructions")?;
    let amount = exp.amount_base.to_string();
    let mut reason = "no USDC transfer to the treasury";
    for ix in instructions {
        let info = &ix["parsed"]["info"];
        if ix["programId"] != TOKEN_PROGRAM || ix["parsed"]["type"] != "transferChecked" {
            continue;
        }
        if info["mint"] != exp.usdc_mint {
            reason = "wrong mint";
            continue;
        }
        if info["tokenAmount"]["amount"].as_str() != Some(amount.as_str()) {
            reason = "wrong amount";
            continue;
        }
        let paid_treasury = info["destination"]
            .as_str()
            .and_then(|d| keys.iter().position(|k| *k == d))
            .is_some_and(|idx| {
                tx.pointer("/meta/postTokenBalances")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .any(|b| {
                        b["accountIndex"] == idx
                            && b["mint"] == exp.usdc_mint
                            && b["owner"] == exp.treasury
                    })
            });
        if paid_treasury {
            return Ok(());
        }
        reason = "wrong recipient";
    }
    Err(reason)
}

/// 32 random bytes as a base58 key. Solana Pay only needs a unique, valid-looking public key
/// to find the transaction later; nobody ever signs with it.
pub fn new_reference() -> Result<String, getrandom::Error> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)?;
    Ok(bs58::encode(bytes).into_string())
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub const TREASURY: &str = "TreasuryWa11etTreasuryWa11etTreasuryWa11et";
    pub const MINT: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    pub const REF: &str = "RefRefRefRefRefRefRefRefRefRefRefRefRefRef1";
    const OTHER: &str = "SomeoneElse1111111111111111111111111111111";

    /// A parsed wallet transaction paying `amount` of `mint` into a token account owned by
    /// `owner`; `refs` are the extra read-only keys (Solana Pay references).
    pub fn tx(amount: &str, mint: &str, owner: &str, refs: &[&str], block_time: i64) -> Value {
        let mut keys = vec![
            json!({"pubkey": "payer"}),
            json!({"pubkey": "src"}),
            json!({"pubkey": "dest"}),
        ];
        keys.extend(refs.iter().map(|r| json!({"pubkey": r})));
        json!({
            "blockTime": block_time,
            "meta": {"err": null, "postTokenBalances": [
                {"accountIndex": 2, "mint": mint, "owner": owner,
                 "uiTokenAmount": {"amount": amount}}]},
            "transaction": {"message": {"accountKeys": keys, "instructions": [{
                "program": "spl-token", "programId": TOKEN_PROGRAM,
                "parsed": {"type": "transferChecked", "info": {
                    "source": "src", "destination": "dest", "mint": mint,
                    "authority": "payer",
                    "tokenAmount": {"amount": amount, "decimals": 6}}}}]}}
        })
    }

    fn exp() -> Expected<'static> {
        Expected {
            reference: REF,
            treasury: TREASURY,
            usdc_mint: MINT,
            amount_base: 5_000_000,
            deadline: 2_000,
        }
    }

    #[test]
    fn accepts_a_valid_payment_and_rejects_every_wrong_variant() {
        let ok = tx("5000000", MINT, TREASURY, &[REF], 1_000);
        assert_eq!(check_payment(&ok, &exp()), Ok(()));
        let cases = [
            (tx("4999999", MINT, TREASURY, &[REF], 1_000), "wrong amount"),
            (tx("5000001", MINT, TREASURY, &[REF], 1_000), "wrong amount"),
            (tx("5000000", OTHER, TREASURY, &[REF], 1_000), "wrong mint"),
            (tx("5000000", MINT, OTHER, &[REF], 1_000), "wrong recipient"),
            (
                tx("5000000", MINT, TREASURY, &[], 1_000),
                "reference key is missing",
            ),
            (
                tx("5000000", MINT, TREASURY, &["other-ref"], 1_000),
                "reference key is missing",
            ),
            (
                tx("5000000", MINT, TREASURY, &[REF], 2_001),
                "transaction is too late or has no block time",
            ),
        ];
        for (tx, why) in cases {
            assert_eq!(check_payment(&tx, &exp()), Err(why));
        }
        let mut failed = ok.clone();
        failed["meta"]["err"] = json!({"InstructionError": [0, "Custom"]});
        assert_eq!(check_payment(&failed, &exp()), Err("transaction failed"));
        let mut no_time = ok.clone();
        no_time["blockTime"] = Value::Null;
        assert!(check_payment(&no_time, &exp()).is_err());
        // a SOL transfer or another program never counts
        let mut other_program = ok;
        other_program["transaction"]["message"]["instructions"][0]["programId"] =
            json!("11111111111111111111111111111111");
        assert_eq!(
            check_payment(&other_program, &exp()),
            Err("no USDC transfer to the treasury")
        );
    }

    #[test]
    fn references_are_unique_base58_keys() {
        let (a, b) = (new_reference().expect("rng"), new_reference().expect("rng"));
        assert_ne!(a, b);
        assert_eq!(bs58::decode(&a).into_vec().expect("base58").len(), 32);
    }
}
