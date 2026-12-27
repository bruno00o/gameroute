use crate::db::DbError;
use crate::models::felt_lag::FeltLag;
use sqlx::sqlite::SqlitePool;
use std::sync::{Arc, OnceLock};

pub struct FeltLagRepository {
    pool: SqlitePool,
}

impl FeltLagRepository {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    pub async fn insert(
        &self,
        session_id: i64,
        felt_at: &str,
        precise: bool,
    ) -> Result<FeltLag, DbError> {
        Ok(sqlx::query_as::<_, FeltLag>(
            "INSERT INTO felt_lags (session_id, felt_at, precise)
             VALUES ($1, $2, $3)
             RETURNING id, session_id, felt_at, precise",
        )
        .bind(session_id)
        .bind(felt_at)
        .bind(precise)
        .fetch_one(&self.pool)
        .await?)
    }

    pub async fn list_for_session(&self, session_id: i64) -> Result<Vec<FeltLag>, DbError> {
        Ok(sqlx::query_as::<_, FeltLag>(
            "SELECT id, session_id, felt_at, precise
             FROM felt_lags
             WHERE session_id = $1
             ORDER BY felt_at ASC, id ASC",
        )
        .bind(session_id)
        .fetch_all(&self.pool)
        .await?)
    }

    pub async fn delete(&self, id: i64) -> Result<(), DbError> {
        sqlx::query("DELETE FROM felt_lags WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

static FELT_LAG_REPOSITORY: OnceLock<Arc<FeltLagRepository>> = OnceLock::new();

pub fn init_felt_lag_repository(pool: SqlitePool) {
    let _ = FELT_LAG_REPOSITORY.set(Arc::new(FeltLagRepository::new(pool)));
    log::info!("Felt lag repository initialized");
}

pub fn get_felt_lag_repository() -> Option<Arc<FeltLagRepository>> {
    FELT_LAG_REPOSITORY.get().cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::create_test_pool;
    use crate::db::sessions::SessionRepository;

    #[tokio::test]
    async fn a_felt_lag_lives_and_dies_with_its_session() {
        let pool = create_test_pool().await;
        let sessions = SessionRepository::new(pool.clone());
        let lags = FeltLagRepository::new(pool);
        let session = sessions
            .insert_session("VALORANT", "2026-12-25T20:39:00Z")
            .await
            .unwrap();

        let late = lags
            .insert(session, "2026-12-25T22:08:00.000Z", false)
            .await
            .unwrap();
        let early = lags
            .insert(session, "2026-12-25T22:00:25.000Z", true)
            .await
            .unwrap();
        assert_eq!(
            lags.list_for_session(session).await.unwrap(),
            vec![early.clone(), late.clone()]
        );

        lags.delete(late.id).await.unwrap();
        assert_eq!(lags.list_for_session(session).await.unwrap(), vec![early]);

        sessions.delete_session(session).await.unwrap();
        assert!(lags.list_for_session(session).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_lag_needs_a_known_session() {
        let lags = FeltLagRepository::new(create_test_pool().await);
        assert!(lags
            .insert(42, "2026-12-25T22:08:00.000Z", true)
            .await
            .is_err());
    }
}
