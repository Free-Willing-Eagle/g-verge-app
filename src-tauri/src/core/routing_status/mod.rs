//! Whether G Verge routes traffic, checked in the background so the tray stays right while the window is closed.

mod tracker;

use std::sync::LazyLock;
use std::time::{Duration, Instant};

use clash_verge_logging::logging_error;
use parking_lot::Mutex;

pub use tracker::RoutingState;
use tracker::Tracker;

use crate::config::Config;
use crate::core::handle::{self, Handle};
use crate::core::manager::RunningMode;
use crate::core::runstate::RUN_STATE;
use crate::core::tray::Tray;
use crate::process::AsyncHandler;
use crate::{Type, logging};

const CHECK_INTERVAL: Duration = Duration::from_secs(3);
// Must match `workspaceDescription` in src/services/routing/model.ts.
const WORKSPACE_DESCRIPTION: &str = "personal-routing-workspace-v1";

static TRACKER: LazyLock<Mutex<Tracker>> = LazyLock::new(Default::default);
static STATE: Mutex<RoutingState> = Mutex::new(RoutingState::Off);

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
    let state = TRACKER
        .lock()
        .observe(Instant::now(), requested, working, service_usable);
    let changed = std::mem::replace(&mut *STATE.lock(), state) != state;
    if changed {
        logging!(info, Type::Tray, "G Verge status: {state:?}");
        let verge = Config::verge().await.latest_arc();
        logging_error!(Type::Tray, Tray::global().update_icon(&verge).await);
        logging_error!(Type::Tray, Tray::global().update_tooltip().await);
    }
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
