use super::CommandError;
use crate::db::get_felt_lag_repository;
use crate::models::felt_lag::FeltLag;
use chrono::{DateTime, SecondsFormat, Utc};

fn moment(felt_at: &str) -> Result<String, CommandError> {
    DateTime::parse_from_rfc3339(felt_at)
        .map(|at| {
            at.with_timezone(&Utc)
                .to_rfc3339_opts(SecondsFormat::Millis, true)
        })
        .map_err(|_| CommandError::validation("Invalid lag time"))
}

#[tauri::command]
pub async fn add_felt_lag(
    session_id: i64,
    felt_at: String,
    precise: bool,
) -> Result<FeltLag, CommandError> {
    if session_id <= 0 {
        return Err(CommandError::validation("Invalid session ID"));
    }
    let felt_at = moment(&felt_at)?;
    let repo =
        get_felt_lag_repository().ok_or_else(|| CommandError::repo_not_initialized("FeltLag"))?;

    repo.insert(session_id, &felt_at, precise)
        .await
        .map_err(|e| CommandError::internal(e.to_string()))
}

#[tauri::command]
pub async fn remove_felt_lag(id: i64) -> Result<(), CommandError> {
    let repo =
        get_felt_lag_repository().ok_or_else(|| CommandError::repo_not_initialized("FeltLag"))?;

    repo.delete(id)
        .await
        .map_err(|e| CommandError::internal(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_moment_is_kept_in_utc_whatever_its_offset() {
        assert_eq!(
            moment("2026-12-25T23:00:25+01:00").unwrap(),
            "2026-12-25T22:00:25.000Z"
        );
        assert!(moment("23:00").is_err());
    }
}
