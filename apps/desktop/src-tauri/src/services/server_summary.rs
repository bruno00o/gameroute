use crate::config::{SERVER_RECENT_DAYS, USUAL_PING_MIN_SAMPLES, USUAL_PING_SAMPLES};
use crate::db::analytics::AnalyticsRepository;
use crate::db::game_pings::GamePingRepository;
use crate::db::ip_metadata::IpMetadataRepository;
use crate::db::ip_periods::IpPeriodRepository;
use crate::db::traceroutes::TracerouteRepository;
use crate::db::DbError;
use crate::models::insights::{
    PingBasis, RecentPing, ServerIncident, ServerSummary, ServerSummaryItem, UsualPing,
};
use crate::models::severity::Severity;
use crate::services::matches::{median, LiveRecords};
use crate::services::severity::rank;
use crate::services::usual::{
    assess, assessments, match_history, parse, pools, usual_ping, Assessment, PingSample, SampleId,
    ServerMatch,
};
use chrono::{DateTime, Duration, FixedOffset, SecondsFormat, Utc};
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap, HashSet};

type ServerKey<'a> = (&'a str, Option<u32>, Option<&'a str>, Option<&'a str>);

fn dominant_basis(samples: &[&PingSample]) -> Option<PingBasis> {
    let mut counts: HashMap<&PingBasis, usize> = HashMap::new();
    for sample in samples {
        *counts.entry(&sample.basis).or_default() += 1;
    }
    samples
        .iter()
        .max_by(|a, b| {
            counts[&a.basis]
                .cmp(&counts[&b.basis])
                .then(a.measured_at.cmp(&b.measured_at))
        })
        .map(|sample| sample.basis.clone())
}

fn incidents(
    matches: &[&ServerMatch],
    samples: &[&PingSample],
    assessed: &HashMap<SampleId, Assessment>,
) -> Vec<ServerIncident> {
    let measured = samples.iter().filter_map(|sample| {
        let assessment = assessed.get(&sample.id)?;
        Some(ServerIncident {
            session_id: sample.session_id,
            match_number: sample.match_number,
            started_at: sample.match_started_at.clone(),
            measured_at: sample.measured_at.to_rfc3339(),
            status: assessment.status,
            cause: assessment.cause?,
            basis: sample.basis.clone(),
            ping_ms: Some(sample.ping_ms),
            usual: assessment.usual.clone(),
            loss_pct: sample.loss_pct,
            jitter_ms: None,
            zone: None,
            operator: None,
        })
    });
    let live = matches.iter().filter_map(|game| game.incident.clone());
    measured.chain(live).collect()
}

fn started_since(started_at: &str, from: DateTime<FixedOffset>) -> bool {
    parse(started_at).is_some_and(|at| at >= from)
}

fn ping_over(samples: &[&PingSample]) -> Option<RecentPing> {
    median(samples.iter().map(|sample| sample.ping_ms).collect()).map(|median_ms| RecentPing {
        median_ms,
        loss_pct: median(samples.iter().map(|sample| sample.loss_pct).collect()).unwrap_or(0.0),
        sample_count: samples.len() as u32,
    })
}

fn played_since(matches: &[&ServerMatch], from: DateTime<FixedOffset>) -> u32 {
    matches
        .iter()
        .filter(|game| started_since(&game.started_at, from))
        .count() as u32
}

