use crate::config;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use std::path::Path;
use std::str::FromStr;
use thiserror::Error;

pub mod analytics;
pub mod felt_lags;
pub mod game_pings;
pub mod games;
pub mod hops;
pub mod ip_metadata;
pub mod ip_periods;
pub mod live_probes;
pub mod match_incidents;
pub mod sessions;
pub mod shared_reports;
pub mod storage;
pub mod traceroutes;

pub use analytics::get_analytics_repository;
pub use felt_lags::get_felt_lag_repository;
pub use game_pings::get_game_ping_repository;
pub use games::get_game_repository;
pub use hops::get_hop_repository;
pub use ip_metadata::get_ip_metadata_repository;
pub use ip_periods::get_ip_period_repository;
pub use live_probes::get_live_probe_repository;
pub use match_incidents::get_match_incident_repository;
pub use sessions::get_session_repository;
pub use shared_reports::get_shared_report_repository;
pub use storage::get_storage_repository;
pub use traceroutes::get_traceroute_repository;

#[derive(Debug, Error)]
pub enum DbError {
    #[error("{0}")]
    Sqlx(#[from] sqlx::Error),

    #[error("Migration failed: {0}")]
    Migration(#[from] sqlx::migrate::MigrateError),

    #[error("{0}")]
    Io(#[from] std::io::Error),

    #[error("Validation error: {0}")]
    Validation(String),
}

pub async fn init_database(app_data_dir: &Path) -> Result<SqlitePool, DbError> {
    let db_path = app_data_dir.join("gameroute.db");

    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let db_url = format!("sqlite:{}?mode=rwc", db_path.display());
    let opts = SqliteConnectOptions::from_str(&db_url)?
        .pragma("journal_mode", "WAL")
        .pragma("foreign_keys", "ON");

    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .acquire_timeout(config::DB_CONNECT_TIMEOUT)
        .connect_with(opts)
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?;

    log::info!("Database initialized at {:?}", db_path);
    Ok(pool)
}

pub fn init_repositories(pool: &SqlitePool) {
    sessions::init_session_repository(pool.clone());
    ip_periods::init_ip_period_repository(pool.clone());
    traceroutes::init_traceroute_repository(pool.clone());
    hops::init_hop_repository(pool.clone());
    ip_metadata::init_ip_metadata_repository(pool.clone());
    games::init_game_repository(pool.clone());
    analytics::init_analytics_repository(pool.clone());
    storage::init_storage_repository(pool.clone());
    game_pings::init_game_ping_repository(pool.clone());
    live_probes::init_live_probe_repository(pool.clone());
    match_incidents::init_match_incident_repository(pool.clone());
    shared_reports::init_shared_report_repository(pool.clone());
    felt_lags::init_felt_lag_repository(pool.clone());
}

#[cfg(test)]
pub async fn create_test_pool() -> SqlitePool {
    let opts = SqliteConnectOptions::from_str("sqlite::memory:")
        .expect("Failed to parse test DB URL")
        .pragma("journal_mode", "WAL")
        .pragma("foreign_keys", "ON");

    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(opts)
        .await
        .expect("Failed to create in-memory database");

    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("Failed to run migrations");

    pool
}
