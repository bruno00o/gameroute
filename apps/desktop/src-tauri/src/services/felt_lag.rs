use chrono::{DateTime, Duration, Utc};

use super::matches::{median, worst_incident};
use crate::config::{
    FELT_LAG_AFTER_SECS, FELT_LAG_AROUND_SECS, FELT_LAG_BEFORE_SECS, FELT_LAG_MIN_LOST_PROBES,
    FELT_LAG_SPIKE_MS, LIVE_PROBE_SLICE_SECS, LIVE_STATUS_MIN_PROBES,
};
use crate::models::felt_lag::{FeltLag, FeltLagReview, LagFinding, LagTrace};
use crate::models::game_ping::GamePingSample;
use crate::models::insights::{IncidentCause, PingSource};
use crate::models::live_probe::LiveProbeSlice;
use crate::models::live_status::{FaultZone, MatchIncident};

type Window = (DateTime<Utc>, DateTime<Utc>);

fn utc(timestamp: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(timestamp)
        .ok()
        .map(|at| at.with_timezone(&Utc))
}

fn window(lag: &FeltLag) -> Option<Window> {
    let at = utc(&lag.felt_at)?;
    let (before, after) = if lag.precise {
        (FELT_LAG_BEFORE_SECS, FELT_LAG_AFTER_SECS)
    } else {
        (FELT_LAG_AROUND_SECS, FELT_LAG_AROUND_SECS)
    };
    Some((at - Duration::seconds(before), at + Duration::seconds(after)))
}

fn finding(loss: Option<&str>, spike: Option<&str>, measured: bool) -> LagFinding {
    let (trace, at) = match (loss, spike) {
        (Some(at), _) => (LagTrace::Loss, Some(at)),
        (None, Some(at)) => (LagTrace::Spike, Some(at)),
        (None, None) if measured => (LagTrace::Clear, None),
        (None, None) => (LagTrace::Unmeasured, None),
    };
    LagFinding {
        trace,
        at: at.map(str::to_string),
    }
}

fn in_game(pings: &[GamePingSample], (from, to): Window) -> LagFinding {
    let usual = median(
        pings
            .iter()
            .filter(|sample| sample.source == PingSource::Game)
            .filter_map(|sample| sample.rtt_ms)
            .collect(),
    );
    let during: Vec<&GamePingSample> = pings
        .iter()
        .filter(|sample| sample.source == PingSource::Game)
        .filter(|sample| sample.at().is_some_and(|at| from <= at && at <= to))
        .collect();
    let loss = during
        .iter()
        .filter(|sample| sample.packets_lost.is_some_and(|lost| lost > 0))
        .max_by_key(|sample| sample.packets_lost);
    let spike = during.iter().find(|sample| {
        matches!((sample.rtt_ms, usual), (Some(rtt), Some(usual)) if rtt - usual >= FELT_LAG_SPIKE_MS)
    });
    finding(
        loss.map(|sample| sample.measured_at.as_str()),
        spike.map(|sample| sample.measured_at.as_str()),
        if usual.is_some() {
            !during.is_empty()
        } else {
            !pings.is_empty()
        },
    )
}

fn probes_during(
    slices: &[LiveProbeSlice],
    source: PingSource,
    (from, to): Window,
) -> Vec<&LiveProbeSlice> {
    let length = Duration::seconds(LIVE_PROBE_SLICE_SECS);
    slices
        .iter()
        .filter(|slice| slice.source == source && slice.sent > 0)
        .filter(|slice| utc(&slice.started_at).is_some_and(|at| from < at + length && at <= to))
        .collect()
}

fn spiked(slice: &LiveProbeSlice) -> bool {
    matches!((slice.rtt_max, slice.rtt_median), (Some(max), Some(usual)) if max - usual >= FELT_LAG_SPIKE_MS)
}

#[derive(Debug, Clone, Copy, Default)]
struct Traffic {
    lossless: bool,
    smooth: bool,
}

