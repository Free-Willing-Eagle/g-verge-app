use crate::config::IVerge;
use crate::core::lightweight;
use crate::core::routing_status::{self, RoutingState};
use crate::core::tray::menu_def::TrayAction;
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

    pub async fn update_click_behavior(&self) -> Result<()> {
        if handle::Handle::global().is_exiting() {
            logging!(debug, Type::Tray, "应用正在退出，跳过托盘点击行为更新");
            return Ok(());
        }

        let app_handle = handle::Handle::app_handle();
        let tray_event = { Config::verge().await.latest_arc().tray_event.clone() };
        let tray_event = TrayAction::from(tray_event.as_deref().unwrap_or("main_window"));
        let tray = app_handle
            .tray_by_id(TRAY_ID)
            .ok_or_else(|| anyhow::anyhow!("Failed to get main tray"))?;
        match tray_event {
            TrayAction::TrayMenu => tray.set_show_menu_on_left_click(true)?,
            _ => tray.set_show_menu_on_left_click(false)?,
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

        #[cfg(any(target_os = "macos", target_os = "windows"))]
        let show_menu_on_left_click = verge.tray_event.as_ref().is_some_and(|v| v == "tray_menu");

        #[cfg(not(target_os = "linux"))]
        let mut builder = TrayIconBuilder::with_id(TRAY_ID).icon(icon).icon_as_template(false);
        #[cfg(target_os = "macos")]
        {
            let is_monochrome = verge.tray_icon.as_ref().is_none_or(|v| v == "monochrome");
            builder = builder.icon_as_template(is_custom_icon && is_monochrome);
        }

        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            if !show_menu_on_left_click {
                builder = builder.show_menu_on_left_click(false);
            }
        }

        let tray = builder.build(app_handle)?;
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
    let requested = verge.enable_tun_mode.unwrap_or(false);
    let state = routing_status::current().await;
    let switching = routing_status::switching();
    let updater = SilentUpdater::global();

    let status = MenuItem::with_id(app_handle, MenuIds::STATUS, status_line(state), false, None::<&str>)?;
    let (power_text, power_enabled) = match switching {
        Some(true) => ("Включаю…", false),
        Some(false) => ("Выключаю…", false),
        None if requested => ("Выключить G Verge", true),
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

fn on_tray_icon_event(_tray_icon: &TrayIcon, tray_event: TrayIconEvent) {
    if matches!(
        tray_event,
        TrayIconEvent::Move { .. } | TrayIconEvent::Leave { .. } | TrayIconEvent::Enter { .. }
    ) {
        return;
    }

    if let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state: MouseButtonState::Down,
        ..
    } = tray_event
    {
        #[allow(clippy::use_self)]
        if !Tray::global().should_handle_tray_click() {
            return;
        }

        AsyncHandler::spawn(|| async move {
            let verge = Config::verge().await.data_arc();
            let verge_tray_event = verge.tray_event.clone().unwrap_or_else(|| "main_window".into());
            let verge_tray_action = TrayAction::from(verge_tray_event.as_str());
            logging!(debug, Type::Tray, "tray event: {verge_tray_action:?}");
            match verge_tray_action {
                TrayAction::SystemProxy => {
                    let _ = feat::toggle_system_proxy().await;
                }
                TrayAction::TunMode => {
                    let _ = feat::toggle_tun_mode(None).await;
                }
                TrayAction::MainWindow => show_window().await,
                // tray_menu 模式下菜单由系统原生展示（见 set_show_menu_on_left_click），
                // 左键点击事件无需额外处理
                TrayAction::TrayMenu => {}
                TrayAction::Unknown => {
                    logging!(warn, Type::Tray, "invalid tray event: {}", verge_tray_event);
                }
            };
        });
    }
}

fn on_menu_event(_: &AppHandle, event: MenuEvent) {
    if !Tray::global().should_handle_tray_click() {
        return;
    }
    AsyncHandler::spawn(|| async move {
        match event.id.as_ref() {
            MenuIds::POWER => {
                let enable = !Config::verge().await.latest_arc().enable_tun_mode.unwrap_or(false);
                if let Err(error) = routing_status::set_enabled(enable).await {
                    report_failure(enable, &error).await;
                }
            }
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
