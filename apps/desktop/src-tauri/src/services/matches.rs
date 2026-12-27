use crate::config::{GAME_LOG_SLACK_SECS, GAME_PING_MATCH_GRACE_SECS, LIVE_STATUS_MIN_PROBES};
use crate::db::game_pings::GamePingRepository;
use crate::db::ip_periods::IpPeriodRepository;
use crate::db::live_probes::{LiveProbeRepository, MatchProbes};
use crate::db::match_incidents::MatchIncidentRepository;
use crate::db::traceroutes::TracerouteRepository;
use crate::db::{get_live_probe_repository, get_match_incident_repository, DbError};
use crate::models::flow_kind::FlowKind;
use crate::models::game_ping::GamePingSample;
use crate::models::hop::ProbedHop;
use crate::models::insights::{IncidentCause, PingSource};
use crate::models::ip_period::{FlowPeriod, IpPeriod};
use crate::models::live_status::{FaultZone, MatchIncident};
use crate::models::session::{
    FlowOperator, GameMeasure, MatchSummary, MatchTrouble, MeasuredFlow, RegionPing, RegionPings,
    SessionMatch, TraceMeasure,
};
use crate::models::severity::Severity;
use crate::models::traceroute_record::TracerouteWithHops;
use crate::services::operators::short_operator_name;
use crate::services::severity::{measured_hop, rank, route_status};
use crate::services::trace_targets::is_traceable_game_server;
use crate::services::traceroute::persistent_loss_onset;
use crate::services::usual::assess;
use chrono::{DateTime, Duration, FixedOffset, Utc};
use std::collections::HashMap;
use std::sync::Arc;

pub struct MatchedSession {
    pub matches: Vec<SessionMatch>,
    pub traces: Vec<TracerouteWithHops>,
}

#[derive(Clone, Default)]
pub struct LiveRecords {
    pub incidents: Option<Arc<MatchIncidentRepository>>,
    pub probes: Option<Arc<LiveProbeRepository>>,
}

impl LiveRecords {
    pub fn stored() -> Self {
        Self {
            incidents: get_match_incident_repository(),
            probes: get_live_probe_repository(),
        }
    }

    async fn incidents_for(
        &self,
        session_ids: &[i64],
    ) -> Result<HashMap<i64, Vec<MatchIncident>>, DbError> {
        let mut found: HashMap<i64, Vec<MatchIncident>> = HashMap::new();
        if let Some(incidents) = &self.incidents {
            for incident in incidents.get_confirmed(session_ids).await? {
                found.entry(incident.session_id).or_default().push(incident);
            }
        }
        Ok(found)
    }

    async fn losses_for(&self, session_ids: &[i64]) -> Result<HashMap<i64, f64>, DbError> {
        let Some(probes) = &self.probes else {
            return Ok(HashMap::new());
        };
        Ok(probes
            .get_match_probes(session_ids)
            .await?
            .iter()
            .filter_map(|probes| Some((probes.period_id, live_loss_pct(probes)?)))
            .collect())
    }
}

fn live_loss_pct(probes: &MatchProbes) -> Option<f64> {
    let watched = probes.received > 0 && probes.sent >= i64::from(LIVE_STATUS_MIN_PROBES);
    watched.then(|| round((probes.sent - probes.received) as f64 * 100.0 / probes.sent as f64))
}

pub async fn matched_sessions(
    periods: &IpPeriodRepository,
    traceroutes: &TracerouteRepository,
    game_pings: Option<&GamePingRepository>,
    live: &LiveRecords,
    session_ids: &[i64],
) -> Result<HashMap<i64, MatchedSession>, DbError> {
    if session_ids.is_empty() {
        return Ok(HashMap::new());
    }

    let mut flows: HashMap<i64, Vec<FlowPeriod>> = HashMap::new();
    for flow in periods.get_flow_periods_for_sessions(session_ids).await? {
        flows.entry(flow.period.session_id).or_default().push(flow);
    }
    let mut traces: HashMap<i64, Vec<TracerouteWithHops>> = HashMap::new();
    for trace in traceroutes
        .get_flow_traceroutes_for_sessions(session_ids)
        .await?
    {
        traces.entry(trace.session_id).or_default().push(trace);
    }
    let mut pings: HashMap<i64, Vec<GamePingSample>> = HashMap::new();
    if let Some(game_pings) = game_pings {
        for sample in game_pings.get_samples_for_sessions(session_ids).await? {
            pings.entry(sample.session_id).or_default().push(sample);
        }
    }

    let mut incidents = live.incidents_for(session_ids).await?;
    let losses = live.losses_for(session_ids).await?;

    Ok(session_ids
        .iter()
        .map(|&id| {
            let traces = traces.remove(&id).unwrap_or_default();
            let measures = Measures {
                traces: &traces,
                pings: &pings.remove(&id).unwrap_or_default(),
                incidents: &incidents.remove(&id).unwrap_or_default(),
                losses: &losses,
            };
            let matches = build_matches(flows.remove(&id).unwrap_or_default(), &measures);
            (id, MatchedSession { matches, traces })
        })
        .collect())
}

#[derive(Debug, Clone, PartialEq)]
pub struct SessionOutcome {
    pub measured: u32,
    pub pending: u32,
    pub status: Severity,
    pub trouble: Option<MatchTrouble>,
}

pub fn outcome(matches: &[SessionMatch]) -> Option<SessionOutcome> {
    let status = matches
        .iter()
        .map(|game| game.flow.status)
        .max_by_key(|status| rank(*status))?;
    let pending = matches
        .iter()
        .filter(|game| game.flow.status == Severity::Unmeasured)
        .count();
    Some(SessionOutcome {
        measured: (matches.len() - pending) as u32,
        pending: pending as u32,
        status,
        trouble: trouble(matches),
    })
}