fn traffic(pings: &[GamePingSample], slices: &[LiveProbeSlice], window: Window) -> Traffic {
    let (from, to) = window;
    let mut counted = pings
        .iter()
        .filter(|sample| sample.source == PingSource::Game)
        .filter(|sample| sample.at().is_some_and(|at| from <= at && at <= to))
        .filter(|sample| sample.packets_sent.is_some_and(|sent| sent > 0))
        .peekable();
    let game_lossless =
        counted.peek().is_some() && counted.all(|sample| sample.packets_lost.unwrap_or(0) == 0);

    let sent = |probes: &[&LiveProbeSlice]| probes.iter().map(|slice| slice.sent).sum::<i64>();
    let beacon = probes_during(slices, PingSource::Region, window);
    let gateway = probes_during(slices, PingSource::Gateway, window);
    let floor = probes_during(slices, PingSource::Floor, window);
    let covered = sent(&beacon) >= i64::from(LIVE_STATUS_MIN_PROBES)
        && sent(&beacon) * 2 >= sent(&gateway).max(sent(&floor));
    let answered = covered && beacon.iter().all(|slice| slice.received >= slice.sent);
    Traffic {
        lossless: game_lossless || answered,
        smooth: answered && !beacon.iter().any(|slice| spiked(slice)),
    }
}

fn probed(
    slices: &[LiveProbeSlice],
    source: PingSource,
    window: Window,
    cleared: Traffic,
) -> LagFinding {
    let during = probes_during(slices, source, window);
    let loss = during
        .iter()
        .filter(|_| !cleared.lossless)
        .filter(|slice| slice.sent - slice.received >= FELT_LAG_MIN_LOST_PROBES)
        .max_by_key(|slice| slice.sent - slice.received);
    let spike = during
        .iter()
        .find(|slice| !cleared.smooth && spiked(slice));
    finding(
        loss.map(|slice| slice.started_at.as_str()),
        spike.map(|slice| slice.started_at.as_str()),
        !during.is_empty(),
    )
}

fn incident_during(incidents: &[MatchIncident], (from, to): Window) -> Option<MatchIncident> {
    let during: Vec<MatchIncident> = incidents
        .iter()
        .filter(|incident| {
            utc(&incident.started_at).is_some_and(|start| start <= to)
                && incident
                    .ended_at
                    .as_deref()
                    .is_none_or(|end| utc(end).is_some_and(|end| end >= from))
        })
        .cloned()
        .collect();
    worst_incident(&during).cloned()
}

fn confirm(finding: &mut LagFinding, incident: &MatchIncident) {
    if matches!(finding.trace, LagTrace::Clear | LagTrace::Unmeasured) {
        finding.trace = match incident.cause {
            Some(IncidentCause::Latency | IncidentCause::Jitter) => LagTrace::Spike,
            Some(IncidentCause::Loss) | None => LagTrace::Loss,
        };
        finding.at = Some(incident.started_at.clone());
    }
}

