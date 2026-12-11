pub struct MenuIds;

impl MenuIds {
    pub const STATUS: &'static str = "tray_status";
    pub const POWER: &'static str = "tray_power";
    pub const RECONNECT: &'static str = "tray_reconnect";
    pub const OPEN_WINDOW: &'static str = "tray_dashboard";
    pub const UPDATE: &'static str = "tray_update";
    pub const EXIT: &'static str = "tray_exit";
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum TrayAction {
    SystemProxy,
    TunMode,
    MainWindow,
    TrayMenu,
    Unknown,
}

impl From<&str> for TrayAction {
    fn from(s: &str) -> Self {
        match s {
            "system_proxy" => Self::SystemProxy,
            "tun_mode" => Self::TunMode,
            "main_window" => Self::MainWindow,
            "tray_menu" => Self::TrayMenu,
            _ => Self::Unknown,
        }
    }
}
