use super::live_status::MatchIncident;
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct FeltLag {
    pub id: i64,
    pub session_id: i64,
    pub felt_at: String,
    pub precise: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LagTrace {
    Loss,
    Spike,
    Clear,
    Unmeasured,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LagFinding {
    pub trace: LagTrace,
    pub at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeltLagReview {
    pub id: i64,
    pub felt_at: String,
    pub game: LagFinding,
    pub home: LagFinding,
    pub network: LagFinding,
    pub incident: Option<MatchIncident>,
}