pub fn review(
    lags: &[FeltLag],
    during: Window,
    pings: &[GamePingSample],
    slices: &[LiveProbeSlice],
    incidents: &[MatchIncident],
) -> Vec<FeltLagReview> {
    let (start, end) = during;
    let last = end + Duration::seconds(FELT_LAG_AROUND_SECS);
    lags.iter()
        .filter(|lag| utc(&lag.felt_at).is_some_and(|at| start <= at && at <= last))
        .filter_map(|lag| {
            let window = window(lag)?;
            let game = in_game(pings, window);
            let traffic = traffic(pings, slices, window);
            let at_home = Traffic {
                smooth: false,
                ..traffic
            };
            let mut home = probed(slices, PingSource::Gateway, window, at_home);
            let mut network = probed(slices, PingSource::Floor, window, traffic);
            let incident = incident_during(incidents, window);
            if let Some(incident) = &incident {
                match incident.zone {
                    Some(FaultZone::Home) => confirm(&mut home, incident),
                    Some(FaultZone::Unlocated) | None => {}
                    Some(_) => confirm(&mut network, incident),
                }
            }
            Some(FeltLagReview {
                id: lag.id,
                felt_at: lag.felt_at.clone(),
                game,
                home,
                network,
                incident,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::live_probes::fixtures::floor_slice;
    use crate::models::insights::PingBasis;
    use crate::models::severity::Severity;
    use chrono::{SecondsFormat, TimeZone};

    fn time(sec: i64) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 25, 22, 0, 0).unwrap() + Duration::seconds(sec)
    }

    fn at(sec: i64) -> String {
        time(sec).to_rfc3339_opts(SecondsFormat::Millis, true)
    }

    fn lag(sec: i64, precise: bool) -> FeltLag {
        FeltLag {
            id: 1,
            session_id: 1,
            felt_at: at(sec),
            precise,
        }
    }

    fn slice(source: PingSource, sec: i64, received: i64) -> LiveProbeSlice {
        LiveProbeSlice {
            source,
            ..floor_slice(1, &at(sec), 6.0, received)
        }
    }

    fn quiet_minutes() -> Vec<LiveProbeSlice> {
        (0..60)
            .flat_map(|n| {
                [PingSource::Gateway, PingSource::Floor].map(|source| slice(source, n * 10, 10))
            })
            .collect()
    }

    fn noted_loss(sec: i64) -> GamePingSample {
        let mut sample = GamePingSample::new(PingSource::Game, time(sec));
        sample.packets_lost = Some(12);
        sample
    }

    fn incident(from: i64, to: i64, zone: Option<FaultZone>) -> MatchIncident {
        MatchIncident {
            id: 1,
            session_id: 1,
            server_ip: "162.249.72.5".to_string(),
            server_port: 7220,
            match_started_at: at(0),
            started_at: at(from),
            ended_at: Some(at(to)),
            status: Severity::Critical,
            cause: Some(IncidentCause::Loss),
            basis: PingBasis {
                source: PingSource::Floor,
                at_destination: false,
                measured_hop: Some(5),
                measured_asn: None,
                server_ip: None,
            },
            at_least: true,
            ping_ms: None,
            usual_ms: None,
            loss_pct: Some(8.5),
            jitter_ms: None,
            zone,
            after_hop: None,
            at_hop: None,
            asn: None,
            operator: None,
        }
    }

    fn one(
        lag: FeltLag,
        pings: &[GamePingSample],
        slices: &[LiveProbeSlice],
        incidents: &[MatchIncident],
    ) -> FeltLagReview {
        review(&[lag], (time(0), time(600)), pings, slices, incidents)
            .pop()
            .unwrap()
    }

    fn traces(review: &FeltLagReview) -> [LagTrace; 3] {
        [review.game.trace, review.home.trace, review.network.trace]
    }

    #[test]
    fn a_loss_only_the_game_noted_confirms_the_lag() {
        let review = one(lag(40, true), &[noted_loss(20)], &quiet_minutes(), &[]);

        assert_eq!(
            traces(&review),
            [LagTrace::Loss, LagTrace::Clear, LagTrace::Clear]
        );
        assert_eq!(review.game.at.as_deref(), Some(at(20).as_str()));
    }

    #[test]
    fn a_loss_far_from_the_lag_does_not_count() {
        let review = one(lag(400, true), &[noted_loss(20)], &quiet_minutes(), &[]);

        assert_eq!(traces(&review), [LagTrace::Clear; 3]);
    }

    #[test]
    fn a_minute_chosen_afterwards_looks_wider_than_the_button() {
        let pings = [noted_loss(20)];
        assert_eq!(
            one(lag(75, true), &pings, &quiet_minutes(), &[]).game.trace,
            LagTrace::Clear
        );
        assert_eq!(
            one(lag(75, false), &pings, &quiet_minutes(), &[])
                .game
                .trace,
            LagTrace::Loss
        );
    }

    #[test]
    fn one_unanswered_probe_past_the_router_is_not_a_lag() {
        let mut slices = quiet_minutes();
        slices.push(slice(PingSource::Floor, 200, 9));
        assert_eq!(
            one(lag(205, true), &[], &slices, &[]).network.trace,
            LagTrace::Clear
        );

        slices.push(slice(PingSource::Floor, 200, 8));
        assert_eq!(
            one(lag(205, true), &[], &slices, &[]).network.trace,
            LagTrace::Loss
        );
    }

    #[test]
    fn one_unanswered_probe_at_the_router_is_not_a_lag() {
        let mut slices = quiet_minutes();
        slices.push(slice(PingSource::Gateway, 200, 9));
        assert_eq!(
            one(lag(205, true), &[], &slices, &[]).home.trace,
            LagTrace::Clear
        );

        slices.push(slice(PingSource::Gateway, 200, 7));
        assert_eq!(
            one(lag(205, true), &[], &slices, &[]).home.trace,
            LagTrace::Loss
        );
    }

    #[test]
    fn a_router_that_drops_probes_is_not_blamed_when_traffic_goes_through() {
        let mut slices = quiet_minutes();
        slices.push(slice(PingSource::Gateway, 200, 6));
        slices.push(LiveProbeSlice {
            rtt_max: Some(240.0),
            ..slice(PingSource::Floor, 200, 5)
        });

        let beacon: Vec<LiveProbeSlice> = (0..60)
            .map(|n| slice(PingSource::Region, n * 10, 10))
            .collect();
        let through = [slices.clone(), beacon.clone()].concat();
        let review = one(lag(205, true), &[], &through, &[]);
        assert_eq!(
            [review.home.trace, review.network.trace],
            [LagTrace::Clear; 2]
        );

        let mut game = GamePingSample::new(PingSource::Game, time(200));
        game.rtt_ms = Some(20.0);
        game.packets_sent = Some(300);
        game.packets_lost = Some(0);
        let review = one(lag(205, true), &[game], &slices, &[]);
        assert_eq!(review.home.trace, LagTrace::Clear);

        let mut lossy = [slices, beacon].concat();
        lossy.push(slice(PingSource::Region, 200, 7));
        let review = one(lag(205, true), &[], &lossy, &[]);
        assert_eq!(
            [review.home.trace, review.network.trace],
            [LagTrace::Loss; 2]
        );
    }

    #[test]
    fn a_spike_at_the_router_is_seen_at_home() {
        let mut slices = quiet_minutes();
        slices.push(LiveProbeSlice {
            rtt_max: Some(180.0),
            ..slice(PingSource::Gateway, 200, 10)
        });

        let review = one(lag(205, true), &[], &slices, &[]);

        assert_eq!(
            traces(&review),
            [LagTrace::Unmeasured, LagTrace::Spike, LagTrace::Clear]
        );
    }

    #[test]
    fn a_confirmed_incident_marks_the_side_it_came_from() {
        let slices = quiet_minutes();
        let at_isp = [incident(180, 260, Some(FaultZone::Isp))];
        let review = one(lag(205, true), &[], &slices, &at_isp);
        assert_eq!(review.incident, Some(at_isp[0].clone()));
        assert_eq!(review.home.trace, LagTrace::Clear);
        assert_eq!(review.network.trace, LagTrace::Loss);

        let at_home = [incident(180, 260, Some(FaultZone::Home))];
        let review = one(lag(205, true), &[], &slices, &at_home);
        assert_eq!(review.home.trace, LagTrace::Loss);
        assert_eq!(review.network.trace, LagTrace::Clear);
    }

    #[test]
    fn nothing_is_claimed_without_a_measure() {
        assert_eq!(
            traces(&one(lag(205, true), &[], &[], &[])),
            [LagTrace::Unmeasured; 3]
        );
    }

    #[test]
    fn a_gap_in_a_game_that_reports_its_ping_is_not_a_clean_bill() {
        let mut before = GamePingSample::new(PingSource::Game, time(10));
        before.rtt_ms = Some(20.0);
        let mut spike = GamePingSample::new(PingSource::Game, time(400));
        spike.rtt_ms = Some(240.0);
        let mut after = GamePingSample::new(PingSource::Game, time(420));
        after.rtt_ms = Some(21.0);
        let pings = [before, spike, after];

        assert_eq!(
            one(lag(205, true), &pings, &[], &[]).game.trace,
            LagTrace::Unmeasured
        );
        assert_eq!(
            one(lag(405, true), &pings, &[], &[]).game.trace,
            LagTrace::Spike
        );
    }

    #[test]
    fn only_the_lags_of_the_match_are_reviewed() {
        let lags = [lag(-30, true), lag(300, true), lag(650, true), lag(700, true)];

        let kept = review(&lags, (time(0), time(600)), &[], &[], &[]);

        assert_eq!(
            kept.iter().map(|r| r.felt_at.clone()).collect::<Vec<_>>(),
            [at(300), at(650)]
        );
    }
}
