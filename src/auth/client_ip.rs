//! Who is calling: the client IP behind a proxy, and a log-safe tag for it.

use std::net::{IpAddr, SocketAddr};

use axum::http::{HeaderMap, HeaderName};
use sha2::{Digest, Sha256};

/// Parses `1.2.3.4`, `1.2.3.4:5678`, `::1` or `[::1]:5678`.
fn parse_ip(s: &str) -> Option<IpAddr> {
    let s = s.trim();
    s.parse::<IpAddr>()
        .ok()
        .or_else(|| s.parse::<SocketAddr>().ok().map(|a| a.ip()))
        .or_else(|| s.strip_prefix('[')?.strip_suffix(']')?.parse().ok())
}

/// The caller's IP. Without `header` (local dev) it is the socket peer. Otherwise it comes
/// from that header, which the deployment must make trustworthy:
/// - `Fly-Client-IP` and the like carry a single value set by the platform: used as is.
/// - `X-Forwarded-For` is a list each proxy appends to, so the left side is whatever the client
///   sent. Only the **right-most** entry, added by our own proxy, is trusted.
///
/// A missing or malformed header falls back to the socket peer (behind a proxy that is the
/// proxy itself, so everyone shares one bucket: fail closed, not open).
pub fn client_ip(headers: &HeaderMap, peer: SocketAddr, header: Option<&HeaderName>) -> IpAddr {
    let from_header = header.and_then(|name| {
        if name == "x-forwarded-for" {
            // Several header lines count as one list; the last entry of the last line wins.
            let last_line = headers.get_all(name).iter().next_back()?.to_str().ok()?;
            parse_ip(last_line.rsplit(',').next()?)
        } else {
            parse_ip(headers.get(name)?.to_str().ok()?)
        }
    });
    from_header.unwrap_or_else(|| peer.ip())
}

/// Rate-limit bucket of an IP: IPv4 exactly, IPv6 by its /64, because one subscriber usually
/// holds a whole /64 and could otherwise rotate through addresses.
pub fn bucket(ip: IpAddr) -> String {
    match ip {
        IpAddr::V4(v4) => v4.to_string(),
        IpAddr::V6(v6) => {
            let s = v6.segments();
            format!("{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3])
        }
    }
}

/// Short, stable-per-process tag for logs: sha256 of a random per-process salt and the IP
/// bucket. The raw IP never reaches a log line, and tags cannot be linked across restarts.
pub fn anon_tag(salt: &str, ip: IpAddr) -> String {
    let digest = Sha256::digest(format!("{salt}|{}", bucket(ip)));
    digest.iter().take(6).map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.append(
                HeaderName::from_bytes(k.as_bytes()).expect("name"),
                v.parse().expect("value"),
            );
        }
        h
    }

    fn peer() -> SocketAddr {
        "10.0.0.1:4000".parse().expect("peer")
    }

    fn ip(s: &str) -> IpAddr {
        s.parse().expect("ip")
    }

    #[test]
    fn socket_peer_without_a_configured_header() {
        let h = headers(&[("x-forwarded-for", "9.9.9.9"), ("fly-client-ip", "8.8.8.8")]);
        assert_eq!(client_ip(&h, peer(), None), ip("10.0.0.1"));
    }

    #[test]
    fn forwarded_for_uses_the_right_most_entry() {
        let xff = HeaderName::from_static("x-forwarded-for");
        let pick = |h: &HeaderMap| client_ip(h, peer(), Some(&xff));
        // the client forges the left side, our proxy appended the real address on the right
        assert_eq!(
            pick(&headers(&[("x-forwarded-for", "1.1.1.1, 2.2.2.2, 203.0.113.7")])),
            ip("203.0.113.7")
        );
        assert_eq!(pick(&headers(&[("x-forwarded-for", "203.0.113.7")])), ip("203.0.113.7"));
        // several lines are one list
        let two = headers(&[
            ("x-forwarded-for", "1.1.1.1"),
            ("x-forwarded-for", "5.5.5.5, 203.0.113.8"),
        ]);
        assert_eq!(pick(&two), ip("203.0.113.8"));
        // ports and IPv6
        assert_eq!(
            pick(&headers(&[("x-forwarded-for", "1.1.1.1, 203.0.113.9:5555")])),
            ip("203.0.113.9")
        );
        assert_eq!(
            pick(&headers(&[("x-forwarded-for", "1.1.1.1, [2001:db8::1]:80")])),
            ip("2001:db8::1")
        );
        assert_eq!(
            pick(&headers(&[("x-forwarded-for", "1.1.1.1, 2001:db8::2")])),
            ip("2001:db8::2")
        );
        // missing, empty or garbage: back to the peer
        assert_eq!(pick(&HeaderMap::new()), ip("10.0.0.1"));
        assert_eq!(pick(&headers(&[("x-forwarded-for", "1.1.1.1,")])), ip("10.0.0.1"));
        assert_eq!(
            pick(&headers(&[("x-forwarded-for", "1.1.1.1, not-an-ip")])),
            ip("10.0.0.1")
        );
    }

    #[test]
    fn single_value_header_is_used_as_is() {
        let fly = HeaderName::from_static("fly-client-ip");
        let h = headers(&[("fly-client-ip", " 203.0.113.5 "), ("x-forwarded-for", "9.9.9.9")]);
        assert_eq!(client_ip(&h, peer(), Some(&fly)), ip("203.0.113.5"));
        assert_eq!(client_ip(&HeaderMap::new(), peer(), Some(&fly)), ip("10.0.0.1"));
    }

    #[test]
    fn buckets_and_tags() {
        assert_eq!(bucket(ip("203.0.113.5")), "203.0.113.5");
        assert_eq!(bucket(ip("2001:db8:1:2:aaaa::1")), bucket(ip("2001:db8:1:2:bbbb::2")));
        assert_ne!(bucket(ip("2001:db8:1:2::1")), bucket(ip("2001:db8:1:3::1")));

        let tag = anon_tag("salt", ip("203.0.113.5"));
        assert_eq!(tag.len(), 12);
        assert!(!tag.contains("203"), "no raw ip");
        assert_eq!(tag, anon_tag("salt", ip("203.0.113.5")));
        assert_ne!(tag, anon_tag("other", ip("203.0.113.5")));
        assert_ne!(tag, anon_tag("salt", ip("203.0.113.6")));
    }
}
