//! Whether G Verge routes traffic, checked in the background so the tray stays right while the window is closed.

mod tracker;

use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use clash_verge_logging::logging_error;
use parking_lot::Mutex;

pub use tracker::RoutingState;
use tracker::Tracker;

use crate::config::Config;
use crate::core::handle::{self, Handle};
use crate::core::manager::{CoreManager, RunningMode};
use crate::core::runstate::RUN_STATE;
use crate::core::tray::Tray;
use crate::process::AsyncHandler;
use crate::{Type, logging};

const CHECK_INTERVAL: Duration = Duration::from_secs(3);
// Must match `workspaceDescription` in src/services/routing/model.ts.
const WORKSPACE_DESCRIPTION: &str = "personal-routing-workspace-v1";

static TRACKER: LazyLock<Mutex<Tracker>> = LazyLock::new(Default::default);
static STATE: Mutex<RoutingState> = Mutex::new(RoutingState::Off);
static RECOVERING: AtomicBool = AtomicBool::new(false);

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
pub async fn current() -> RoutingState {
    let requested = Config::verge().await.latest_arc().enable_tun_mode.unwrap_or(false);
    let state = *STATE.lock();
    match (requested, state) {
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

async fn check() {
    let requested = Config::verge().await.latest_arc().enable_tun_mode.unwrap_or(false);
    let working = requested && is_working().await;
    let service_usable = RUN_STATE.state().tun_capable();
    let now = Instant::now();
    let (state, attempt) = {
        let mut tracker = TRACKER.lock();
        let state = tracker.observe(now, requested, working, service_usable);
        (state, tracker.take_recovery(now, state))
    };
    if let Some(attempt) = attempt {
        start_recovery(attempt);
    }
    let changed = std::mem::replace(&mut *STATE.lock(), state) != state;
    if changed {
        logging!(info, Type::Tray, "G Verge status: {state:?}");
        let verge = Config::verge().await.latest_arc();
        logging_error!(Type::Tray, Tray::global().update_icon(&verge).await);
        logging_error!(Type::Tray, Tray::global().update_tooltip().await);
    }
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

/// Same conditions the window button used before the check moved here.
async fn is_working() -> bool {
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
    let rule_mode = Config::clash().await.data_arc().get_mode().as_deref() == Some("rule");
    let run = RUN_STATE.state();
    let privileged = run.mode == RunningMode::Service || run.is_admin;
    if !(managed && rule_mode && privileged) {
        return false;
    }
    // The core reports TUN as enabled only after the system created the tunnel.
    Handle::mihomo()
        .get_base_config()
        .await
        .is_ok_and(|config| config.tun.enable)
}
