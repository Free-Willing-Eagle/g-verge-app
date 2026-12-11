//! Whether G Verge routes traffic, checked in the background so the tray stays right while the window is closed.

mod power;
mod tracker;

use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use clash_verge_logging::logging_error;
use parking_lot::Mutex;

pub use power::{ALREADY_SWITCHING, NOT_SET_UP, set_enabled, switching};
pub use tracker::RoutingState;
use tracker::Tracker;

use crate::config::Config;
use crate::core::handle::{self, Handle};
use crate::core::manager::{CoreManager, RunningMode};
use crate::core::notification::FrontendEvent;
use crate::core::runstate::RUN_STATE;
use crate::core::tray::Tray;
use crate::process::AsyncHandler;
use crate::{Type, logging};

const CHECK_INTERVAL: Duration = Duration::from_secs(3);
// Any attempt after the first restarts the core instead of reloading the config.
const RESTART_ATTEMPT: u8 = 2;
// Must match `workspaceDescription` in src/services/routing/model.ts.
const WORKSPACE_DESCRIPTION: &str = "personal-routing-workspace-v1";

static TRACKER: LazyLock<Mutex<Tracker>> = LazyLock::new(Default::default);
static STATE: Mutex<RoutingState> = Mutex::new(RoutingState::Off);
static RECOVERING: AtomicBool = AtomicBool::new(false);
static LAST_TUNNEL: AtomicBool = AtomicBool::new(false);
// What the tray and the window were last told, so both change in the same step.
static SHOWN: Mutex<Option<RoutingState>> = Mutex::new(None);

pub fn start() {
    AsyncHandler::spawn(|| async {
        let mut interval = tokio::time::interval(CHECK_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            if handle::Handle::global().is_exiting() {
                break;
            }
            check().await;
        }
    });
}

/// The last checked state, corrected at once for an on/off switch the background check has not seen yet.
/// A tunnel the core still runs after switching off stays `On`: traffic goes through it until it is closed.
pub async fn current() -> RoutingState {
    let requested = Config::verge().await.latest_arc().enable_tun_mode.unwrap_or(false);
    let state = *STATE.lock();
    match (requested, state) {
        (false, RoutingState::On) => RoutingState::On,
        (false, _) => RoutingState::Off,
        (true, RoutingState::Off) => RoutingState::Checking,
        (true, state) => state,
    }
}

pub const fn tooltip(state: RoutingState) -> &'static str {
    match state {
        RoutingState::Off => "G Verge: выключена",
        RoutingState::On => "G Verge: включена",
        RoutingState::Checking => "G Verge: подключается",
        RoutingState::Problem => "G Verge: нет подключения, пробую снова",
        RoutingState::Failed => "G Verge: не удалось подключиться",
    }
}

pub(super) async fn check() {
    if let Some(attempt) = observe().await {
        start_recovery(attempt);
    }
    // The shown state also follows a switch made outside this check, so it is compared rather than the tracker's.
    let shown = Some(current().await);
    let changed = *SHOWN.lock() != shown;
    if changed {
        publish().await;
    }
}

/// Asks the core, not the saved choice: the core may outlive the app, keep a tunnel the app failed to close,
/// or have lost one. Returns the retry the state calls for.
async fn observe() -> Option<u8> {
    let requested = Config::verge().await.latest_arc().enable_tun_mode.unwrap_or(false);
    let answer = engine_tunnel().await;
    let tunnel = answer.unwrap_or_else(|| LAST_TUNNEL.load(Ordering::Acquire));
    // A tunnel left open after switching off routes traffic whatever the setup; while the core is silent its
    // last answer stands. A switched-on tunnel counts only when the core answers, so a hung core gets retries.
    let working = match answer {
        Some(tunnel) => tunnel && (!requested || is_ready().await),
        None => !requested && tunnel,
    };
    let service_usable = RUN_STATE.state().tun_capable();
    let now = Instant::now();
    let (state, attempt) = {
        let mut tracker = TRACKER.lock();
        let state = tracker.observe(now, requested || tunnel, working, service_usable);
        (state, tracker.take_recovery(now, state))
    };
    if std::mem::replace(&mut *STATE.lock(), state) != state {
        logging!(info, Type::Tray, "G Verge status: {state:?}");
    }
    attempt
}

