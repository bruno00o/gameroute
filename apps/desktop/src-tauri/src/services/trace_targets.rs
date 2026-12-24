use crate::config::{CDN_ASNS, TRACE_FALLBACK_TARGET_LIMIT, TRACE_RETRY_WINDOW_SECS};
use crate::models::flow_kind::FlowKind;
use crate::models::hop::ProbedHop;
use crate::models::ip_period::TraceCandidate;
use crate::models::traceroute_record::TracerouteWithHops;
use crate::services::asn_resolver::get_resolver;
use chrono::{DateTime, Utc};
use std::collections::HashSet;
use std::net::IpAddr;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TraceTarget {
    pub ip: String,
    pub protocol: String,
    pub port: u16,
    pub kind: FlowKind,
}

impl TraceTarget {
    fn from_candidate(candidate: &TraceCandidate, kind: FlowKind) -> Self {
        Self {
            ip: candidate.ip.clone(),
            protocol: candidate.protocol.clone(),
            port: u16::try_from(candidate.port).unwrap_or(0),
            kind,
        }
    }
}

pub fn is_cdn(ip: &str) -> bool {
    let Ok(addr) = ip.parse::<IpAddr>() else {
        return false;
    };
    is_cdn_asn(get_resolver().and_then(|resolver| resolver.asn_number(addr)))
}

fn is_cdn_asn(asn: Option<u32>) -> bool {
    asn.is_some_and(|asn| CDN_ASNS.contains(&asn))
}

fn is_quic(protocol: &str, port: i32) -> bool {
    protocol == "UDP" && port == 443
}

pub fn is_traceable_game_server(asn: Option<u32>, protocol: &str, port: i32) -> bool {
    !is_quic(protocol, port) && !is_cdn_asn(asn)
}

pub fn select_targets(
    candidates: &[TraceCandidate],
    is_cdn: impl Fn(&str) -> bool,
) -> Vec<TraceTarget> {
    let eligible: Vec<&TraceCandidate> = candidates
        .iter()
        .filter(|c| !is_quic(&c.protocol, c.port) && !is_cdn(&c.ip))
        .collect();

    let game = eligible
        .iter()
        .filter(|c| c.is_game_server)
        .map(|c| TraceTarget::from_candidate(c, FlowKind::Game));
    let voice = eligible
        .iter()
        .filter(|c| !c.is_game_server && c.is_voice)
        .map(|c| TraceTarget::from_candidate(c, FlowKind::Voice));
    let targets: Vec<TraceTarget> = game.chain(voice).collect();

    if !targets.is_empty() {
        return targets;
    }

    let mut longest = eligible;
    longest.sort_by_key(|c| std::cmp::Reverse(c.total_secs));
    longest
        .into_iter()
        .take(TRACE_FALLBACK_TARGET_LIMIT)
        .map(|c| TraceTarget::from_candidate(c, FlowKind::Other))
        .collect()
}

pub fn select_session_targets(candidates: &[TraceCandidate]) -> Vec<TraceTarget> {
    select_targets(candidates, is_cdn)
}

pub fn retry_targets(
    ended_at: Option<&str>,
    now: DateTime<Utc>,
    candidates: &[TraceCandidate],
    traceroutes: &[TracerouteWithHops],
) -> Vec<TraceTarget> {
    let just_ended = ended_at
        .and_then(|at| DateTime::parse_from_rfc3339(at).ok())
        .is_some_and(|at| {
            now.signed_duration_since(at).num_seconds() <= TRACE_RETRY_WINDOW_SECS
        });
    if !just_ended {
        return Vec::new();
    }

    let answered: HashSet<&str> = traceroutes
        .iter()
        .filter(|trace| trace.hops.iter().any(ProbedHop::responded))
        .map(|trace| trace.target_ip.as_str())
        .collect();
    select_session_targets(candidates)
        .into_iter()
        .filter(|target| !answered.contains(target.ip.as_str()))
        .collect()
}