pub fn summarize(matches: &[SessionMatch]) -> MatchSummary {
    let measured: Vec<&MeasuredFlow> = matches
        .iter()
        .map(|game| &game.flow)
        .filter(|flow| flow.ping_ms().is_some())
        .collect();
    let pings: Vec<f64> = measured.iter().filter_map(|flow| flow.ping_ms()).collect();

    MatchSummary {
        match_count: matches.len() as u32,
        measured_count: matches
            .iter()
            .filter(|game| game.flow.status != Severity::Unmeasured)
            .count() as u32,
        median_ping_ms: median(pings),
        median_ping_at_least: measured.iter().any(|flow| flow.ping_at_least()),
        median_ping_by_game: !measured.is_empty()
            && measured.iter().all(|flow| flow.game.is_some()),
        status: matches
            .iter()
            .map(|game| game.flow.status)
            .max_by_key(|status| rank(*status)),
        trouble: trouble(matches),
    }
}

fn rating_incident(flow: &MeasuredFlow) -> Option<&MatchIncident> {
    worst_incident(&flow.incidents).filter(|incident| incident.status == flow.status)
}

fn measured_cause(flow: &MeasuredFlow) -> Option<IncidentCause> {
    let usual = match (&flow.game, &flow.trace) {
        (Some(game), _) => game.usual.as_ref(),
        (None, trace) => trace.as_ref()?.usual.as_ref(),
    };
    assess(
        flow.ping_ms()?,
        usual.and_then(|usual| usual.median_ms),
        flow.rated_loss_pct(),
    )
    .1
}

fn trouble_place(flow: &MeasuredFlow) -> Option<(FaultZone, Option<String>)> {
    let incident = rating_incident(flow)?;
    let zone = incident.zone.filter(|zone| *zone != FaultZone::Unlocated)?;
    Some((zone, incident.operator.as_deref().and_then(short_operator_name)))
}

fn trouble(matches: &[SessionMatch]) -> Option<MatchTrouble> {
    let troubled: Vec<&MeasuredFlow> = matches
        .iter()
        .map(|game| &game.flow)
        .filter(|flow| rank(flow.status) > rank(Severity::Ok))
        .collect();
    let worst = troubled.iter().rev().max_by_key(|flow| rank(flow.status))?;
    let incident = rating_incident(worst);
    let place = trouble_place(worst);
    Some(MatchTrouble {
        affected: troubled.len() as u32,
        single_place: troubled.iter().all(|flow| trouble_place(flow) == place),
        cause: match incident {
            Some(incident) => incident.cause,
            None => measured_cause(worst),
        },
        zone: incident.and_then(|incident| incident.zone),
        operator: incident.and_then(|incident| incident.operator.clone()),
    })
}

pub fn worst_incident(incidents: &[MatchIncident]) -> Option<&MatchIncident> {
    incidents
        .iter()
        .rev()
        .max_by_key(|incident| rank(incident.status))
}

pub fn with_incidents(status: Severity, incidents: &[MatchIncident]) -> Severity {
    worst_incident(incidents)
        .map(|incident| incident.status)
        .filter(|worst| rank(*worst) > rank(status))
        .unwrap_or(status)
}

pub fn incident_span(
    incident: &MatchIncident,
    match_end: DateTime<Utc>,
) -> Option<(DateTime<Utc>, DateTime<Utc>)> {
    let from = utc(&incident.started_at)?;
    let to = incident
        .ended_at
        .as_deref()
        .and_then(utc)
        .unwrap_or(match_end)
        .max(from + Duration::seconds(1));
    Some((from, to))
}

pub fn match_incidents(
    period: &IpPeriod,
    incidents: &[MatchIncident],
    from: DateTime<Utc>,
    to: DateTime<Utc>,
) -> Vec<MatchIncident> {
    incidents
        .iter()
        .filter(|incident| incident.server_ip == period.ip && incident.server_port == period.port)
        .filter(|incident| {
            incident_span(incident, to).is_some_and(|(start, end)| start < to && end > from)
        })
        .map(|incident| MatchIncident {
            ended_at: incident
                .ended_at
                .clone()
                .or_else(|| Some(period.ended_at.clone())),
            ..incident.clone()
        })
        .collect()
}

pub fn median(mut values: Vec<f64>) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(f64::total_cmp);
    let mid = values.len() / 2;
    Some(if values.len().is_multiple_of(2) {
        (values[mid - 1] + values[mid]) / 2.0
    } else {
        values[mid]
    })
}

struct Measures<'a> {
    traces: &'a [TracerouteWithHops],
    pings: &'a [GamePingSample],
    incidents: &'a [MatchIncident],
    losses: &'a HashMap<i64, f64>,
}

fn build_matches(flows: Vec<FlowPeriod>, measures: &Measures) -> Vec<SessionMatch> {
    let (voice, games): (Vec<FlowPeriod>, Vec<FlowPeriod>) = flows
        .into_iter()
        .partition(|flow| flow.period.flow_kind.as_deref() == Some(FlowKind::Voice.as_str()));
    let voice_measures = Measures {
        pings: &[],
        incidents: &[],
        ..*measures
    };
    let voice: Vec<MeasuredFlow> = voice
        .into_iter()
        .map(|flow| measure(flow, &voice_measures))
        .collect();

    games
        .into_iter()
        .filter(is_match)
        .map(|flow| measure(flow, measures))
        .zip(1u32..)
        .map(|(flow, number)| SessionMatch {
            number,
            voice: linked_voice(&flow, &voice),
            flow,
        })
        .collect()
}

pub fn asn_number(flow: &FlowPeriod) -> Option<u32> {
    flow.asn.as_deref()?.strip_prefix("AS")?.parse().ok()
}

pub fn is_match(flow: &FlowPeriod) -> bool {
    let period = &flow.period;
    period.is_game_server
        && period
            .flow_kind
            .as_deref()
            .is_none_or(|kind| kind == FlowKind::Game.as_str())
        && is_traceable_game_server(asn_number(flow), &period.protocol, period.port)
}