/// The one place the tray icon, its menu and the window learn the state, so they never disagree.
pub async fn publish() {
    let state = current().await;
    let tray = Tray::global();
    let verge = Config::verge().await.latest_arc();
    logging_error!(Type::Tray, tray.update_icon(&verge).await);
    logging_error!(Type::Tray, tray.update_tooltip().await);
    logging_error!(Type::Tray, tray.update_menu().await);
    let changed = SHOWN.lock().replace(state) != Some(state);
    if changed {
        Handle::send_event(FrontendEvent::RoutingStatusChanged { state });
    }
}

/// The tray's «Переподключить»: restarts the core like the last automatic retry. Without the service a restart
/// cannot help, so it switches on again the way the window button does, which asks to install the service.
pub async fn reconnect() -> Result<(), String> {
    if !RUN_STATE.state().tun_capable() {
        return set_enabled(true).await;
    }
    start_recovery(RESTART_ATTEMPT);
    Ok(())
}

/// Runs here rather than in the window, which is usually closed or not even created.
fn start_recovery(attempt: u8) {
    if RECOVERING.swap(true, Ordering::AcqRel) {
        return;
    }
    AsyncHandler::spawn(move || async move {
        match recover(attempt).await {
            Ok(true) => handle::Handle::refresh_clash(),
            Ok(false) => {}
            Err(error) => logging!(
                warn,
                Type::Core,
                "G Verge reconnect attempt {attempt} failed: {error:#}"
            ),
        }
        RECOVERING.store(false, Ordering::Release);
    });
}

async fn recover(attempt: u8) -> anyhow::Result<bool> {
    // Config lock first, then the update claim: a switch-off queues behind the retry instead of failing as busy.
    let config_write = Config::lock_config_write().await;
    // Checked under the lock: the user may have switched G Verge off while this retry waited.
    if !Config::verge().await.latest_arc().enable_tun_mode.unwrap_or(false) {
        return Ok(false);
    }
    let manager = CoreManager::global();
    let update = manager.claim_config_update(&config_write)?;
    logging!(info, Type::Core, "G Verge reconnect attempt {attempt}");
    let run = RUN_STATE.state();
    // A reload recreates the tunnel without dropping the core; if that was not enough, a restart replaces it.
    if attempt == 1 && (run.mode == RunningMode::Service || run.is_admin) {
        manager.update_config_in_patch(&update).await?;
    } else {
        manager.restart_core_during_config_update().await?;
    }
    drop(update);
    drop(config_write);
    Ok(true)
}

/// The owner saved a choice at least once, so switching on has a G Verge config to run.
async fn is_set_up() -> bool {
    let managed = {
        let profiles = Config::profiles().await;
        let profiles = profiles.data_arc();
        profiles
            .items
            .as_ref()
            .and_then(|items| {
                items
                    .iter()
                    .find(|item| item.desc.as_deref() == Some(WORKSPACE_DESCRIPTION))
            })
            .and_then(|item| item.uid.as_ref())
            .is_some_and(|uid| profiles.current.as_ref() == Some(uid))
    };
    managed && Config::clash().await.data_arc().get_mode().as_deref() == Some("rule")
}

/// A tunnel that runs G Verge's own rules rather than another profile's.
async fn is_ready() -> bool {
    let run = RUN_STATE.state();
    (run.mode == RunningMode::Service || run.is_admin) && is_set_up().await
}

/// Whether the core runs a tunnel; `None` when it does not answer. The core reports TUN as enabled only after
/// the system created the tunnel, and a core the app knows is stopped has none.
pub(super) async fn engine_tunnel() -> Option<bool> {
    let tunnel = if matches!(*CoreManager::global().get_running_mode(), RunningMode::NotRunning) {
        Some(false)
    } else {
        Handle::mihomo()
            .get_base_config()
            .await
            .ok()
            .map(|config| config.tun.enable)
    };
    if let Some(tunnel) = tunnel {
        LAST_TUNNEL.store(tunnel, Ordering::Release);
    }
    tunnel
}