pub fn ignored_count(
    candidates: &[TraceCandidate],
    is_cdn: impl Fn(&str) -> bool,
) -> usize {
    candidates
        .len()
        .saturating_sub(select_targets(candidates, is_cdn).len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::session::DbHop;
    use crate::models::severity::Severity;
    use chrono::TimeZone;

    fn traced(ip: &str, rtt: Option<f64>) -> TracerouteWithHops {
        TracerouteWithHops {
            id: 1,
            session_id: 1,
            target_ip: ip.to_string(),
            started_at: "2026-10-08T20:00:00Z".to_string(),
            completed_at: Some("2026-10-08T20:00:20Z".to_string()),
            problem_hop_index: None,
            traceroute_method: None,
            hops: vec![DbHop {
                id: 1,
                traceroute_id: 1,
                hop_number: 1,
                ip: rtt.map(|_| "192.168.1.254".to_string()),
                hostname: None,
                latency_min: rtt,
                latency_avg: rtt,
                latency_max: rtt,
                packet_loss: Some(if rtt.is_some() { 0.0 } else { 100.0 }),
                is_problem_hop: false,
                source: None,
                loss_status: None,
            }],
            status: Severity::default(),
            route: None,
        }
    }

    #[test]
    fn only_traces_without_an_answer_are_retried() {
        let candidates = [
            candidate("162.249.72.1", "UDP", 7036, true, 1800),
            candidate("162.249.72.2", "UDP", 7040, true, 1800),
            candidate("162.249.72.3", "UDP", 7044, true, 1800),
        ];
        let traces = [traced("162.249.72.1", Some(0.5)), traced("162.249.72.2", None)];
        let now = Utc.with_ymd_and_hms(2026, 10, 8, 21, 0, 0).unwrap();

        let ips: Vec<String> =
            retry_targets(Some("2026-10-08T20:59:00Z"), now, &candidates, &traces)
                .into_iter()
                .map(|target| target.ip)
                .collect();
        assert_eq!(ips, vec!["162.249.72.2", "162.249.72.3"]);
    }

    #[test]
    fn traces_are_retried_only_right_after_the_session() {
        let candidates = [candidate("162.249.72.1", "UDP", 7036, true, 1800)];
        let now = Utc.with_ymd_and_hms(2026, 10, 8, 21, 0, 0).unwrap();
        let retried = |ended_at: Option<&str>| retry_targets(ended_at, now, &candidates, &[]).len();

        assert_eq!(retried(Some("2026-10-08T20:45:00Z")), 1);
        assert_eq!(retried(Some("2026-10-08T20:44:59Z")), 0);
        assert_eq!(retried(Some("2026-09-08T20:59:00Z")), 0);
        assert_eq!(retried(None), 0);
    }

    fn candidate(ip: &str, protocol: &str, port: i32, is_game_server: bool, total_secs: i64) -> TraceCandidate {
        TraceCandidate {
            ip: ip.to_string(),
            protocol: protocol.to_string(),
            port,
            is_game_server,
            is_voice: false,
            total_secs,
        }
    }

    fn voice(ip: &str, port: i32) -> TraceCandidate {
        TraceCandidate { is_voice: true, ..candidate(ip, "UDP", port, false, 3600) }
    }

    fn cloudflare(ip: &str) -> bool {
        ip.starts_with("104.18.")
    }

    #[test]
    fn keeps_only_game_servers_when_present() {
        let candidates = vec![
            candidate("104.18.41.183", "TCP", 443, false, 5000),
            candidate("3.5.1.1", "TCP", 443, false, 4000),
            candidate("162.249.72.5", "UDP", 7032, true, 1500),
        ];

        let targets = select_targets(&candidates, cloudflare);

        assert_eq!(
            targets,
            vec![TraceTarget {
                ip: "162.249.72.5".into(),
                protocol: "UDP".into(),
                port: 7032,
                kind: FlowKind::Game
            }]
        );
    }

    #[test]
    fn counts_the_connections_that_are_not_traced() {
        let candidates = vec![
            candidate("104.18.41.183", "TCP", 443, false, 5000),
            candidate("3.5.1.1", "UDP", 443, false, 4000),
            candidate("162.249.72.5", "UDP", 7032, true, 1500),
            voice("20.157.94.82", 27020),
        ];

        assert_eq!(ignored_count(&candidates, cloudflare), 2);
        assert_eq!(ignored_count(&[], cloudflare), 0);
    }

    #[test]
    fn traces_voice_after_game_servers() {
        let candidates = vec![
            voice("20.157.94.82", 27020),
            candidate("162.249.72.5", "UDP", 7032, true, 1500),
            candidate("3.5.1.1", "TCP", 443, false, 4000),
        ];

        let targets = select_targets(&candidates, cloudflare);

        let kinds: Vec<(&str, FlowKind)> = targets.iter().map(|t| (t.ip.as_str(), t.kind)).collect();
        assert_eq!(
            kinds,
            vec![("162.249.72.5", FlowKind::Game), ("20.157.94.82", FlowKind::Voice)]
        );
    }

    #[test]
    fn drops_cdn_and_quic_game_server_flags() {
        let candidates = vec![
            candidate("104.18.41.183", "UDP", 7000, true, 900),
            candidate("142.250.1.1", "UDP", 443, true, 900),
            candidate("185.40.64.1", "UDP", 7334, true, 600),
        ];

        let targets = select_targets(&candidates, cloudflare);

        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].ip, "185.40.64.1");
    }

    #[test]
    fn falls_back_to_longest_non_cdn_connections() {
        let candidates: Vec<TraceCandidate> = (0..8)
            .map(|i| candidate(&format!("20.0.0.{i}"), "TCP", 443, false, i * 100))
            .chain(std::iter::once(candidate("104.18.0.1", "TCP", 443, false, 99_999)))
            .collect();

        let targets = select_targets(&candidates, cloudflare);

        let ips: Vec<&str> = targets.iter().map(|t| t.ip.as_str()).collect();
        assert_eq!(ips, vec!["20.0.0.7", "20.0.0.6", "20.0.0.5", "20.0.0.4", "20.0.0.3"]);
        assert!(targets.iter().all(|t| t.kind == FlowKind::Other));
    }

    #[test]
    fn empty_candidates_give_no_targets() {
        assert!(select_targets(&[], cloudflare).is_empty());
    }

    #[test]
    fn out_of_range_port_maps_to_zero() {
        let target = TraceTarget::from_candidate(&candidate("1.2.3.4", "UDP", 70_000, true, 1), FlowKind::Game);
        assert_eq!(target.port, 0);
    }
}
