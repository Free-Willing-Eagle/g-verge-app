use crate::config::IVerge;
use crate::core::lightweight;
use crate::core::routing_status::{self, RoutingState};
use crate::process::AsyncHandler;
use crate::singleton;
use crate::utils::window_manager::WindowManager;
use crate::{Type, config::Config, feat, logging, utils::dirs::find_target_icons};
use clash_verge_limiter::{Limiter, SystemClock, SystemLimiter};
use clash_verge_logging::logging_error;
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tokio::fs;

use super::SilentUpdater;
use super::handle;
use super::notify::desktop::notify_text;
use anyhow::Result;
use smartstring::alias::String;
use std::borrow::Cow;
use std::collections::HashMap;
use std::time::Duration;
use tauri::{
    AppHandle, Wry,
    menu::{IsMenuItem, MenuEvent, MenuItem, PredefinedMenuItem},
};

mod menu_def;
#[cfg(target_os = "macos")]
mod speed_task;
use menu_def::MenuIds;

const TRAY_CLICK_DEBOUNCE_MS: u64 = 300;
pub const TRAY_ID: &str = "clash-verge-rev-tray";
/// Without an explicit name AppKit saves the icon's visibility under "Item-0", and once that entry
/// was hidden the icon stayed hidden on every launch.
#[cfg(target_os = "macos")]
const STATUS_ITEM_AUTOSAVE_NAME: &str = "g-verge";

#[derive(Clone)]
struct TrayState {}

enum IconKind {
    Common,
    SysProxy,
    Tun,
}

pub struct Tray {
    limiter: SystemLimiter,
    #[cfg(target_os = "macos")]
    speed_controller: speed_task::TraySpeedController,
}

impl TrayState {
    async fn get_tray_icon(verge: &IVerge) -> (bool, Cow<'_, [u8]>) {
        let tun_mode = verge.enable_tun_mode.unwrap_or(false) && crate::core::runstate::RUN_STATE.state().tun_capable();
        let system_mode = verge.enable_system_proxy.unwrap_or(false);
        let kind = if tun_mode {
            IconKind::Tun
        } else if system_mode {
            IconKind::SysProxy
        } else {
            IconKind::Common
        };
        let (custom_enabled, icon_name) = match kind {
            IconKind::Common => (verge.common_tray_icon.unwrap_or(false), "common"),
            IconKind::SysProxy => (verge.sysproxy_tray_icon.unwrap_or(false), "sysproxy"),
            IconKind::Tun => (verge.tun_tray_icon.unwrap_or(false), "tun"),
        };

        if custom_enabled
            && let Ok(Some(path)) = find_target_icons(icon_name)
            && let Ok(data) = fs::read(path).await
        {
            return (true, Cow::Owned(data));
        }

        (false, Cow::Borrowed(Self::status_icon(routing_status::current().await)))
    }

    /// The cowboy itself is colored so the status reads on light and dark menu bars alike; a template icon would lose the color.
    const fn status_icon(state: RoutingState) -> &'static [u8] {
        match state {
            RoutingState::Off => include_bytes!("../../../icons/tray-status-off.png"),
            RoutingState::On => include_bytes!("../../../icons/tray-status-on.png"),
            RoutingState::Checking | RoutingState::Problem => include_bytes!("../../../icons/tray-status-problem.png"),
            RoutingState::Failed => include_bytes!("../../../icons/tray-status-failed.png"),
        }
    }
}

impl Default for Tray {
    #[allow(clippy::unwrap_used)]
    fn default() -> Self {
        Self {
            limiter: Limiter::new(Duration::from_millis(TRAY_CLICK_DEBOUNCE_MS), SystemClock),
            #[cfg(target_os = "macos")]
            speed_controller: speed_task::TraySpeedController::new(),
        }
    }
}

singleton!(Tray, TRAY);

impl Tray {
    fn new() -> Self {
        Self::default()
    }

    pub async fn init(&self) -> Result<()> {
        if handle::Handle::global().is_exiting() {
            logging!(debug, Type::Tray, "应用正在退出，跳过托盘初始化");
            return Ok(());
        }

        let app_handle = handle::Handle::app_handle();

        match self.create_tray_from_handle(app_handle).await {
            Ok(_) => {
                logging!(info, Type::Tray, "System tray created successfully");
            }
            Err(e) => {
                logging!(
                    warn,
                    Type::Tray,
                    "System tray creation failed: {e}, Application will continue running without tray icon",
                );
            }
        }
        Ok(())
    }

