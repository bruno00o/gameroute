use crate::db::DbError;
use crate::models::live_probe::LiveProbeSlice;
use sqlx::sqlite::SqlitePool;
use std::sync::{Arc, OnceLock};

pub struct LiveProbeRepository {
    pool: SqlitePool,
}

impl LiveProbeRepository {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    pub async fn insert_slices(&self, slices: &[LiveProbeSlice]) -> Result<u64, DbError> {
        let mut inserted = 0;
        let mut tx = self.pool.begin().await?;
        for slice in slices {
            let result = sqlx::query(
                "INSERT OR IGNORE INTO live_probe_slices
                    (session_id, source, started_at, address, host, ttl, server_ip, reply_ip, at_destination,
                     region, provider, sent, received, rtt_min, rtt_median, rtt_max, jitter_ms)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)",
            )
            .bind(slice.session_id)
            .bind(slice.source.as_str())
            .bind(&slice.started_at)
            .bind(&slice.address)
            .bind(&slice.host)
            .bind(slice.ttl)
            .bind(&slice.server_ip)
            .bind(&slice.reply_ip)
            .bind(slice.at_destination)
            .bind(&slice.region)
            .bind(&slice.provider)
            .bind(slice.sent)
            .bind(slice.received)
            .bind(slice.rtt_min)
            .bind(slice.rtt_median)
            .bind(slice.rtt_max)
            .bind(slice.jitter_ms)
            .execute(&mut *tx)
            .await?;
            inserted += result.rows_affected();
        }
        tx.commit().await?;
        Ok(inserted)
    }

    pub async fn get_slices_for_session(
        &self,
        session_id: i64,
    ) -> Result<Vec<LiveProbeSlice>, DbError> {
        sqlx::query_as::<_, LiveProbeSlice>(
            "SELECT session_id, source, started_at, address, host, ttl, server_ip, reply_ip, at_destination,
                    region, provider, sent, received, rtt_min, rtt_median, rtt_max, jitter_ms
             FROM live_probe_slices
             WHERE session_id = $1
             ORDER BY started_at ASC, id ASC",
        )
        .bind(session_id)
        .fetch_all(&self.pool)
        .await
        .map_err(Into::into)
    }
}

#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct MatchProbes {
    pub period_id: i64,
    pub sent: i64,
    pub received: i64,
}

#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct GameSlice {
    pub game_name: String,
    #[sqlx(flatten)]
    pub slice: LiveProbeSlice,
}

impl LiveProbeRepository {
    pub async fn get_match_probes(
        &self,
        session_ids: &[i64],
    ) -> Result<Vec<MatchProbes>, DbError> {
        sqlx::query_as::<_, MatchProbes>(
            "SELECT p.id AS period_id, SUM(l.sent) AS sent, SUM(l.received) AS received
             FROM ip_periods p
             CROSS JOIN live_probe_slices l
                ON l.session_id = p.session_id
               AND l.source = 'floor'
               AND l.started_at >= strftime('%Y-%m-%dT%H:%M:%S', p.started_at)
               AND l.started_at <= strftime('%Y-%m-%dT%H:%M:%S', p.ended_at)
               AND l.server_ip = p.ip
             WHERE p.is_game_server = 1
               AND p.session_id IN (SELECT value FROM json_each($1))
             GROUP BY p.id",
        )
        .bind(serde_json::to_string(session_ids).unwrap_or_default())
        .fetch_all(&self.pool)
        .await
        .map_err(Into::into)
    }

    pub async fn get_path_slices(
        &self,
        since: &str,
        except_session: i64,
    ) -> Result<Vec<GameSlice>, DbError> {
        sqlx::query_as::<_, GameSlice>(
            "SELECT s.game_name, l.session_id, l.source, l.started_at, l.address, l.host, l.ttl,
                    l.server_ip, l.reply_ip, l.at_destination, l.region, l.provider, l.sent,
                    l.received, l.rtt_min, l.rtt_median, l.rtt_max, l.jitter_ms
             FROM live_probe_slices l
             JOIN sessions s ON s.id = l.session_id
             WHERE l.source IN ('floor', 'gateway', 'isp_edge')
               AND l.started_at >= $1
               AND l.session_id != $2
             ORDER BY l.started_at ASC, l.id ASC",
        )
        .bind(since)
        .bind(except_session)
        .fetch_all(&self.pool)
        .await
        .map_err(Into::into)
    }
}

static LIVE_PROBE_REPOSITORY: OnceLock<Arc<LiveProbeRepository>> = OnceLock::new();

pub fn init_live_probe_repository(pool: SqlitePool) {
    let repo = LiveProbeRepository::new(pool);
    let _ = LIVE_PROBE_REPOSITORY.set(Arc::new(repo));
    log::info!("Live probe repository initialized");
}

pub fn get_live_probe_repository() -> Option<Arc<LiveProbeRepository>> {
    LIVE_PROBE_REPOSITORY.get().cloned()
}

#[cfg(test)]
pub mod fixtures {
    use super::*;
    use crate::models::insights::PingSource;

