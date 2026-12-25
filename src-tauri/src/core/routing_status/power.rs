//! Switching G Verge on and off, shared by the window button and the tray menu so both behave the same.

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use clash_verge_logging::logging_error;

use crate::cmd::{self, ServiceInstallOutcome};
use crate::config::{Config, IVerge};
use crate::core::handle::Handle;
use crate::core::manager::{CoreManager, RunningMode};
use crate::core::notify::{Refresh, announce};
use crate::core::runstate::RUN_STATE;
use crate::{Type, feat, logging};

static SWITCHING: AtomicBool = AtomicBool::new(false);
static TARGET: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
const OS: &str = "Windows";
#[cfg(not(target_os = "windows"))]
const OS: &str = "macOS";

#[cfg(target_os = "windows")]
const SERVICE_REFUSED: &str =
    "Windows не разрешила G Verge управлять подключениями. Включи еще раз и ответь «Да» в окне Windows.";
#[cfg(not(target_os = "windows"))]
const SERVICE_REFUSED: &str =
    "macOS не разрешила G Verge управлять подключениями. Включи еще раз и подтверди запрос macOS паролем.";

pub const ALREADY_SWITCHING: &str = "G Verge уже переключается. Подожди несколько секунд.";

pub const NOT_SET_UP: &str = "Сначала добавь VPN в разделе «Мои VPN» и нажми «Сохранить выбор».";

/// The state a running switch is heading to, so the tray can show it in progress.
pub fn switching() -> Option<bool> {
    SWITCHING
        .load(Ordering::Acquire)
        .then(|| TARGET.load(Ordering::Acquire))
}

/// Errors are sentences for the owner; the caller shows them where the click happened.
pub async fn set_enabled(enable: bool) -> Result<(), String> {
    if SWITCHING.swap(true, Ordering::AcqRel) {
        return Err(ALREADY_SWITCHING.into());
    }
    TARGET.store(enable, Ordering::Release);
    super::publish().await;
    let result = if enable { turn_on().await } else { turn_off().await };
    SWITCHING.store(false, Ordering::Release);
    announce(Refresh::Verge);
    // The result is what the core reports now, not what was asked.
    super::check().await;
    super::publish().await;
    let switched_on = Config::verge().await.latest_arc().enable_tun_mode.unwrap_or(false);
    crate::core::connection_watch::sync(switched_on).await;
    result
}

/// Done only when the core confirms the tunnel is closed. Each step is stronger than the last: the config
/// reload, a core replaced by the service, and removing the service, which ends its core with it.
async fn turn_off() -> Result<(), String> {
    if patch_tun(false).await.is_err() {
        // Saved even when the core refused the config, so no later start brings the tunnel back.
        logging_error!(Type::ProxyMode, Config::disable_tun_and_persist().await);
    }
    if tunnel_closed().await {
        return Ok(());
    }
    logging!(warn, Type::ProxyMode, "the core kept the tunnel, replacing it");
    logging_error!(Type::Core, CoreManager::global().restart_core().await);
    if tunnel_closed().await {
        return Ok(());
    }
    logging!(
        warn,
        Type::ProxyMode,
        "the service did not close the tunnel, removing the service"
    );
    // Asks for the macOS password or the Windows confirmation.
    logging_error!(
        Type::Service,
        CoreManager::global().uninstall_service_and_start_sidecar().await
    );
    #[cfg(target_os = "macos")]
    crate::utils::resolve::dns::sync_public_dns().await;
    if tunnel_closed().await {
        return Ok(());
    }
    Err(format!(
        "Не удалось выключить G Verge. Нажми «Выключить» еще раз и подтверди запрос {OS}."
    ))
}

async fn tunnel_closed() -> bool {
    wait_for(5, || async { super::engine_tunnel().await == Some(false) }).await
}

async fn turn_on() -> Result<(), String> {
    let result = try_turn_on().await;
    if result.is_err() && Config::verge().await.latest_arc().enable_tun_mode.unwrap_or(false) {
        // A half-enabled state would show as working while traffic still bypasses G Verge.
        logging_error!(Type::ProxyMode, patch_tun(false).await);
    }
    result
}

async fn try_turn_on() -> Result<(), String> {
    if !super::is_set_up().await {
        return Err(NOT_SET_UP.into());
    }
    ensure_privileged_core().await?;
    feat::patch_verge(
        &IVerge {
            enable_tun_mode: Some(true),
            enable_system_proxy: Some(false),
            ..IVerge::default()
        },
        false,
    )
    .await
    .map_err(|error| failure("turn on", &error))?;
    let tunnel = wait_for(15, || async {
        Handle::mihomo()
            .get_base_config()
            .await
            .is_ok_and(|config| config.tun.enable)
    })
    .await;
    if !tunnel {
        // Another VPN that holds the routes is the usual reason, and the owner can fix it.
        if let Some(reason) = cmd::foreign_tunnel().await {
            return Err(reason);
        }
        return Err(format!(
            "{OS} не дала создать подключение. Перезапусти G Verge и включи снова."
        ));
    }
    Ok(())
}

/// The tunnel needs the privileged service; a Sidecar core accepts the setting but cannot open it.
async fn ensure_privileged_core() -> Result<(), String> {
    let mut state = RUN_STATE.settled().await;
    if !state.tun_capable() {
        // Asks for the macOS password or the Windows confirmation.
        if !matches!(cmd::install_service().await, Ok(ServiceInstallOutcome::Installed)) {
            return Err(SERVICE_REFUSED.into());
        }
        state = RUN_STATE.settled().await;
    }
    if state.mode != RunningMode::Service && !state.is_admin {
        logging_error!(Type::Core, CoreManager::global().restart_core().await);
    }
    let ready = wait_for(30, || async {
        let state = RUN_STATE.settled().await;
        (state.mode == RunningMode::Service || state.is_admin) && state.tun_capable()
    })
    .await;
    if !ready {
        return Err("Служба G Verge не запустилась. Перезапусти G Verge и включи снова.".into());
    }
    Ok(())
}

async fn patch_tun(enable: bool) -> Result<(), String> {
    feat::patch_verge(
        &IVerge {
            enable_tun_mode: Some(enable),
            ..IVerge::default()
        },
        false,
    )
    .await
    .map_err(|error| failure(if enable { "turn on" } else { "turn off" }, &error))
}

fn failure(action: &str, error: &anyhow::Error) -> String {
    logging!(error, Type::ProxyMode, "G Verge {action} failed: {error:#}");
    "Не удалось переключить G Verge. Повтори через несколько секунд.".into()
}

async fn wait_for<F, Fut>(seconds: u64, check: F) -> bool
where
    F: Fn() -> Fut,
    Fut: Future<Output = bool>,
{
    for _ in 0..seconds * 2 {
        if check().await {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    false
}
