use super::live_status::FaultZone;
use super::severity::Severity;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ServerStability {
    pub ip: String,
    pub asn: Option<String>,
    pub isp: Option<String>,
    pub country: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub avg_latency: Option<f64>,
    pub avg_packet_loss: Option<f64>,
    pub traceroute_count: i64,
    pub problem_hop_ratio: f64,
    pub is_game_server: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PingSource {
    Trace,
    Game,
    GameRegion,
    Floor,
    Region,
    Gateway,
    IspEdge,
}

impl PingSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Trace => "trace",
            Self::Game => "game",
            Self::GameRegion => "game_region",
            Self::Floor => "floor",
            Self::Region => "region",
            Self::Gateway => "gateway",
            Self::IspEdge => "isp_edge",
        }
    }
}

impl TryFrom<String> for PingSource {
    type Error = String;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        match value.as_str() {
            "trace" => Ok(Self::Trace),
            "game" => Ok(Self::Game),
            "game_region" => Ok(Self::GameRegion),
            "floor" => Ok(Self::Floor),
            "region" => Ok(Self::Region),
            "gateway" => Ok(Self::Gateway),
            "isp_edge" => Ok(Self::IspEdge),
            _ => Err(format!("unknown ping source {value}")),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PingBasis {
    pub source: PingSource,
    pub at_destination: bool,
    pub measured_hop: Option<i32>,
    pub measured_asn: Option<u32>,
    pub server_ip: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentPing {
    pub median_ms: f64,
    pub loss_pct: f64,
    pub sample_count: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsualPing {
    pub median_ms: Option<f64>,
    pub sample_count: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IncidentCause {
    Latency,
    Loss,
    Jitter,
}

impl IncidentCause {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Latency => "latency",
            Self::Loss => "loss",
            Self::Jitter => "jitter",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerIncident {
    pub session_id: i64,
    pub match_number: u32,
    pub started_at: String,
    pub measured_at: String,
    pub status: Severity,
    pub cause: IncidentCause,
    pub basis: PingBasis,
    pub ping_ms: Option<f64>,
    pub usual: UsualPing,
    pub loss_pct: f64,
    pub jitter_ms: Option<f64>,
    pub zone: Option<FaultZone>,
    pub operator: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSummaryItem {
    pub game_name: String,
    pub asn: Option<u32>,
    pub operator: Option<String>,
    pub city: Option<String>,
    pub ips: Vec<String>,
    pub match_count: u32,
    pub measured_count: u32,
    pub troubled_count: u32,
    pub last_played_at: String,
    pub basis: Option<PingBasis>,
    pub recent: Option<RecentPing>,
    pub usual: UsualPing,
    pub status: Option<Severity>,
    pub cause: Option<IncidentCause>,
    pub last_incident: Option<ServerIncident>,
    pub worst_incident: Option<ServerIncident>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSummary {
    pub since: String,
    pub recent_days: u32,
    pub usual_max_samples: u32,
    pub usual_min_samples: u32,
    pub servers: Vec<ServerSummaryItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekHourCell {
    pub weekday: u8,
    pub hour: u8,
    pub match_count: u32,
    pub sample_count: u32,
    pub compared_count: u32,
    pub source: Option<PingSource>,
    pub at_least: bool,
    pub median_ms: Option<f64>,
    pub usual_ms: Option<f64>,
    pub over_usual_ms: Option<f64>,
    pub loss_pct: Option<f64>,
    pub status: Severity,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekHourGame {
    pub game_name: String,
    pub match_count: u32,
    pub first_played_at: String,
    pub last_played_at: String,
    pub cells: Vec<WeekHourCell>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekHourGrid {
    pub since: String,
    pub slot_hours: u8,
    pub usual_min_samples: u32,
    pub games: Vec<WeekHourGame>,
}