fn operator(flow: &FlowPeriod) -> Option<FlowOperator> {
    let operator = FlowOperator {
        asn: asn_number(flow),
        name: flow.operator_name.clone(),
        city: flow.city.clone(),
        country: flow.country.clone(),
    };
    (operator != FlowOperator::default()).then_some(operator)
}

fn parse(timestamp: &str) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(timestamp).ok()
}

fn seconds_between(from: &str, to: &str) -> i64 {
    parse(from)
        .zip(parse(to))
        .map_or(0, |(from, to)| (to - from).num_seconds())
}

fn utc(timestamp: &str) -> Option<DateTime<Utc>> {
    parse(timestamp).map(|at| at.with_timezone(&Utc))
}

fn round(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

pub fn game_samples_at<'a>(
    period: &IpPeriod,
    pings: &'a [GamePingSample],
) -> Vec<&'a GamePingSample> {
    let grace = Duration::seconds(GAME_PING_MATCH_GRACE_SECS);
    let (Some(from), Some(to)) = (utc(&period.started_at), utc(&period.ended_at)) else {
        return Vec::new();
    };
    let (from, to) = (from - grace, to + grace);
    pings
        .iter()
        .filter(|sample| sample.source == PingSource::Game && sample.rtt_ms.is_some())
        .filter(|sample| sample.has_peer(&period.ip, period.port))
        .filter(|sample| sample.at().is_some_and(|at| from <= at && at <= to))
        .collect()
}

pub fn reported_at_server(period: &IpPeriod, pings: &[GamePingSample]) -> Option<GameMeasure> {
    let timed = game_samples_at(period, pings);
    let first = timed.first()?;
    let sent: i64 = timed.iter().filter_map(|sample| sample.packets_sent).sum();
    let lost: i64 = timed.iter().filter_map(|sample| sample.packets_lost).sum();
    Some(GameMeasure {
        measured_at: first.measured_at.clone(),
        sample_count: timed.len() as u32,
        ping_ms: round(median(
            timed.iter().filter_map(|sample| sample.rtt_ms).collect(),
        )?),
        jitter_ms: median(timed.iter().filter_map(|sample| sample.jitter_ms).collect()).map(round),
        loss_pct: (sent > 0).then(|| round(lost as f64 * 100.0 / sent as f64)),
        packets_lost: lost,
        usual: None,
    })
}

fn region_pings_before(period: &IpPeriod, pings: &[GamePingSample]) -> Option<RegionPings> {
    let before = utc(&period.started_at)? + Duration::seconds(GAME_LOG_SLACK_SECS);
    let regions: Vec<&GamePingSample> = pings
        .iter()
        .filter(|sample| sample.source == PingSource::GameRegion)
        .filter(|sample| sample.at().is_some_and(|at| at <= before))
        .collect();
    let latest = regions.iter().filter_map(|sample| sample.at()).max()?;
    let snapshot: Vec<&GamePingSample> = regions
        .into_iter()
        .filter(|sample| sample.at() == Some(latest))
        .collect();
    let mut pings: Vec<RegionPing> = snapshot
        .iter()
        .filter_map(|sample| {
            Some(RegionPing {
                region: sample.region.clone()?,
                ping_ms: sample.rtt_ms?,
            })
        })
        .collect();
    pings.sort_by(|a, b| a.ping_ms.total_cmp(&b.ping_ms));
    Some(RegionPings {
        measured_at: snapshot.first()?.measured_at.clone(),
        pings,
    })
}

fn measure(flow: FlowPeriod, measures: &Measures) -> MeasuredFlow {
    let operator = operator(&flow);
    let period = flow.period;
    let trace = measures
        .traces
        .iter()
        .find(|trace| trace.target_ip == period.ip);
    let incidents = match (utc(&period.started_at), utc(&period.ended_at)) {
        (Some(from), Some(to)) => match_incidents(&period, measures.incidents, from, to),
        _ => Vec::new(),
    };

    let mut flow = MeasuredFlow {
        period_id: period.id,
        duration_secs: seconds_between(&period.started_at, &period.ended_at),
        trace: trace.map(|trace| trace_measure(trace, &period.started_at)),
        game: reported_at_server(&period, measures.pings),
        region_pings: region_pings_before(&period, measures.pings),
        access: None,
        region_estimate: None,
        live_loss_pct: measures.losses.get(&period.id).copied(),
        incidents,
        status: Severity::Unmeasured,
        ip: period.ip,
        protocol: period.protocol,
        port: period.port,
        started_at: period.started_at,
        ended_at: period.ended_at,
        packet_count: period.packet_count,
        operator,
    };
    let status = match &flow.game {
        Some(game) => assess(game.ping_ms, None, flow.rated_loss_pct()).0,
        None => trace.map_or(Severity::Unmeasured, |trace| {
            route_status(&trace.hops, &trace.target_ip)
        }),
    };
    flow.status = with_incidents(status, &flow.incidents);
    flow
}

fn trace_measure(trace: &TracerouteWithHops, flow_started_at: &str) -> TraceMeasure {
    let hop = measured_hop(&trace.hops, &trace.target_ip);
    let loss_persists = persistent_loss_onset(&trace.hops, &trace.target_ip).is_some();

    TraceMeasure {
        traceroute_id: trace.id,
        started_at: trace.started_at.clone(),
        completed_at: trace.completed_at.clone(),
        offset_secs: seconds_between(flow_started_at, &trace.started_at),
        measured_hop: hop.map(|hop| hop.hop_number),
        at_destination: hop.is_some_and(|hop| hop.ip() == Some(trace.target_ip.as_str())),
        ping_ms: hop.and_then(ProbedHop::rtt_avg),
        loss_pct: hop.map(|hop| if loss_persists { hop.loss_pct() } else { 0.0 }),
        jitter_ms: hop
            .and_then(ProbedHop::rtt_range)
            .map(|(min, max)| max - min),
        usual: None,
    }
}