fn summarize_server(
    matches: &[&ServerMatch],
    pool: &[&PingSample],
    assessed: &HashMap<SampleId, Assessment>,
    since: DateTime<FixedOffset>,
    recent_from: DateTime<FixedOffset>,
) -> Option<ServerSummaryItem> {
    let latest = matches.iter().max_by_key(|game| parse(&game.started_at))?;
    let mut samples: Vec<&PingSample> = matches
        .iter()
        .filter_map(|game| game.sample.as_ref())
        .collect();
    samples.sort_by_key(|sample| sample.measured_at);

    let after = |from: DateTime<FixedOffset>| -> Vec<&PingSample> {
        samples
            .iter()
            .copied()
            .filter(|sample| sample.measured_at >= from)
            .collect()
    };
    let last: Vec<&PingSample> = samples
        .iter()
        .rev()
        .take(USUAL_PING_SAMPLES)
        .copied()
        .collect();
    let basis = [after(recent_from), after(since), last]
        .iter()
        .find(|window| !window.is_empty())
        .and_then(|window| dominant_basis(window));
    let comparable = |from: DateTime<FixedOffset>| -> Vec<&PingSample> {
        after(from)
            .into_iter()
            .filter(|sample| Some(&sample.basis) == basis.as_ref())
            .collect()
    };
    let recent = ping_over(&comparable(since));
    let lately = ping_over(&comparable(recent_from));
    let usual = basis.as_ref().map_or_else(UsualPing::default, |basis| {
        usual_ping(pool.iter().copied(), basis, recent_from)
    });

    let match_count = played_since(matches, since);
    let measured_count = matches
        .iter()
        .filter(|game| game.measured && started_since(&game.started_at, since))
        .count() as u32;
    let (status, cause) = match &lately {
        Some(lately) => {
            let (status, cause) = assess(lately.median_ms, usual.median_ms, lately.loss_pct);
            (Some(status), cause)
        }
        None if played_since(matches, recent_from) > 0 => (Some(Severity::Unmeasured), None),
        None => (None, None),
    };

    let incidents = incidents(matches, &samples, assessed);
    let lately_hit: Vec<&ServerIncident> = incidents
        .iter()
        .filter(|incident| started_since(&incident.started_at, since))
        .collect();
    let troubled: HashSet<(i64, u32)> = lately_hit
        .iter()
        .map(|incident| (incident.session_id, incident.match_number))
        .collect();
    let worst_incident = lately_hit
        .iter()
        .max_by_key(|incident| (rank(incident.status), parse(&incident.measured_at)))
        .map(|incident| (*incident).clone());
    let last_incident = incidents
        .iter()
        .max_by_key(|incident| parse(&incident.measured_at))
        .cloned();

    let mut ips: Vec<String> = matches.iter().map(|game| game.server.ip.clone()).collect();
    ips.sort();
    ips.dedup();

    Some(ServerSummaryItem {
        game_name: latest.game_name.clone(),
        asn: latest.server.asn,
        operator: latest.server.operator.clone(),
        city: latest.server.city.clone(),
        ips,
        match_count,
        measured_count,
        troubled_count: troubled.len() as u32,
        last_played_at: latest.started_at.clone(),
        basis,
        recent,
        usual,
        status,
        cause,
        last_incident,
        worst_incident,
    })
}

pub fn summarize_servers(
    matches: &[ServerMatch],
    since: DateTime<FixedOffset>,
    now: DateTime<FixedOffset>,
) -> Vec<ServerSummaryItem> {
    let recent_from = now - Duration::days(i64::from(SERVER_RECENT_DAYS));
    let assessed = assessments(matches);
    let pools = pools(matches);
    let mut groups: BTreeMap<ServerKey, Vec<&ServerMatch>> = BTreeMap::new();
    for game in matches {
        let (asn, ip) = game.server.operator_key();
        let key = (
            game.game_name.as_str(),
            asn,
            ip,
            game.server.city.as_deref(),
        );
        groups.entry(key).or_default().push(game);
    }

    let mut servers: Vec<ServerSummaryItem> = groups
        .iter()
        .filter_map(|(&(game, asn, ip, _), group)| {
            let pool = pools
                .get(&(game, asn, ip))
                .map(Vec::as_slice)
                .unwrap_or_default();
            summarize_server(group, pool, &assessed, since, recent_from)
        })
        .collect();
    servers.sort_by_key(|server| Reverse(parse(&server.last_played_at)));
    servers
}