    pub async fn update_menu(&self) -> Result<()> {
        if handle::Handle::global().is_exiting() {
            logging!(debug, Type::Tray, "应用正在退出，跳过托盘菜单更新");
            return Ok(());
        }
        let app_handle = handle::Handle::app_handle();
        let Some(tray) = app_handle.tray_by_id(TRAY_ID) else {
            logging!(warn, Type::Tray, "Failed to update tray menu: tray not found");
            return Ok(());
        };
        logging_error!(Type::Tray, tray.set_menu(Some(create_tray_menu(app_handle).await?)));
        Ok(())
    }

    pub async fn update_icon(&self, verge: &IVerge) -> Result<()> {
        if handle::Handle::global().is_exiting() {
            logging!(debug, Type::Tray, "应用正在退出，跳过托盘图标更新");
            return Ok(());
        }

        let app_handle = handle::Handle::app_handle();

        let Some(tray) = app_handle.tray_by_id(TRAY_ID) else {
            logging!(warn, Type::Tray, "Failed to update tray icon: tray not found");
            return Ok(());
        };

        let (is_custom_icon, icon_bytes) = TrayState::get_tray_icon(verge).await;

        let template = {
            #[cfg(target_os = "macos")]
            {
                is_custom_icon && verge.tray_icon.as_ref().is_none_or(|v| v == "monochrome")
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = is_custom_icon;
                false
            }
        };
        let icon = Some(tauri::image::Image::from_bytes(&icon_bytes)?);

        logging_error!(Type::Tray, tray.set_icon_with_as_template(icon, template));

        Ok(())
    }

    pub async fn update_tooltip(&self) -> Result<()> {
        if handle::Handle::global().is_exiting() {
            logging!(debug, Type::Tray, "应用正在退出，跳过托盘提示更新");
            return Ok(());
        }

        let app_handle = handle::Handle::app_handle();
        let tooltip = routing_status::tooltip(routing_status::current().await);

        let Some(tray) = app_handle.tray_by_id(TRAY_ID) else {
            logging!(warn, Type::Tray, "Failed to update tray tooltip: tray not found");
            return Ok(());
        };

        logging_error!(Type::Tray, tray.set_tooltip(Some(tooltip)));

        Ok(())
    }

    pub async fn update_part(&self) -> Result<()> {
        if handle::Handle::global().is_exiting() {
            logging!(debug, Type::Tray, "应用正在退出，跳过托盘局部更新");
            return Ok(());
        }
        let verge = Config::verge().await.data_arc();
        self.update_menu().await?;
        self.update_icon(&verge).await?;
        #[cfg(target_os = "macos")]
        self.update_speed_task(verge.enable_tray_speed.unwrap_or(false));
        self.update_tooltip().await?;
        Ok(())
    }

    pub async fn update_menu_and_icon(&self) {
        logging_error!(Type::Tray, self.update_menu().await);
        let verge = Config::verge().await.data_arc();
        logging_error!(Type::Tray, self.update_icon(&verge).await);
    }

    async fn create_tray_from_handle(&self, app_handle: &AppHandle) -> Result<()> {
        if handle::Handle::global().is_exiting() {
            logging!(debug, Type::Tray, "应用正在退出，跳过托盘创建");
            return Ok(());
        }

        logging!(info, Type::Tray, "正在从AppHandle创建系统托盘");

        let verge = Config::verge().await.data_arc();

        let (is_custom_icon, icon_bytes) = TrayState::get_tray_icon(&verge).await;
        let icon = tauri::image::Image::from_bytes(&icon_bytes)?;

        #[cfg(target_os = "linux")]
        let builder = {
            let _ = is_custom_icon;
            TrayIconBuilder::with_id(TRAY_ID).icon(icon).icon_as_template(false)
        };

        #[cfg(not(target_os = "linux"))]
        let builder = TrayIconBuilder::with_id(TRAY_ID).icon(icon).icon_as_template(false);
        #[cfg(target_os = "macos")]
        let builder = {
            let is_monochrome = verge.tray_icon.as_ref().is_none_or(|v| v == "monochrome");
            builder.icon_as_template(is_custom_icon && is_monochrome)
        };

        let tray = builder.build(app_handle)?;
        // Left click opens the menu, right click switches G Verge on or off.
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        tray.with_inner_tray_icon(|inner| inner.set_show_menu_on_right_click(false))?;
        // The autosave name keeps a ⌘-drag position between launches; a ⌘-drag out hides the icon only
        // until the next launch or reopen.
        #[cfg(target_os = "macos")]
        tray.with_inner_tray_icon(|inner| {
            if let Some(item) = inner.ns_status_item() {
                let name = objc2_foundation::NSString::from_str(STATUS_ITEM_AUTOSAVE_NAME);
                item.setAutosaveName(Some(&name));
                item.setBehavior(objc2_app_kit::NSStatusItemBehavior::RemovalAllowed);
                item.setVisible(true);
            }
        })?;
        tray.on_tray_icon_event(on_tray_icon_event);
        tray.on_menu_event(on_menu_event);
        Ok(())
    }

