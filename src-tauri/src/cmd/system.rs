use crate::core::{
    notification::{self, PendingFailure},
    routing_status::{self, RoutingState},
    runstate::{RUN_STATE, RunStateView},
};

/// Returns one coherent core/service snapshot instead of independently refreshed state.
#[tauri::command]
#[specta::specta]
pub async fn get_runtime_state() -> Result<RunStateView, String> {
    Ok(RUN_STATE.settled().await.to_view())
}

/// Shared by the window button and the tray icon, so both always agree.
#[tauri::command]
#[specta::specta]
pub async fn get_routing_status() -> RoutingState {
    routing_status::current().await
}

/// The window button and the tray menu switch G Verge through this one path.
#[tauri::command]
#[specta::specta]
pub async fn set_routing_enabled(enable: bool) -> Result<(), String> {
    routing_status::set_enabled(enable).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_pending_failures() -> Vec<PendingFailure> {
    notification::pending_failures()
}