pub async fn server_summary(
    analytics: &AnalyticsRepository,
    periods: &IpPeriodRepository,
    traceroutes: &TracerouteRepository,
    game_pings: Option<&GamePingRepository>,
    metadata: Option<&IpMetadataRepository>,
    since: DateTime<Utc>,
    now: DateTime<Utc>,
) -> Result<ServerSummary, DbError> {
    let live = LiveRecords::stored();
    let history = match_history(
        analytics,
        periods,
        traceroutes,
        game_pings,
        metadata,
        &live,
    )
    .await?;
    Ok(ServerSummary {
        since: since.to_rfc3339_opts(SecondsFormat::Secs, true),
        recent_days: SERVER_RECENT_DAYS,
        usual_max_samples: USUAL_PING_SAMPLES as u32,
        usual_min_samples: USUAL_PING_MIN_SAMPLES as u32,
        servers: summarize_servers(&history.matches, since.fixed_offset(), now.fixed_offset()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::create_test_pool;
    use crate::models::insights::{IncidentCause, PingSource};
    use crate::models::live_status::FaultZone;
    use crate::services::usual::fixtures::*;
    use crate::services::usual::Server;
    use chrono::TimeZone;

    fn now() -> DateTime<FixedOffset> {
        day(27, 0)
    }

    fn over(matches: Vec<ServerMatch>, since: DateTime<FixedOffset>) -> ServerSummaryItem {
        let mut servers = summarize_servers(&matches, since, now());
        assert_eq!(servers.len(), 1);
        servers.remove(0)
    }

    fn only(matches: Vec<ServerMatch>) -> ServerSummaryItem {
        over(matches, since())
    }

    #[test]
    fn usual_is_set_from_matches_inside_a_long_period() {
        let mut matches = history(8, lower_bound(5), 12.0);
        matches.extend((0..3).map(|i| measured(day(21 + i, 20), lower_bound(5), 13.0)));

        let server = over(matches, day(1, 0));

        assert_eq!(server.match_count, 11);
        assert_eq!(server.recent.as_ref().map(|r| r.sample_count), Some(11));
        assert_eq!(server.recent.as_ref().map(|r| r.median_ms), Some(12.0));
        assert_eq!(
            server.usual,
            UsualPing {
                median_ms: Some(12.0),
                sample_count: 8,
            }
        );
        assert_eq!(server.status, Some(Severity::Ok));
    }

    #[test]
    fn status_compares_the_last_seven_days_with_the_matches_before() {
        let mut matches = history(8, lower_bound(5), 17.0);
        matches.extend((0..3).map(|i| measured(day(21 + i, 20), lower_bound(5), 40.0)));

        let server = over(matches, day(1, 0));

        assert_eq!(server.recent.as_ref().map(|r| r.median_ms), Some(17.0));
        assert_eq!(server.usual.median_ms, Some(17.0));
        assert_eq!(server.status, Some(Severity::Watch));

        let quiet = over(history(8, lower_bound(5), 17.0), day(1, 0));
        assert_eq!(quiet.match_count, 8);
        assert_eq!(quiet.recent.as_ref().map(|r| r.median_ms), Some(17.0));
        assert_eq!(quiet.usual.median_ms, Some(17.0));
        assert_eq!(quiet.status, None);
    }

    #[test]
    fn status_and_usual_never_mix_bases_over_a_long_period() {
        let mut matches = history(10, lower_bound(5), 5.0);
        matches.extend((0..3).map(|i| measured(day(21 + i, 20), game(), 70.0)));

        let server = over(matches, day(1, 0));

        assert_eq!(server.basis, Some(game()));
        assert_eq!(server.match_count, 13);
        assert_eq!(server.recent.as_ref().map(|r| r.sample_count), Some(3));
        assert_eq!(server.usual, UsualPing::default());
        assert_eq!(server.status, Some(Severity::Watch));
        assert_eq!(server.cause, Some(IncidentCause::Latency));
    }

    #[test]
    fn matches_that_could_not_be_measured_are_counted_apart() {
        let server = only(vec![
            measured(day(21, 20), lower_bound(5), 5.0),
            played("VALORANT", riot(RIOT_PARIS, None), day(22, 20)),
            played("VALORANT", riot(RIOT_PARIS, None), day(23, 20)),
        ]);

        assert_eq!((server.match_count, server.measured_count), (3, 1));
        assert_eq!((server.status, server.cause), (Some(Severity::Ok), None));
    }

    #[test]
    fn server_without_history_uses_fixed_thresholds() {
        let server = only(vec![
            measured(day(21, 20), lower_bound(5), 5.0),
            measured(day(22, 20), lower_bound(5), 6.0),
            measured(day(23, 20), lower_bound(5), 4.0),
        ]);

        assert_eq!(server.match_count, 3);
        assert_eq!(server.basis, Some(lower_bound(5)));
        assert_eq!(
            server.recent,
            Some(RecentPing {
                median_ms: 5.0,
                loss_pct: 0.0,
                sample_count: 3,
            })
        );
        assert_eq!(server.usual, UsualPing::default());
        assert_eq!(server.status, Some(Severity::Ok));
        assert_eq!(server.last_incident, None);

        let slow = only(vec![
            measured(day(21, 20), exact(), 72.0),
            measured(day(22, 20), exact(), 75.0),
        ]);
        assert_eq!(slow.status, Some(Severity::Watch));
        let incident = slow.last_incident.unwrap();
        assert_eq!(incident.ping_ms, Some(75.0));
        assert_eq!(
            incident.usual,
            UsualPing {
                median_ms: None,
                sample_count: 1,
            }
        );
        assert_eq!(incident.cause, IncidentCause::Latency);
    }

    #[test]
    fn recent_median_is_compared_with_the_usual() {
        let mut matches = history(8, lower_bound(5), 17.0);
        matches.extend([
            measured(day(21, 20), lower_bound(5), 39.0),
            measured(day(22, 20), lower_bound(5), 41.0),
            measured(day(23, 20), lower_bound(5), 40.0),
        ]);

        let server = only(matches);

        assert_eq!(server.recent.as_ref().map(|r| r.median_ms), Some(40.0));
        assert_eq!(
            server.usual,
            UsualPing {
                median_ms: Some(17.0),
                sample_count: 8,
            }
        );
        assert_eq!(server.status, Some(Severity::Watch));
    }

    #[test]
    fn row_follows_the_most_common_basis_of_the_window() {
        let mut matches = history(6, lower_bound(5), 5.0);
        matches.extend([
            measured(day(21, 20), lower_bound(5), 5.0),
            measured(day(22, 20), exact(), 31.0),
            measured(day(23, 20), lower_bound(5), 6.0),
        ]);

        let server = only(matches);

        assert_eq!(server.match_count, 3);
        assert_eq!(server.basis, Some(lower_bound(5)));
        assert_eq!(
            server.recent,
            Some(RecentPing {
                median_ms: 5.5,
                loss_pct: 0.0,
                sample_count: 2,
            })
        );
        assert_eq!(server.usual.median_ms, Some(5.0));
        assert_eq!(server.status, Some(Severity::Ok));
    }

    #[test]
    fn exact_pings_are_never_compared_with_a_lower_bound_usual() {
        let mut matches = history(10, lower_bound(5), 5.0);
        matches.extend((0..3).map(|i| measured(day(21 + i, 20), exact(), 31.0)));

        let server = only(matches);

        assert_eq!(server.basis, Some(exact()));
        assert_eq!(server.recent.as_ref().map(|r| r.median_ms), Some(31.0));
        assert_eq!(server.usual, UsualPing::default());
        assert_eq!(server.status, Some(Severity::Ok));
        assert_eq!(server.last_incident, None);
    }

    #[test]
    fn pings_reported_by_the_game_start_their_own_usual() {
        let mut matches = history(10, lower_bound(5), 5.0);
        matches.extend((0..3).map(|i| measured(day(21 + i, 20), game(), 13.0 + f64::from(i))));

        let server = only(matches);

        assert_eq!(server.basis, Some(game()));
        assert_eq!(
            server.recent,
            Some(RecentPing {
                median_ms: 14.0,
                loss_pct: 0.0,
                sample_count: 3,
            })
        );
        assert_eq!(server.usual, UsualPing::default());
        assert_eq!(server.status, Some(Severity::Ok));
    }

    #[test]
    fn last_incident_is_the_latest_measurement_past_a_threshold() {
        let mut lossy = sample(day(12, 20), lower_bound(5), 5.0);
        lossy.loss_pct = 33.3;
        let mut matches = history(6, lower_bound(5), 5.0);
        matches.extend([
            measured_sample(lossy.clone()),
            measured(day(14, 20), lower_bound(5), 31.0),
            measured(day(15, 20), lower_bound(5), 5.0),
        ]);

        let incident = only(matches.clone()).last_incident.unwrap();
        assert_eq!(
            incident,
            ServerIncident {
                session_id: day(14, 20).timestamp() / 3600,
                match_number: 1,
                started_at: day(14, 20).to_rfc3339(),
                measured_at: day(14, 20).to_rfc3339(),
                status: Severity::Watch,
                cause: IncidentCause::Latency,
                basis: lower_bound(5),
                ping_ms: Some(31.0),
                usual: UsualPing {
                    median_ms: Some(5.0),
                    sample_count: 7,
                },
                loss_pct: 0.0,
                jitter_ms: None,
                zone: None,
                operator: None,
            }
        );

        matches.retain(|game| game.started_at != day(14, 20).to_rfc3339());
        let incident = only(matches).last_incident.unwrap();
        assert_eq!(incident.started_at, lossy.match_started_at);
        assert_eq!(incident.status, Severity::Critical);
        assert_eq!(incident.cause, IncidentCause::Loss);
        assert_eq!(incident.loss_pct, 33.3);
    }

    #[test]
    fn an_incident_measured_during_a_match_counts_as_the_last_one() {
        let mut matches = history(6, lower_bound(5), 5.0);
        let mut spike = measured(day(14, 20), lower_bound(5), 44.0);
        let mut lossy = measured(day(15, 20), lower_bound(5), 5.0);
        let live = |measured_at: DateTime<FixedOffset>| ServerIncident {
            session_id: 9,
            match_number: 2,
            started_at: measured_at.to_rfc3339(),
            measured_at: measured_at.to_rfc3339(),
            status: Severity::Critical,
            cause: IncidentCause::Loss,
            basis: lower_bound(5),
            ping_ms: Some(5.0),
            usual: UsualPing::default(),
            loss_pct: 10.0,
            jitter_ms: Some(1.0),
            zone: Some(FaultZone::Isp),
            operator: Some("SFR".to_string()),
        };
        lossy.incident = Some(live(day(15, 21)));
        matches.extend([spike.clone(), lossy]);
        assert_eq!(
            only(matches.clone()).last_incident,
            Some(live(day(15, 21)))
        );

        matches.truncate(6);
        spike.incident = Some(live(day(13, 20)));
        matches.push(spike);
        let incident = only(matches).last_incident.unwrap();
        assert_eq!(incident.cause, IncidentCause::Latency);
    }

    #[test]
    fn the_worst_incident_and_the_matches_hit_only_cover_the_window() {
        let live = |at: DateTime<FixedOffset>, status: Severity, number: u32| {
            let mut game = measured(at, lower_bound(5), 5.0);
            game.incident = Some(ServerIncident {
                session_id: 9,
                match_number: number,
                started_at: at.to_rfc3339(),
                measured_at: at.to_rfc3339(),
                status,
                cause: IncidentCause::Loss,
                basis: lower_bound(5),
                ping_ms: Some(5.0),
                usual: UsualPing::default(),
                loss_pct: 10.0,
                jitter_ms: None,
                zone: Some(FaultZone::Isp),
                operator: Some("SFR".to_string()),
            });
            game
        };
        let mut matches = history(6, lower_bound(5), 5.0);
        matches.extend([
            live(day(12, 20), Severity::Critical, 1),
            live(day(22, 20), Severity::Degraded, 2),
            live(day(23, 20), Severity::Degraded, 3),
            live(day(24, 20), Severity::Watch, 4),
            measured(day(25, 20), lower_bound(5), 5.0),
        ]);

        let server = over(matches, day(20, 0));
        assert_eq!(server.match_count, 4);
        assert_eq!(server.troubled_count, 3);
        let worst = server.worst_incident.unwrap();
        assert_eq!((worst.status, worst.match_number), (Severity::Degraded, 3));
        assert_eq!(server.last_incident.unwrap().match_number, 4);
    }

    #[test]
    fn incidents_carry_the_status_of_their_match() {
        let mut matches = history(6, lower_bound(5), 5.0);
        matches.extend([
            measured(day(14, 20), lower_bound(5), 44.0),
            measured(day(21, 20), lower_bound(5), 5.0),
        ]);

        let assessed = assessments(&matches);
        let incident = only(matches).last_incident.unwrap();
        let assessment = &assessed[&SampleId::Trace(day(14, 20).timestamp())];

        assert_eq!(incident.status, assessment.status);
        assert_eq!(incident.usual, assessment.usual);
        assert_eq!(incident.status, Severity::Watch);
    }

    #[test]
    fn server_not_played_recently_keeps_its_usual() {
        let server = only(history(6, lower_bound(5), 5.0));

        assert_eq!(server.match_count, 0);
        assert_eq!(server.recent, None);
        assert_eq!(server.status, None);
        assert_eq!(server.basis, Some(lower_bound(5)));
        assert_eq!(
            server.usual,
            UsualPing {
                median_ms: Some(5.0),
                sample_count: 6,
            }
        );
        assert_eq!(server.last_played_at, day(10, 6).to_rfc3339());
    }

    #[test]
    fn servers_are_grouped_by_game_operator_and_last_router_city() {
        let unknown = |ip: &str| Server {
            ip: ip.to_string(),
            ..Server::default()
        };
        let servers = summarize_servers(
            &[
                played("VALORANT", riot(RIOT_PARIS, Some("Paris")), day(21, 20)),
                played("VALORANT", riot("162.249.72.1", Some("Paris")), day(22, 20)),
                played(
                    "VALORANT",
                    riot("162.249.72.9", Some("Frankfurt")),
                    day(18, 20),
                ),
                played("League of Legends", riot(RIOT, Some("Paris")), day(23, 20)),
                played("Counter-Strike 2", unknown("155.133.226.70"), day(19, 20)),
                played("Counter-Strike 2", unknown("155.133.226.71"), day(19, 21)),
            ],
            since(),
            now(),
        );

        type Row<'a> = (
            &'a str,
            Option<u32>,
            Option<&'a str>,
            Vec<&'a str>,
            u32,
            Option<Severity>,
        );
        let rows: Vec<Row> = servers
            .iter()
            .map(|s| {
                (
                    s.game_name.as_str(),
                    s.asn,
                    s.city.as_deref(),
                    s.ips.iter().map(String::as_str).collect(),
                    s.match_count,
                    s.status,
                )
            })
            .collect();
        assert_eq!(
            rows,
            vec![
                (
                    "League of Legends",
                    Some(6507),
                    Some("Paris"),
                    vec![RIOT],
                    1,
                    Some(Severity::Unmeasured)
                ),
                (
                    "VALORANT",
                    Some(6507),
                    Some("Paris"),
                    vec!["162.249.72.1", RIOT_PARIS],
                    2,
                    Some(Severity::Unmeasured)
                ),
                (
                    "Counter-Strike 2",
                    None,
                    None,
                    vec!["155.133.226.71"],
                    0,
                    None
                ),
                (
                    "Counter-Strike 2",
                    None,
                    None,
                    vec!["155.133.226.70"],
                    0,
                    None
                ),
                (
                    "VALORANT",
                    Some(6507),
                    Some("Frankfurt"),
                    vec!["162.249.72.9"],
                    0,
                    None
                ),
            ]
        );
        assert!(servers
            .iter()
            .all(|s| s.basis.is_none() && s.recent.is_none()));
    }

    #[tokio::test]
    async fn summary_counts_each_trace_once_and_names_the_last_router() {
        let pool = create_test_pool().await;
        session(&pool, 1, "VALORANT", 0).await;
        for (n, port) in [7036, 7108, 7220].into_iter().enumerate() {
            let from = n as i64 * 1900;
            period(&pool, 1, RIOT, port, (from, from + 1800)).await;
        }
        trace(
            &pool,
            1,
            RIOT,
            40,
            &[
                hop(1, "192.168.1.254", 0.6),
                hop(2, "77.136.10.6", 3.6),
                hop(3, "87.245.233.46", 75.0),
                silent(4),
            ],
        )
        .await;
        session(&pool, 2, "VALORANT", -86_400 * 5).await;
        period(
            &pool,
            2,
            RIOT_PARIS,
            7300,
            (-86_400 * 5, -86_400 * 5 + 1800),
        )
        .await;
        trace(
            &pool,
            2,
            RIOT_PARIS,
            -86_400 * 5 + 30,
            &[
                hop(1, "192.168.1.254", 0.6),
                hop(2, "77.136.10.6", 3.6),
                hop(3, "87.245.233.46", 17.0),
                hop(4, RIOT_PARIS, 18.0),
            ],
        )
        .await;
        operator(&pool, RIOT, "AS6507", "Riot Games, Inc", None).await;
        operator(
            &pool,
            RIOT_PARIS,
            "AS6507",
            "Riot Games, Inc",
            Some("Dublin"),
        )
        .await;
        operator(
            &pool,
            "87.245.233.46",
            "AS9002",
            "RETN Limited",
            Some("Paris"),
        )
        .await;
        operator(&pool, "77.136.10.6", "AS15557", "SFR SA", None).await;

        let summary = server_summary(
            &AnalyticsRepository::new(pool.clone()),
            &IpPeriodRepository::new(pool.clone()),
            &TracerouteRepository::new(pool.clone()),
            None,
            Some(&IpMetadataRepository::new(pool.clone())),
            Utc.with_ymd_and_hms(2026, 9, 20, 0, 0, 0).unwrap(),
            Utc.with_ymd_and_hms(2026, 9, 27, 0, 0, 0).unwrap(),
        )
        .await
        .unwrap();

        assert_eq!(summary.since, "2026-09-20T00:00:00Z");
        assert_eq!(
            (
                summary.recent_days,
                summary.usual_max_samples,
                summary.usual_min_samples
            ),
            (7, 20, 5)
        );
        assert_eq!(summary.servers.len(), 1);
        let server = &summary.servers[0];
        assert_eq!(server.game_name, "VALORANT");
        assert_eq!(server.asn, Some(6507));
        assert_eq!(server.operator.as_deref(), Some("Riot Games, Inc"));
        assert_eq!(server.city.as_deref(), Some("Paris"));
        assert_eq!(server.ips, vec![RIOT.to_string(), RIOT_PARIS.to_string()]);
        assert_eq!(server.match_count, 3);
        assert_eq!(server.last_played_at, at(3800));
        assert_eq!(
            server.basis,
            Some(PingBasis {
                source: PingSource::Trace,
                at_destination: false,
                measured_hop: Some(3),
                measured_asn: Some(9002),
                server_ip: None,
            })
        );
        assert_eq!(
            server.recent,
            Some(RecentPing {
                median_ms: 75.0,
                loss_pct: 0.0,
                sample_count: 1,
            })
        );
        assert_eq!(server.usual, UsualPing::default());
        assert_eq!(server.status, Some(Severity::Watch));
        let incident = server.last_incident.as_ref().unwrap();
        assert_eq!((incident.session_id, incident.match_number), (1, 1));
        assert_eq!(incident.started_at, at(0));
        assert_eq!(parse(&incident.measured_at), parse(&at(40)));
        assert_eq!(incident.basis, server.basis.clone().unwrap());
        assert_eq!(incident.usual, UsualPing::default());
        assert_eq!(incident.cause, IncidentCause::Latency);
    }

    #[tokio::test]
    async fn summary_without_sessions_is_empty() {
        let pool = create_test_pool().await;

        let summary = server_summary(
            &AnalyticsRepository::new(pool.clone()),
            &IpPeriodRepository::new(pool.clone()),
            &TracerouteRepository::new(pool.clone()),
            None,
            None,
            Utc.with_ymd_and_hms(2026, 9, 20, 0, 0, 0).unwrap(),
            Utc.with_ymd_and_hms(2026, 9, 27, 0, 0, 0).unwrap(),
        )
        .await
        .unwrap();

        assert!(summary.servers.is_empty());
    }
}