    fn should_handle_tray_click(&self) -> bool {
        let allow = self.limiter.check();
        if !allow {
            logging!(debug, Type::Tray, "tray click rate limited");
        }
        allow
    }

    /// Brings back an icon removed by ⌘-dragging it out of the menu bar.
    #[cfg(target_os = "macos")]
    pub fn reveal(&self) {
        let Some(tray) = handle::Handle::app_handle().tray_by_id(TRAY_ID) else {
            return;
        };
        logging_error!(
            Type::Tray,
            tray.with_inner_tray_icon(|inner| {
                if let Some(item) = inner.ns_status_item() {
                    item.setVisible(true);
                }
            })
        );
    }

    #[cfg(target_os = "macos")]
    pub fn update_speed_task(&self, enable_tray_speed: bool) {
        self.speed_controller.update_task(enable_tray_speed);
    }
}

fn create_hotkeys(hotkeys: &Option<Vec<String>>) -> HashMap<&str, &str> {
    hotkeys
        .as_ref()
        .map(|h| {
            h.iter()
                .filter_map(|item| {
                    let mut parts = item.split(',');
                    match (parts.next(), parts.next()) {
                        (Some(func), Some(key)) => {
                            // 托盘菜单的 `accelerator` 在 Linux/Windows 下不支持小键盘按键，Windows 下也不支持 Win 键（前端上报为 `CMD`）
                            let uppercase_key = key.to_uppercase();
                            let unsupported =
                                uppercase_key.contains("NUMPAD") || (cfg!(windows) && uppercase_key.contains("CMD"));
                            if unsupported { None } else { Some((func, key)) }
                        }
                        _ => None,
                    }
                })
                .collect::<HashMap<&str, &str>>()
        })
        .unwrap_or_default()
}

fn status_line(state: RoutingState) -> std::string::String {
    let text = routing_status::tooltip(state);
    // A colored dot reads at a glance; Windows menus draw emoji in one color, so there the words alone.
    if cfg!(target_os = "macos") {
        let dot = match state {
            RoutingState::Off => "⚪",
            RoutingState::On => "🟢",
            RoutingState::Checking | RoutingState::Problem => "🟠",
            RoutingState::Failed => "🔴",
        };
        format!("{dot} {text}")
    } else {
        text.into()
    }
}