fn overlap_ratio(a: &MeasuredFlow, b: &MeasuredFlow) -> f64 {
    let span = |flow: &MeasuredFlow| parse(&flow.started_at).zip(parse(&flow.ended_at));
    let Some(((a_start, a_end), (b_start, b_end))) = span(a).zip(span(b)) else {
        return 0.0;
    };
    let shared = (a_end.min(b_end) - a_start.max(b_start)).num_milliseconds();
    let covered = (a_end.max(b_end) - a_start.min(b_start)).num_milliseconds();
    if shared <= 0 || covered <= 0 {
        return 0.0;
    }
    shared as f64 / covered as f64
}

fn linked_voice(game: &MeasuredFlow, voice: &[MeasuredFlow]) -> Option<MeasuredFlow> {
    voice
        .iter()
        .map(|flow| (overlap_ratio(game, flow), flow))
        .filter(|(ratio, _)| *ratio > 0.0)
        .max_by(|a, b| a.0.total_cmp(&b.0))
        .map(|(_, flow)| flow.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::create_test_pool;
    use crate::db::hops::HopRepository;
    use crate::db::ip_metadata::IpMetadataRepository;
    use crate::models::ip_metadata::IpMetadataData;
    use crate::models::ip_period::IpPeriodData;
    use crate::models::session::HopData;
    use crate::models::TracerouteData;
    use crate::services::route_model::attach_routes;
    use crate::services::severity::assess_traceroute;
    use chrono::{SecondsFormat, TimeZone, Utc};
    use sqlx::SqlitePool;

    const RIOT: &str = "162.249.72.5";
    const RIOT_PARIS: &str = "185.40.64.1";
    const TEAM_VOICE: &str = "20.47.65.180";

    async fn session_matches(
        periods: &IpPeriodRepository,
        traceroutes: &TracerouteRepository,
        id: i64,
    ) -> Result<Vec<SessionMatch>, DbError> {
        Ok(matched_sessions(periods, traceroutes, None, &LiveRecords::default(), &[id])
            .await?
            .remove(&id)
            .map(|session| session.matches)
            .unwrap_or_default())
    }

    async fn session_summaries(
        periods: &IpPeriodRepository,
        traceroutes: &TracerouteRepository,
        ids: &[i64],
    ) -> Result<HashMap<i64, MatchSummary>, DbError> {
        Ok(matched_sessions(periods, traceroutes, None, &LiveRecords::default(), ids)
            .await?
            .into_iter()
            .map(|(id, session)| (id, summarize(&session.matches)))
            .collect())
    }
    const PARTY_VOICE: &str = "20.157.75.86";

    struct Session {
        pool: SqlitePool,
        periods: IpPeriodRepository,
        traces: TracerouteRepository,
    }

    impl Session {
        async fn new() -> Self {
            let pool = create_test_pool().await;
            sqlx::query(
                "INSERT INTO sessions (id, game_name, started_at) VALUES (1, 'VALORANT', '2026-09-13T14:00:00Z')",
            )
            .execute(&pool)
            .await
            .unwrap();
            Self {
                periods: IpPeriodRepository::new(pool.clone()),
                traces: TracerouteRepository::new(pool.clone()),
                pool,
            }
        }

        async fn period(&self, ip: &str, port: i32, (from, to): (i64, i64), kind: FlowKind) -> i64 {
            let mut data =
                IpPeriodData::new(1, ip.to_string(), "UDP".to_string(), port, at(from), 100);
            data.ended_at = at(to);
            let id = self.periods.insert_period(&data).await.unwrap();
            self.periods.set_flow_kind(id, kind).await.unwrap();
            id
        }

        async fn feed(&self, ip: &str, protocol: &str, port: i32, (from, to): (i64, i64)) {
            for sec in (from..=to).step_by(5) {
                self.periods
                    .upsert_ip_activity(1, ip, protocol, port, &at(sec), Some(380))
                    .await
                    .unwrap();
            }
        }

        async fn trace(&self, ip: &str, started: i64, hops: &[HopData]) -> i64 {
            let id = self
                .traces
                .insert_traceroute(&TracerouteData::new(1, ip.to_string(), at(started)))
                .await
                .unwrap();
            self.traces
                .update_traceroute_completed(id, &at(started + 30), None, Some("ICMP (tracert)"))
                .await
                .unwrap();
            HopRepository::new(self.pool.clone())
                .insert_hops_batch(id, hops)
                .await
                .unwrap();
            id
        }

        async fn operator(&self, ip: &str, asn: &str, name: &str) {
            IpMetadataRepository::new(self.pool.clone())
                .upsert_metadata(&IpMetadataData {
                    ip: ip.to_string(),
                    asn: Some(asn.to_string()),
                    isp: Some(name.to_string()),
                    org: Some(name.to_string()),
                    country: Some("France".to_string()),
                    city: None,
                    lat: None,
                    lon: None,
                    resolved_at: at(0),
                })
                .await
                .unwrap();
        }

        async fn report(&self, samples: Vec<GamePingSample>) {
            GamePingRepository::new(self.pool.clone())
                .insert_samples(&samples)
                .await
                .unwrap();
        }

        async fn matches(&self) -> Vec<SessionMatch> {
            let pings = GamePingRepository::new(self.pool.clone());
            matched_sessions(&self.periods, &self.traces, Some(&pings), &LiveRecords::default(), &[1])
                .await
                .unwrap()
                .remove(&1)
                .map(|session| session.matches)
                .unwrap_or_default()
        }
    }

    fn at(sec: i64) -> String {
        (Utc.with_ymd_and_hms(2026, 9, 13, 14, 0, 0).unwrap() + chrono::Duration::seconds(sec))
            .to_rfc3339_opts(SecondsFormat::Secs, true)
    }

    fn reported(ip: &str, port: i32, sec: i64, rtt_ms: f64, lost: i64) -> GamePingSample {
        let mut sample = GamePingSample::new(PingSource::Game, utc(&at(sec)).unwrap());
        sample.session_id = 1;
        sample.peer_ip = Some(ip.to_string());
        sample.peer_port = Some(port);
        sample.rtt_ms = Some(rtt_ms);
        sample.jitter_ms = Some(2.0);
        sample.packets_lost = Some(lost);
        sample.packets_sent = Some(400);
        sample
    }

    fn region(sec: i64, name: &str, rtt_ms: f64) -> GamePingSample {
        let mut sample = GamePingSample::new(PingSource::GameRegion, utc(&at(sec)).unwrap());
        sample.session_id = 1;
        sample.region = Some(name.to_string());
        sample.rtt_ms = Some(rtt_ms);
        sample
    }

    fn burst(ip: &str, port: i32, sec: i64, lost: i64) -> GamePingSample {
        GamePingSample {
            rtt_ms: None,
            jitter_ms: None,
            packets_sent: None,
            ..reported(ip, port, sec, 0.0, lost)
        }
    }

    #[tokio::test]
    async fn the_ping_reported_by_the_game_becomes_the_match_ping() {
        let session = Session::new().await;
        session.period(RIOT, 7318, (0, 1800), FlowKind::Game).await;
        session
            .period(RIOT, 7220, (1900, 3700), FlowKind::Game)
            .await;
        session.trace(RIOT, 40, &route_to_silent_riot()).await;
        session
            .report(vec![
                reported(RIOT, 7318, 10, 13.8, 0),
                reported(RIOT, 7318, 20, 14.6, 2),
                reported(RIOT, 7318, 30, 14.4, 0),
                reported(RIOT, 7318, 2500, 40.0, 0),
                reported(RIOT, 7999, 40, 90.0, 0),
                reported("162.249.72.9", 7318, 50, 90.0, 0),
            ])
            .await;

        let matches = session.matches().await;

        let first = &matches[0].flow;
        assert_eq!(
            first.game,
            Some(GameMeasure {
                measured_at: "2026-09-13T14:00:10.000Z".to_string(),
                sample_count: 3,
                ping_ms: 14.4,
                jitter_ms: Some(2.0),
                loss_pct: Some(0.2),
                packets_lost: 2,
                usual: None,
            })
        );
        assert_eq!(first.trace.as_ref().unwrap().ping_ms, Some(17.6));
        assert_eq!(first.ping_ms(), Some(14.4));
        assert!(!first.ping_at_least());
        assert_eq!(first.status, Severity::Ok);

        let second = &matches[1].flow;
        assert!(second.game.is_none());
        assert_eq!(second.ping_ms(), Some(17.6));
        assert!(second.ping_at_least());

        let summary = summarize(&matches);
        assert_eq!(summary.median_ping_ms, Some(16.0));
        assert!(summary.median_ping_at_least);
        assert!(!summary.median_ping_by_game);
        assert!(summarize(&matches[..1]).median_ping_by_game);
    }

    #[tokio::test]
    async fn game_loss_rates_the_match_like_trace_loss() {
        let session = Session::new().await;
        session.period(RIOT, 7318, (0, 1800), FlowKind::Game).await;
        session
            .report(vec![
                reported(RIOT, 7318, 10, 13.8, 0),
                reported(RIOT, 7318, 20, 13.1, 40),
            ])
            .await;

        let game = &session.matches().await[0].flow;

        assert_eq!(game.loss_pct(), Some(5.0));
        assert_eq!(game.status, Severity::Critical);
    }

    #[tokio::test]
    async fn region_pings_measured_before_the_match_are_only_context() {
        let session = Session::new().await;
        session
            .period(RIOT_PARIS, 7164, (600, 2400), FlowKind::Game)
            .await;
        session
            .period(RIOT_PARIS, 7251, (3000, 4800), FlowKind::Game)
            .await;
        session
            .period("162.249.72.1", 7097, (5000, 6800), FlowKind::Game)
            .await;
        session
            .trace(
                RIOT_PARIS,
                620,
                &[hop(1, "192.168.1.254", (0.4, 0.6, 0.9), 0.0), silent(2)],
            )
            .await;
        session
            .trace("162.249.72.1", 5030, &route_to("162.249.72.1", 31.0, 0.0))
            .await;
        session
            .period("162.249.72.9", 7034, (7000, 8800), FlowKind::Game)
            .await;
        session
            .trace(
                "162.249.72.9",
                7030,
                &[
                    hop(1, "192.168.1.254", (0.4, 0.6, 0.9), 0.0),
                    hop(2, "77.136.10.6", (59.0, 60.0, 61.0), 0.0),
                    silent(3),
                ],
            )
            .await;
        session
            .report(vec![
                region(30, "Paris", 4.0),
                region(30, "Frankfurt", 13.0),
                region(2900, "Paris", 6.0),
                region(2900, "London", 5.0),
                region(3100, "Paris", 40.0),
                burst(RIOT_PARIS, 7251, 3500, 15),
                burst(RIOT_PARIS, 7251, 3600, 3),
            ])
            .await;

        let matches = session.matches().await;

        let regions = |flow: &MeasuredFlow| -> Vec<(String, f64)> {
            flow.region_pings
                .as_ref()
                .unwrap()
                .pings
                .iter()
                .map(|ping| (ping.region.clone(), ping.ping_ms))
                .collect()
        };
        assert!(matches.iter().all(|game| game.flow.game.is_none()));

        let first = &matches[0].flow;
        assert_eq!(
            regions(first),
            vec![("Paris".to_string(), 4.0), ("Frankfurt".to_string(), 13.0)]
        );
        assert_eq!(first.ping_ms(), Some(0.6));
        assert!(first.ping_at_least());

        let second = &matches[1].flow;
        assert_eq!(
            regions(second),
            vec![("London".to_string(), 5.0), ("Paris".to_string(), 6.0)]
        );
        assert_eq!(
            second.region_pings.as_ref().unwrap().measured_at,
            "2026-09-13T14:48:20.000Z"
        );
        assert!(second.ping_at_least());

        assert_eq!(matches[2].flow.ping_ms(), Some(31.0));
        assert_eq!(regions(&matches[2].flow), vec![("Paris".to_string(), 40.0)]);

        let far = &matches[3].flow;
        assert_eq!(far.ping_ms(), Some(60.0));
        assert!(far.ping_at_least());
    }

    fn hop(n: i32, ip: &str, (min, avg, max): (f64, f64, f64), loss: f64) -> HopData {
        HopData {
            hop_number: n,
            ip: Some(ip.to_string()),
            hostname: None,
            latency_min: Some(min),
            latency_avg: Some(avg),
            latency_max: Some(max),
            packet_loss: Some(loss),
            is_problem_hop: false,
            source: Some("ICMP".to_string()),
        }
    }

    fn silent(n: i32) -> HopData {
        HopData {
            hop_number: n,
            ip: None,
            hostname: None,
            latency_min: None,
            latency_avg: None,
            latency_max: None,
            packet_loss: Some(100.0),
            is_problem_hop: false,
            source: Some("ICMP".to_string()),
        }
    }

    fn route_to_silent_riot() -> Vec<HopData> {
        vec![
            hop(1, "192.168.1.254", (0.4, 0.6, 0.9), 0.0),
            hop(2, "77.136.10.6", (3.1, 3.6, 4.2), 0.0),
            hop(3, "87.245.233.46", (17.0, 17.6, 18.0), 0.0),
            silent(4),
        ]
    }

    fn route_to(ip: &str, rtt: f64, loss: f64) -> Vec<HopData> {
        vec![
            hop(1, "192.168.1.254", (0.4, 0.6, 0.9), 0.0),
            hop(2, "77.136.10.6", (3.1, 3.6, 4.2), loss),
            hop(3, ip, (rtt - 0.5, rtt, rtt + 0.5), loss),
        ]
    }

    #[tokio::test]
    async fn empty_session_has_no_matches() {
        let session = Session::new().await;

        assert!(session.matches().await.is_empty());
        assert!(session_matches(&session.periods, &session.traces, 42)
            .await
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn one_match_carries_the_numbers_of_its_trace() {
        let session = Session::new().await;
        let period_id = session.period(RIOT, 7220, (0, 2556), FlowKind::Game).await;
        let trace_id = session.trace(RIOT, 41, &route_to_silent_riot()).await;
        session.operator(RIOT, "AS6507", "Riot Games, Inc").await;

        let matches = session.matches().await;

        assert_eq!(matches.len(), 1);
        let game = &matches[0];
        assert_eq!(game.number, 1);
        assert_eq!(game.flow.period_id, period_id);
        assert_eq!(game.flow.port, 7220);
        assert_eq!(game.flow.duration_secs, 2556);
        assert_eq!(
            game.flow.operator,
            Some(FlowOperator {
                asn: Some(6507),
                name: Some("Riot Games, Inc".to_string()),
                city: None,
                country: Some("France".to_string()),
            })
        );
        assert_eq!(
            game.flow.trace,
            Some(TraceMeasure {
                traceroute_id: trace_id,
                started_at: at(41),
                completed_at: Some(at(71)),
                offset_secs: 41,
                measured_hop: Some(3),
                at_destination: false,
                ping_ms: Some(17.6),
                loss_pct: Some(0.0),
                jitter_ms: Some(1.0),
                usual: None,
            })
        );
        assert_eq!(game.flow.status, Severity::Ok);
        assert!(game.voice.is_none());

        let mut shown = session
            .traces
            .get_traceroutes_with_hops_for_session(1)
            .await
            .unwrap();
        shown.iter_mut().for_each(assess_traceroute);
        let metadata = IpMetadataRepository::new(session.pool.clone());
        attach_routes(&mut shown, Some(&metadata)).await;
        let route = shown[0].route.as_ref().unwrap();
        let measure = game.flow.trace.as_ref().unwrap();
        assert_eq!(measure.ping_ms, Some(route.total_ms));
        assert_eq!(measure.measured_hop, Some(route.last_responding_hop));
        assert_eq!(measure.at_destination, !route.destination_silent);
        assert_eq!(game.flow.status, shown[0].status);
    }

    #[tokio::test]
    async fn a_last_router_that_answers_late_is_not_the_match_ping() {
        let session = Session::new().await;
        session.period(RIOT, 7036, (0, 1800), FlowKind::Game).await;
        session
            .period("162.249.72.1", 7108, (1900, 3700), FlowKind::Game)
            .await;
        let late = |last: (f64, f64, f64)| {
            vec![
                hop(1, "10.0.10.1", (0.5, 0.5, 0.5), 33.3),
                hop(2, "192.168.1.1", (0.5, 0.5, 0.5), 66.7),
                hop(3, "10.153.10.245", (12.0, 12.7, 13.0), 0.0),
                hop(4, "86.69.254.18", (3.0, 13.3, 32.0), 0.0),
                hop(5, "194.6.150.68", last, 0.0),
            ]
        };
        session.trace(RIOT, 30, &late((22.0, 44.0, 75.0))).await;
        session
            .trace("162.249.72.1", 1930, &late((43.0, 44.0, 45.0)))
            .await;

        let matches = session.matches().await;

        let spiky = matches[0].flow.trace.as_ref().unwrap();
        assert_eq!(spiky.measured_hop, Some(4));
        assert_eq!(spiky.ping_ms, Some(13.3));
        assert!(!spiky.at_destination);
        let steady = matches[1].flow.trace.as_ref().unwrap();
        assert_eq!(steady.measured_hop, Some(5));
        assert_eq!(steady.ping_ms, Some(44.0));
    }

    #[tokio::test]
    async fn several_matches_are_numbered_in_order_and_share_a_server_trace() {
        let session = Session::new().await;
        session
            .period(RIOT_PARIS, 7300, (3800, 5600), FlowKind::Game)
            .await;
        session.period(RIOT, 7036, (0, 1800), FlowKind::Game).await;
        session
            .period(RIOT, 7108, (1900, 3700), FlowKind::Game)
            .await;
        let riot_trace = session.trace(RIOT, 40, &route_to_silent_riot()).await;
        session
            .trace(RIOT_PARIS, 3830, &[silent(1), silent(2), silent(3)])
            .await;

        let matches = session.matches().await;

        let rows: Vec<(u32, &str, i32)> = matches
            .iter()
            .map(|m| (m.number, m.flow.ip.as_str(), m.flow.port))
            .collect();
        assert_eq!(
            rows,
            vec![(1, RIOT, 7036), (2, RIOT, 7108), (3, RIOT_PARIS, 7300)]
        );

        let second = matches[1].flow.trace.as_ref().unwrap();
        assert_eq!(second.traceroute_id, riot_trace);
        assert_eq!(second.offset_secs, -1860);
        assert_eq!(second.ping_ms, Some(17.6));

        let third = &matches[2].flow;
        let silent_trace = third.trace.as_ref().unwrap();
        assert_eq!(silent_trace.ping_ms, None);
        assert_eq!(silent_trace.loss_pct, None);
        assert_eq!(silent_trace.measured_hop, None);
        assert_eq!(third.status, Severity::Unmeasured);
    }

    #[tokio::test]
    async fn voice_is_linked_to_its_match_and_never_listed() {
        let session = Session::new().await;
        session
            .period(PARTY_VOICE, 27022, (0, 3800), FlowKind::Voice)
            .await;
        let team = session
            .period(TEAM_VOICE, 27020, (50, 1850), FlowKind::Voice)
            .await;
        session.period(RIOT, 7036, (60, 1860), FlowKind::Game).await;
        session
            .period(RIOT, 7108, (1950, 3750), FlowKind::Game)
            .await;
        session
            .trace(TEAM_VOICE, 100, &route_to(TEAM_VOICE, 14.0, 0.0))
            .await;

        let matches = session.matches().await;

        assert_eq!(matches.len(), 2);
        assert!(matches.iter().all(|m| m.flow.ip == RIOT));

        let first = matches[0].voice.as_ref().unwrap();
        assert_eq!(first.period_id, team);
        let measure = first.trace.as_ref().unwrap();
        assert!(measure.at_destination);
        assert_eq!(measure.ping_ms, Some(14.0));
        assert_eq!(first.status, Severity::Ok);

        let second = matches[1].voice.as_ref().unwrap();
        assert_eq!(second.ip, PARTY_VOICE);
        assert!(second.trace.is_none());
        assert_eq!(second.status, Severity::Unmeasured);
    }

    #[tokio::test]
    async fn unknown_game_counts_once_it_lasts_thirty_seconds() {
        let session = Session::new().await;
        session.feed("155.133.226.70", "UDP", 27015, (0, 60)).await;
        session
            .feed("155.133.226.71", "UDP", 27016, (100, 120))
            .await;
        session.feed("51.89.1.1", "TCP", 443, (0, 60)).await;
        session.feed("142.250.1.1", "UDP", 443, (0, 60)).await;
        session.feed("104.18.0.1", "UDP", 7000, (0, 60)).await;
        session
            .operator("104.18.0.1", "AS13335", "Cloudflare, Inc.")
            .await;

        let matches = session.matches().await;

        assert_eq!(matches.len(), 1);
        let game = &matches[0].flow;
        assert_eq!((game.ip.as_str(), game.port), ("155.133.226.70", 27015));
        assert_eq!(game.duration_secs, 60);
        assert_eq!(game.packet_count, 13 * 380);
        assert!(game.operator.is_none());
        assert!(game.trace.is_none());
        assert_eq!(game.status, Severity::Unmeasured);
    }

    #[tokio::test]
    async fn summary_takes_the_median_ping_and_the_worst_status() {
        let session = Session::new().await;
        session.period(RIOT, 7036, (0, 1800), FlowKind::Game).await;
        session
            .period(RIOT_PARIS, 7108, (1900, 3700), FlowKind::Game)
            .await;
        session
            .period("155.133.226.70", 27015, (3800, 5600), FlowKind::Game)
            .await;
        session.trace(RIOT, 30, &route_to_silent_riot()).await;
        session
            .trace(RIOT_PARIS, 1930, &route_to(RIOT_PARIS, 18.0, 66.7))
            .await;

        let summary = summarize(&session.matches().await);

        assert_eq!(
            summary,
            MatchSummary {
                match_count: 3,
                measured_count: 2,
                median_ping_ms: Some(17.8),
                median_ping_at_least: true,
                median_ping_by_game: false,
                status: Some(Severity::Critical),
                trouble: Some(MatchTrouble {
                    affected: 1,
                    single_place: true,
                    cause: Some(IncidentCause::Loss),
                    zone: None,
                    operator: None,
                }),
            }
        );
        assert!(summary.needs_review());
    }

    #[tokio::test]
    async fn summary_is_exact_when_every_match_reaches_its_server() {
        let session = Session::new().await;
        for (n, port) in [7036, 7108, 7220].into_iter().enumerate() {
            let from = n as i64 * 1900;
            session
                .period(RIOT, port, (from, from + 1800), FlowKind::Game)
                .await;
        }
        session
            .period(RIOT_PARIS, 7300, (6000, 7800), FlowKind::Game)
            .await;
        session.trace(RIOT, 30, &route_to(RIOT, 31.0, 0.0)).await;
        session
            .trace(RIOT_PARIS, 6030, &route_to(RIOT_PARIS, 18.0, 0.0))
            .await;

        let summary = summarize(&session.matches().await);

        assert_eq!(summary.match_count, 4);
        assert_eq!(summary.median_ping_ms, Some(31.0));
        assert!(!summary.median_ping_at_least);
        assert_eq!(summary.status, Some(Severity::Ok));
        assert!(!summary.needs_review());
    }

    #[tokio::test]
    async fn summary_of_matches_without_trace_is_unmeasured_never_zero() {
        let session = Session::new().await;
        session.period(RIOT, 7036, (0, 1800), FlowKind::Game).await;

        let summary = summarize(&session.matches().await);

        assert_eq!((summary.match_count, summary.measured_count), (1, 0));
        assert_eq!(summary.median_ping_ms, None);
        assert!(!summary.median_ping_at_least);
        assert_eq!(summary.status, Some(Severity::Unmeasured));
        assert_eq!(summarize(&[]), MatchSummary::default());
    }

    fn hit(game: &mut SessionMatch, status: Severity, zone: FaultZone, operator: Option<&str>) {
        game.flow.status = status;
        game.flow.incidents = vec![MatchIncident {
            status,
            zone: Some(zone),
            operator: operator.map(str::to_string),
            id: 1,
            session_id: 1,
            server_ip: RIOT.to_string(),
            server_port: 7036,
            match_started_at: game.flow.started_at.clone(),
            started_at: game.flow.started_at.clone(),
            ended_at: None,
            cause: Some(IncidentCause::Loss),
            basis: crate::services::usual::game_basis(RIOT),
            at_least: false,
            ping_ms: None,
            usual_ms: None,
            loss_pct: Some(4.0),
            jitter_ms: None,
            after_hop: None,
            at_hop: None,
            asn: None,
        }];
    }

    #[tokio::test]
    async fn a_place_is_only_shared_by_the_matches_hit_there() {
        let session = Session::new().await;
        for n in 0..3 {
            session
                .period(RIOT, 7036 + n, (i64::from(n) * 1900, i64::from(n) * 1900 + 1800), FlowKind::Game)
                .await;
        }
        let mut matches = session.matches().await;
        hit(&mut matches[0], Severity::Degraded, FaultZone::Isp, Some("SFR SA"));
        hit(&mut matches[1], Severity::Watch, FaultZone::Isp, Some("SFR SA"));

        let shared = trouble(&matches).unwrap();
        assert_eq!((shared.affected, shared.single_place), (2, true));

        hit(&mut matches[2], Severity::Watch, FaultZone::Home, None);

        let mixed = trouble(&matches).unwrap();
        assert_eq!((mixed.affected, mixed.single_place), (3, false));
        assert_eq!(mixed.zone, Some(FaultZone::Isp));
    }

    #[test]
    fn median_of_even_and_odd_counts() {
        assert_eq!(median(vec![]), None);
        assert_eq!(median(vec![31.0]), Some(31.0));
        assert_eq!(median(vec![40.0, 17.0, 31.0]), Some(31.0));
        assert_eq!(median(vec![40.0, 17.0, 31.0, 18.0]), Some(24.5));
    }

    #[tokio::test]
    async fn summaries_load_every_session_at_once_with_the_same_numbers() {
        let session = Session::new().await;
        session.period(RIOT, 7036, (0, 1800), FlowKind::Game).await;
        session
            .period(TEAM_VOICE, 27020, (0, 1800), FlowKind::Voice)
            .await;
        session.trace(RIOT, 30, &route_to_silent_riot()).await;
        session
            .trace("8.8.8.8", 40, &route_to("8.8.8.8", 300.0, 50.0))
            .await;
        session
            .trace(TEAM_VOICE, 50, &route_to(TEAM_VOICE, 14.0, 0.0))
            .await;

        sqlx::query(
            "INSERT INTO sessions (id, game_name, started_at) VALUES (2, 'VALORANT', '2026-09-14T14:00:00Z')",
        )
        .execute(&session.pool)
        .await
        .unwrap();
        let mut data = IpPeriodData::new(
            2,
            RIOT_PARIS.to_string(),
            "UDP".to_string(),
            7300,
            at(0),
            100,
        );
        data.ended_at = at(1800);
        let id = session.periods.insert_period(&data).await.unwrap();
        session
            .periods
            .set_flow_kind(id, FlowKind::Game)
            .await
            .unwrap();
        let trace = session
            .traces
            .insert_traceroute(&TracerouteData::new(2, RIOT_PARIS.to_string(), at(30)))
            .await
            .unwrap();
        HopRepository::new(session.pool.clone())
            .insert_hops_batch(trace, &route_to(RIOT_PARIS, 18.0, 0.0))
            .await
            .unwrap();

        let summaries = session_summaries(&session.periods, &session.traces, &[1, 2, 3])
            .await
            .unwrap();

        for id in [1, 2] {
            let one_by_one = session_matches(&session.periods, &session.traces, id)
                .await
                .unwrap();
            assert_eq!(summaries[&id], summarize(&one_by_one), "session {id}");
        }
        assert_eq!(summaries[&1].median_ping_ms, Some(17.6));
        assert_eq!(summaries[&1].status, Some(Severity::Ok));
        assert_eq!(summaries[&2].median_ping_ms, Some(18.0));
        assert_eq!(summaries[&3], MatchSummary::default());
        assert!(session_summaries(&session.periods, &session.traces, &[])
            .await
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn loss_counts_only_when_it_persists_to_the_measured_hop() {
        let session = Session::new().await;
        session.period(RIOT, 7036, (0, 1800), FlowKind::Game).await;
        session
            .period(RIOT_PARIS, 7108, (1900, 3700), FlowKind::Game)
            .await;
        let mut rate_limited = route_to(RIOT, 30.0, 0.0);
        rate_limited[1].packet_loss = Some(66.7);
        session.trace(RIOT, 30, &rate_limited).await;
        session
            .trace(RIOT_PARIS, 1930, &route_to(RIOT_PARIS, 18.0, 66.7))
            .await;

        let matches = session.matches().await;

        let first = &matches[0].flow;
        assert_eq!(first.trace.as_ref().unwrap().loss_pct, Some(0.0));
        assert_eq!(first.status, Severity::Ok);
        let second = &matches[1].flow;
        assert_eq!(second.trace.as_ref().unwrap().loss_pct, Some(66.7));
        assert_eq!(second.status, Severity::Critical);
    }
}