    pub fn floor_slice(
        session_id: i64,
        started_at: &str,
        median: f64,
        received: i64,
    ) -> LiveProbeSlice {
        LiveProbeSlice {
            session_id,
            source: PingSource::Floor,
            started_at: started_at.to_string(),
            address: "162.249.72.5".to_string(),
            host: None,
            ttl: Some(5),
            server_ip: Some("162.249.72.5".to_string()),
            reply_ip: Some("194.6.150.68".to_string()),
            at_destination: false,
            region: None,
            provider: None,
            sent: 10,
            received,
            rtt_min: Some(median - 0.5),
            rtt_median: Some(median),
            rtt_max: Some(median + 1.0),
            jitter_ms: Some(0.4),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fixtures::floor_slice;
    use super::*;
    use crate::db::create_test_pool;
    use crate::db::ip_periods::IpPeriodRepository;
    use crate::db::sessions::SessionRepository;
    use crate::models::flow_kind::FlowKind;
    use crate::models::insights::PingSource;
    use crate::models::ip_period::IpPeriodData;

    #[tokio::test]
    async fn slices_are_stored_once_and_go_away_with_their_session() {
        let pool = create_test_pool().await;
        let repo = LiveProbeRepository::new(pool.clone());
        let sessions = SessionRepository::new(pool);
        let id = sessions
            .insert_session("VALORANT", "2026-10-08T20:00:00Z")
            .await
            .unwrap();

        let first = floor_slice(id, "2026-10-08T20:05:00.000Z", 4.6, 10);
        let second = floor_slice(id, "2026-10-08T20:05:10.000Z", 4.8, 9);
        assert_eq!(
            repo.insert_slices(&[first.clone(), second.clone()])
                .await
                .unwrap(),
            2
        );
        assert_eq!(
            repo.insert_slices(std::slice::from_ref(&second))
                .await
                .unwrap(),
            0
        );
        assert_eq!(
            repo.get_slices_for_session(id).await.unwrap(),
            vec![first, second]
        );

        sessions.delete_session(id).await.unwrap();
        assert!(repo.get_slices_for_session(id).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn match_probes_only_count_the_last_router_during_the_match() {
        let pool = create_test_pool().await;
        let repo = LiveProbeRepository::new(pool.clone());
        let periods = IpPeriodRepository::new(pool.clone());
        let id = SessionRepository::new(pool)
            .insert_session("VALORANT", "2026-10-08T20:00:00Z")
            .await
            .unwrap();
        let mut data = IpPeriodData::new(
            id,
            "162.249.72.5".to_string(),
            "UDP".to_string(),
            7220,
            "2026-10-08T20:05:00.187066600+00:00".to_string(),
            100,
        );
        data.ended_at = "2026-10-08T20:06:00.198002400+00:00".to_string();
        let period = periods.insert_period(&data).await.unwrap();
        periods.set_flow_kind(period, FlowKind::Game).await.unwrap();

        let region = LiveProbeSlice {
            source: PingSource::Region,
            ..floor_slice(id, "2026-10-08T20:05:20.000Z", 4.0, 0)
        };
        let elsewhere = LiveProbeSlice {
            server_ip: Some("185.40.64.1".to_string()),
            address: "185.40.64.1".to_string(),
            ..floor_slice(id, "2026-10-08T20:05:20.000Z", 4.0, 0)
        };
        repo.insert_slices(&[
            floor_slice(id, "2026-10-08T20:04:50.000Z", 4.6, 0),
            floor_slice(id, "2026-10-08T20:05:10.000Z", 4.6, 10),
            floor_slice(id, "2026-10-08T20:05:20.000Z", 4.6, 9),
            floor_slice(id, "2026-10-08T20:06:10.000Z", 4.6, 0),
            region,
            elsewhere,
        ])
        .await
        .unwrap();

        assert_eq!(
            repo.get_match_probes(&[id]).await.unwrap(),
            vec![MatchProbes {
                period_id: period,
                sent: 20,
                received: 19,
            }]
        );
        assert!(repo.get_match_probes(&[id + 1]).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn path_slices_skip_the_current_session_and_region_beacons() {
        let pool = create_test_pool().await;
        let repo = LiveProbeRepository::new(pool.clone());
        let sessions = SessionRepository::new(pool);
        let past = sessions
            .insert_session("VALORANT", "2026-10-07T20:00:00Z")
            .await
            .unwrap();
        let current = sessions
            .insert_session("VALORANT", "2026-10-08T20:00:00Z")
            .await
            .unwrap();
        let gateway = LiveProbeSlice {
            source: PingSource::Gateway,
            address: "192.168.1.254".to_string(),
            ttl: None,
            ..floor_slice(past, "2026-10-07T20:05:00.000Z", 0.6, 10)
        };
        let region = LiveProbeSlice {
            source: PingSource::Region,
            ..floor_slice(past, "2026-10-07T20:05:00.000Z", 5.0, 10)
        };
        repo.insert_slices(&[
            floor_slice(past, "2026-10-07T20:05:00.000Z", 4.6, 10),
            gateway.clone(),
            region,
            floor_slice(past, "2026-10-01T20:05:00.000Z", 4.6, 10),
            floor_slice(current, "2026-10-08T20:05:00.000Z", 9.0, 10),
        ])
        .await
        .unwrap();

        let slices = repo
            .get_path_slices("2026-10-05T00:00:00Z", current)
            .await
            .unwrap();
        let sources: Vec<PingSource> = slices.iter().map(|s| s.slice.source).collect();
        assert_eq!(sources, vec![PingSource::Floor, PingSource::Gateway]);
        assert!(slices.iter().all(|s| s.game_name == "VALORANT"));
        assert_eq!(slices[1].slice, gateway);
    }
}