async fn create_tray_menu(app_handle: &AppHandle) -> Result<tauri::menu::Menu<Wry>> {
    let verge = Config::verge().await.latest_arc();
    let hotkeys = create_hotkeys(&verge.hotkeys);
    let state = routing_status::current().await;
    let switching = routing_status::switching();
    let updater = SilentUpdater::global();

    let status = MenuItem::with_id(app_handle, MenuIds::STATUS, status_line(state), false, None::<&str>)?;
    let (power_text, power_enabled) = match switching {
        Some(true) => ("Включаю…", false),
        Some(false) => ("Выключаю…", false),
        None if state != RoutingState::Off => ("Выключить G Verge", true),
        None => ("Включить G Verge", true),
    };
    let power = MenuItem::with_id(app_handle, MenuIds::POWER, power_text, power_enabled, None::<&str>)?;
    let reconnect = (switching.is_none() && matches!(state, RoutingState::Problem | RoutingState::Failed))
        .then(|| MenuItem::with_id(app_handle, MenuIds::RECONNECT, "Переподключить", true, None::<&str>))
        .transpose()?;
    let open_window = MenuItem::with_id(
        app_handle,
        MenuIds::OPEN_WINDOW,
        "Открыть G Verge",
        true,
        hotkeys.get("open_or_close_dashboard").copied(),
    )?;
    let update = updater
        .available_version()
        .map(|version| {
            let installing = updater.is_tray_installing();
            let text = if installing {
                format!("Обновляю до {version}…")
            } else {
                format!("Обновить до {version}")
            };
            MenuItem::with_id(app_handle, MenuIds::UPDATE, text, !installing, None::<&str>)
        })
        .transpose()?;

    let quit_accelerator = hotkeys.get("quit").copied();
    #[cfg(target_os = "macos")]
    let quit_accelerator = quit_accelerator.or(Some("Cmd+Q"));
    let quit = MenuItem::with_id(app_handle, MenuIds::EXIT, "Выйти", true, quit_accelerator)?;
    let separator = PredefinedMenuItem::separator(app_handle)?;

    let mut items: Vec<&dyn IsMenuItem<Wry>> = vec![&status, &power];
    if let Some(reconnect) = &reconnect {
        items.push(reconnect);
    }
    items.extend_from_slice(&[&separator as &dyn IsMenuItem<Wry>, &open_window]);
    if let Some(update) = &update {
        items.push(update);
    }
    items.extend_from_slice(&[&separator as &dyn IsMenuItem<Wry>, &quit]);

    Ok(tauri::menu::MenuBuilder::new(app_handle).items(&items).build()?)
}

async fn show_window() {
    if !lightweight::exit_lightweight_mode().await {
        WindowManager::show_main_window().await;
    }
}

fn on_tray_icon_event(tray_icon: &TrayIcon, tray_event: TrayIconEvent) {
    let TrayIconEvent::Click {
        button: MouseButton::Right,
        button_state: MouseButtonState::Up,
        ..
    } = tray_event
    else {
        return;
    };
    #[cfg(target_os = "macos")]
    release_highlight(tray_icon);
    #[cfg(not(target_os = "macos"))]
    let _ = tray_icon;

    #[allow(clippy::use_self)]
    if routing_status::switching().is_some() || !Tray::global().should_handle_tray_click() {
        return;
    }
    AsyncHandler::spawn(|| async move { toggle_power().await });
}

/// tray-icon highlights the button on right mouse down but clears it only on left mouse up.
#[cfg(target_os = "macos")]
fn release_highlight(tray_icon: &TrayIcon) {
    logging_error!(
        Type::Tray,
        tray_icon.with_inner_tray_icon(|inner| {
            if let (Some(item), Some(mtm)) = (inner.ns_status_item(), objc2::MainThreadMarker::new())
                && let Some(button) = item.button(mtm)
            {
                button.highlight(false);
            }
        })
    );
}

/// Same switch as the window button; a second click while switching is ignored, not reported.
async fn toggle_power() {
    let enable = routing_status::current().await == RoutingState::Off;
    if let Err(error) = routing_status::set_enabled(enable).await
        && error != routing_status::ALREADY_SWITCHING
    {
        report_failure(enable, &error).await;
    }
}

fn on_menu_event(_: &AppHandle, event: MenuEvent) {
    if !Tray::global().should_handle_tray_click() {
        return;
    }
    AsyncHandler::spawn(|| async move {
        match event.id.as_ref() {
            MenuIds::POWER => toggle_power().await,
            MenuIds::RECONNECT => {
                if let Err(error) = routing_status::reconnect().await {
                    report_failure(true, &error).await;
                }
            }
            MenuIds::OPEN_WINDOW => show_window().await,
            MenuIds::UPDATE => {
                SilentUpdater::global()
                    .install_from_tray(handle::Handle::app_handle())
                    .await;
            }
            MenuIds::EXIT => feat::quit().await,
            _ => logging!(debug, Type::Tray, "Unhandled tray menu event: {:?}", event.id),
        }
    });
}

/// The menu has no room to explain a failure: setup happens in the window, other errors come as a notification.
async fn report_failure(enable: bool, error: &str) {
    if error == routing_status::NOT_SET_UP {
        show_window().await;
        return;
    }
    let title = if enable {
        "G Verge не включилась"
    } else {
        "G Verge не выключилась"
    };
    notify_text(title, error);
}
