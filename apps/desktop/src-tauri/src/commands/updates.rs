use tauri::{AppHandle, Manager};

use crate::services::alerts;

#[tauri::command]
pub fn announce_update(app: AppHandle, title: String, body: String) -> bool {
    let watched = app
        .get_webview_window("main")
        .is_some_and(|window| window.is_focused().unwrap_or(false));
    !watched && alerts::update_available(&app, title, body)
}
