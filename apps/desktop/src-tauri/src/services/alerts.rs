use std::sync::{Mutex, PoisonError};

use chrono::{DateTime, Duration, Utc};
use tauri::{AppHandle, Emitter, Manager};

use super::alert_text::{compose, compose_session, Fault, Locale, SessionFacts, SessionTrouble};
use super::app_settings::SettingsStore;
use super::matches::SessionOutcome;
use super::tray::show_main_window;
use super::usual::parse;
use crate::config::{ALERT_COOLDOWN_SECS, ALERT_CRITICAL_SECS};
use crate::models::live_status::{LiveState, LiveStatus};
use crate::models::settings::{AppSettings, RecapMode};
use crate::models::severity::Severity;

const UPDATE_PAGE: &str = "update";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Alert {
    pub title: String,
    pub body: String,
    pub page: String,
}

pub trait Notifier: Send + Sync {
    fn notify(&self, alert: &Alert) -> Result<(), String>;
}

pub struct SystemNotifier {
    app: AppHandle,
}

impl SystemNotifier {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

fn open_page(app: &AppHandle, page: &str) {
    show_main_window(app);
    if let Err(e) = app.emit("notification-opened", page) {
        log::warn!("Failed to emit notification-opened: {}", e);
    }
}

#[cfg(windows)]
impl Notifier for SystemNotifier {
    fn notify(&self, alert: &Alert) -> Result<(), String> {
        use tauri_winrt_notification::Toast;

        let app_id = if tauri::is_dev() {
            Toast::POWERSHELL_APP_ID
        } else {
            &self.app.config().identifier
        };
        let app = self.app.clone();
        let page = alert.page.clone();
        Toast::new(app_id)
            .title(&alert.title)
            .text1(&alert.body)
            .sound(None)
            .on_activated(move |_| {
                open_page(&app, &page);
                Ok(())
            })
            .show()
            .map_err(|e| e.to_string())
    }
}

#[cfg(not(windows))]
impl Notifier for SystemNotifier {
    fn notify(&self, alert: &Alert) -> Result<(), String> {
        use tauri_plugin_notification::NotificationExt;

        self.app
            .notification()
            .builder()
            .title(&alert.title)
            .body(&alert.body)
            .show()
            .map_err(|e| e.to_string())
    }
}

type MatchKey = (i64, String);

#[derive(Default)]
struct Memory {
    alerted: Option<MatchKey>,
    last_alert_at: Option<DateTime<Utc>>,
}

pub struct AlertService {
    memory: Mutex<Memory>,
    notifier: Box<dyn Notifier>,
}

impl AlertService {
    pub fn new(notifier: Box<dyn Notifier>) -> Self {
        Self {
            memory: Mutex::new(Memory::default()),
            notifier,
        }
    }

    pub fn observe(&self, status: &LiveStatus, settings: &AppSettings, now: DateTime<Utc>) -> bool {
        let alerts = &settings.alerts;
        if !alerts.critical_alert || alerts.do_not_disturb {
            return false;
        }
        let Some((key, seconds)) = critical_for(status, now) else {
            return false;
        };
        let locale = Locale::from_code(settings.locale.as_deref());
        let Some(alert) = alert_for(status, seconds, locale) else {
            return false;
        };
        {
            let mut memory = self.memory.lock().unwrap_or_else(PoisonError::into_inner);
            if memory.alerted.as_ref() == Some(&key) {
                return false;
            }
            if memory
                .last_alert_at
                .is_some_and(|at| now - at < Duration::seconds(ALERT_COOLDOWN_SECS))
            {
                return false;
            }
            memory.alerted = Some(key);
            memory.last_alert_at = Some(now);
        }
        if let Err(e) = self.notifier.notify(&alert) {
            log::warn!("Failed to show the critical alert: {}", e);
        }
        true
    }

    pub fn session_ended(
        &self,
        session_id: i64,
        game: &str,
        outcome: SessionOutcome,
        settings: &AppSettings,
    ) -> bool {
        let wanted = match settings.alerts.session_recap {
            RecapMode::Always => true,
            RecapMode::Changed => outcome.trouble.is_some(),
            RecapMode::Never => false,
        };
        if !wanted || outcome.measured == 0 {
            return false;
        }
        let status = outcome.status;
        let text = compose_session(
            Locale::from_code(settings.locale.as_deref()),
            &SessionFacts {
                game: game.to_string(),
                matches: outcome.measured,
                unmeasured: outcome.pending,
                trouble: outcome.trouble.map(|trouble| SessionTrouble {
                    affected: trouble.affected,
                    single_place: trouble.single_place,
                    fault: Fault {
                        status,
                        cause: trouble.cause,
                        zone: trouble.zone,
                        operator: trouble.operator,
                    },
                }),
            },
        );
        let alert = Alert {
            title: text.title,
            body: text.body,
            page: format!("/sessions/{session_id}"),
        };
        if let Err(e) = self.notifier.notify(&alert) {
            log::warn!("Failed to show the session summary: {}", e);
        }
        true
    }
}

impl AlertService {
    pub fn update_available(&self, title: String, body: String) -> bool {
        let alert = Alert {
            title,
            body,
            page: UPDATE_PAGE.to_string(),
        };
        match self.notifier.notify(&alert) {
            Ok(()) => true,
            Err(e) => {
                log::warn!("Failed to announce the update: {}", e);
                false
            }
        }
    }
}

fn critical_for(status: &LiveStatus, now: DateTime<Utc>) -> Option<(MatchKey, i64)> {
    if status.state != LiveState::Live || status.status != Severity::Critical {
        return None;
    }
    let since = parse(status.status_since.as_deref()?)?;
    let seconds = (now - since.with_timezone(&Utc)).num_seconds();
    if seconds < ALERT_CRITICAL_SECS {
        return None;
    }
    let started = status.match_started_at.clone()?;
    Some(((status.session_id, started), seconds))
}

fn alert_for(status: &LiveStatus, seconds: i64, locale: Locale) -> Option<Alert> {
    let primary = status.primary.as_ref()?;
    let fault = status.fault.as_ref();
    let text = compose(
        locale,
        &Fault {
            status: status.status,
            cause: Some(status.cause.or(primary.cause)?),
            zone: fault.map(|fault| fault.zone),
            operator: fault.and_then(|fault| fault.operator.clone()),
        },
        seconds,
    );
    Some(Alert {
        title: text.title,
        body: text.body,
        page: "/live".to_string(),
    })
}

pub fn watch(app: &AppHandle, status: &LiveStatus) {
    let (Some(service), Some(store)) = (
        app.try_state::<AlertService>(),
        app.try_state::<SettingsStore>(),
    ) else {
        return;
    };
    service.observe(status, &store.get(), Utc::now());
}

pub fn wants_session_recap(app: &AppHandle) -> bool {
    app.try_state::<SettingsStore>()
        .is_some_and(|store| store.get().alerts.session_recap != RecapMode::Never)
}

pub fn session_ended(app: &AppHandle, session_id: i64, game: &str, outcome: SessionOutcome) {
    let (Some(service), Some(store)) = (
        app.try_state::<AlertService>(),
        app.try_state::<SettingsStore>(),
    ) else {
        return;
    };
    service.session_ended(session_id, game, outcome, &store.get());
}

pub fn update_available(app: &AppHandle, title: String, body: String) -> bool {
    app.try_state::<AlertService>()
        .is_some_and(|service| service.update_available(title, body))
}

#[cfg(test)]
mod tests;
