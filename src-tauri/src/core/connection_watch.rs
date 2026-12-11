//! Keeps a switched-on G Verge working while the app is closed. While G Verge is on, the system runs this
//! binary with `CHECK_ARG` every minute (on macOS also when the network changes). The check ends at once
//! while the app runs; otherwise, when the core does not pass traffic or the DNS is not on the current
//! network, it opens the app without a window, and the app's own start repairs the connection.

pub const CHECK_ARG: &str = "--check-connection";
pub const HIDDEN_ARG: &str = "--hidden";

pub fn launched_hidden() -> bool {
    std::env::args().any(|arg| arg == HIDDEN_ARG)
}

/// Runs before the app starts anything; it never shows a window or touches the core.
#[cfg_attr(not(any(target_os = "macos", windows)), allow(clippy::missing_const_for_fn))]
pub fn run_check() -> std::process::ExitCode {
    #[cfg(any(target_os = "macos", windows))]
    watch::check();
    std::process::ExitCode::SUCCESS
}

/// Present only while G Verge is on; the app calls this whenever the switch settles.
#[cfg_attr(not(any(target_os = "macos", windows)), allow(clippy::unused_async))]
pub async fn sync(enabled: bool) {
    #[cfg(any(target_os = "macos", windows))]
    {
        use clash_verge_logging::{Type, logging};
        let result =
            tokio::task::spawn_blocking(move || if enabled { watch::install() } else { watch::remove() }).await;
        match result {
            Ok(Ok(())) => {}
            Ok(Err(error)) => logging!(warn, Type::System, "connection check agent not updated: {error:#}"),
            Err(error) => logging!(warn, Type::System, "connection check agent not updated: {error}"),
        }
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    let _ = enabled;
}

#[cfg(any(target_os = "macos", windows))]
mod watch {
    use std::io::{Read as _, Write as _};
    use std::net::{SocketAddr, TcpStream};
    use std::path::PathBuf;
    use std::process::Command;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    use anyhow::Result;
    use serde_yaml_ng::{Mapping, Value};

    use super::HIDDEN_ARG;
    use crate::constants::files::RUNTIME_CONFIG;
    use crate::utils::dirs::{self, VERGE_CONFIG};
    // A closed app is opened at most this often, so quitting it while the network is bad does not bring it back
    // at once.
    const LAUNCH_PAUSE: Duration = Duration::from_secs(5 * 60);
    const LAUNCH_RECORD: &str = "connection-check-launch";
    // Mihomo's default mixed port, used when the runtime config does not name one.
    const DEFAULT_MIXED_PORT: u16 = 7897;
    // The same check URL Mihomo uses by default.
    const PROBE_REQUEST: &[u8] =
        b"GET http://www.gstatic.com/generate_204 HTTP/1.1\r\nHost: www.gstatic.com\r\nConnection: close\r\n\r\n";
    const PROBE_TIMEOUT: Duration = Duration::from_secs(10);

    pub fn check() {
        if crate::utils::server::app_is_running() {
            return;
        }
        if !switched_on() {
            // Left behind by an app that could not remove it.
            let _ = remove();
            return;
        }
        if !has_network() || launched_recently() {
            return;
        }
        let runtime = read_yaml(RUNTIME_CONFIG).unwrap_or_default();
        if passes_traffic(&runtime) && dns_follows_network(&runtime) {
            return;
        }
        record_launch();
        let _ = open_app_hidden();
    }

    fn read_yaml(name: &str) -> Option<Mapping> {
        let text = std::fs::read_to_string(dirs::app_home_dir().ok()?.join(name)).ok()?;
        serde_yaml_ng::from_str(&text).ok()
    }

    fn switched_on() -> bool {
        read_yaml(VERGE_CONFIG)
            .and_then(|verge| verge.get("enable_tun_mode").and_then(Value::as_bool))
            .unwrap_or(false)
    }

    fn launch_record() -> Option<PathBuf> {
        dirs::app_home_dir().ok().map(|home| home.join(LAUNCH_RECORD))
    }

    fn now_secs() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| since.as_secs())
    }

    fn launched_recently() -> bool {
        launch_record()
            .and_then(|path| std::fs::read_to_string(path).ok())
            .and_then(|text| text.trim().parse::<u64>().ok())
            .is_some_and(|last| now_secs().saturating_sub(last) < LAUNCH_PAUSE.as_secs())
    }

    fn record_launch() {
        if let Some(path) = launch_record() {
            let _ = std::fs::write(path, now_secs().to_string());
        }
    }

    /// A request through the core's own port: a hung core does not answer, a working one answers even when the
    /// site is refused. Only a gateway error means the core could not reach anything.
    fn passes_traffic(runtime: &Mapping) -> bool {
        let port = runtime
            .get("mixed-port")
            .and_then(Value::as_u64)
            .and_then(|port| u16::try_from(port).ok())
            .filter(|port| *port != 0)
            .unwrap_or(DEFAULT_MIXED_PORT);
        let answer = || -> std::io::Result<String> {
            let mut stream = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), PROBE_TIMEOUT)?;
            stream.set_read_timeout(Some(PROBE_TIMEOUT))?;
            stream.set_write_timeout(Some(PROBE_TIMEOUT))?;
            stream.write_all(PROBE_REQUEST)?;
            let mut head = [0_u8; 12];
            stream.read_exact(&mut head)?;
            Ok(String::from_utf8_lossy(&head).into_owned())
        };
        answer().is_ok_and(|head| head.starts_with("HTTP/1.") && head.get(9..10).is_some_and(|class| class != "5"))
    }

    /// The placeholder DNS keeps lookups inside the tunnel; a network the app has not seen yet still has its own.
    #[cfg(target_os = "macos")]
    fn dns_follows_network(runtime: &Mapping) -> bool {
        use crate::utils::resolve::dns::{PLACEHOLDER_DNS, needs_public_dns};
        if !needs_public_dns(runtime) {
            return true;
        }
        let Ok(resolv) = std::fs::read_to_string("/etc/resolv.conf") else {
            return true;
        };
        resolv
            .lines()
            .find_map(|line| line.trim().strip_prefix("nameserver"))
            .is_some_and(|server| PLACEHOLDER_DNS.lines().any(|placeholder| placeholder == server.trim()))
    }

    #[cfg(windows)]
    const fn dns_follows_network(_runtime: &Mapping) -> bool {
        true
    }

    /// Without a network nothing can be repaired, so the app is not opened for it.
    #[cfg(target_os = "macos")]
    fn has_network() -> bool {
        let mut list: *mut libc::ifaddrs = std::ptr::null_mut();
        if unsafe { libc::getifaddrs(&raw mut list) } != 0 {
            return true;
        }
        let mut found = false;
        let mut entry = list;
        while !entry.is_null() && !found {
            let interface = unsafe { &*entry };
            entry = interface.ifa_next;
            let flags = interface.ifa_flags;
            let up = libc::IFF_UP as u32 | libc::IFF_RUNNING as u32;
            if flags & up != up || flags & libc::IFF_LOOPBACK as u32 != 0 || interface.ifa_addr.is_null() {
                continue;
            }
            let name = unsafe { std::ffi::CStr::from_ptr(interface.ifa_name) }.to_string_lossy();
            // Tunnels, G Verge's own among them, stay up when the real network is gone.
            if name.starts_with("utun") || name.starts_with("tun") {
                continue;
            }
            if i32::from(unsafe { (*interface.ifa_addr).sa_family }) != libc::AF_INET {
                continue;
            }
            let address = unsafe { &*interface.ifa_addr.cast::<libc::sockaddr_in>() };
            let octets = u32::from_be(address.sin_addr.s_addr).to_be_bytes();
            found = !(octets[0] == 169 && octets[1] == 254);
        }
        unsafe { libc::freeifaddrs(list) };
        found
    }

    #[cfg(windows)]
    const fn has_network() -> bool {
        true
    }

    #[cfg(target_os = "macos")]
    fn open_app_hidden() -> Result<()> {
        let executable = std::env::current_exe()?;
        let bundle = executable
            .ancestors()
            .nth(3)
            .ok_or_else(|| anyhow::anyhow!("not inside an app bundle"))?;
        Command::new("/usr/bin/open")
            .args(["-g", "-j"])
            .arg(bundle)
            .args(["--args", HIDDEN_ARG])
            .status()?;
        Ok(())
    }

    #[cfg(windows)]
    fn open_app_hidden() -> Result<()> {
        use std::os::windows::process::CommandExt as _;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        let executable = std::env::current_exe()?;
        // Task Scheduler may end the task's job with this process; the app must outlive it.
        let spawned = Command::new(&executable)
            .arg(HIDDEN_ARG)
            .creation_flags(DETACHED_PROCESS | CREATE_BREAKAWAY_FROM_JOB)
            .spawn();
        if spawned.is_err() {
            Command::new(&executable)
                .arg(HIDDEN_ARG)
                .creation_flags(DETACHED_PROCESS)
                .spawn()?;
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    mod agent {
        use std::path::PathBuf;
        use std::process::Command;

        use anyhow::{Context as _, Result};

        use crate::core::connection_watch::CHECK_ARG;
        use crate::utils::dirs::APP_ID;

        // macOS rewrites this file whenever the network or its DNS changes.
        const NETWORK_CHANGE: &str = "/private/var/run/resolv.conf";

        fn label() -> String {
            format!("{APP_ID}.connection-check")
        }

        fn plist_path() -> Result<PathBuf> {
            let home = ::dirs::home_dir().context("no home directory")?;
            Ok(home.join("Library/LaunchAgents").join(format!("{}.plist", label())))
        }

        fn escape(value: &str) -> String {
            value.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
        }

        fn launchctl(args: &[&str]) -> Result<bool> {
            Ok(Command::new("/bin/launchctl").args(args).output()?.status.success())
        }

        fn domain() -> String {
            format!("gui/{}", unsafe { libc::getuid() })
        }

        pub fn install() -> Result<()> {
            let executable = std::env::current_exe()?;
            let plist = format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{label}</string>
    <key>ProgramArguments</key>
    <array>
        <string>{program}</string>
        <string>{CHECK_ARG}</string>
    </array>
    <key>StartInterval</key>
    <integer>60</integer>
    <key>WatchPaths</key>
    <array>
        <string>{NETWORK_CHANGE}</string>
    </array>
    <key>ProcessType</key>
    <string>Background</string>
    <key>AbandonProcessGroup</key>
    <true/>
</dict>
</plist>
"#,
                label = label(),
                program = escape(&executable.to_string_lossy()),
            );
            let path = plist_path()?;
            if std::fs::read_to_string(&path).is_ok_and(|current| current == plist) {
                return Ok(());
            }
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            // A changed agent, e.g. after the app moved, is replaced rather than loaded twice.
            launchctl(&["bootout", &format!("{}/{}", domain(), label())])?;
            std::fs::write(&path, plist)?;
            let path = path.to_string_lossy();
            anyhow::ensure!(
                launchctl(&["bootstrap", &domain(), &path])?,
                "launchctl refused the connection check agent"
            );
            Ok(())
        }

        pub fn remove() -> Result<()> {
            let path = plist_path()?;
            if !path.exists() {
                return Ok(());
            }
            launchctl(&["bootout", &format!("{}/{}", domain(), label())])?;
            std::fs::remove_file(path)?;
            Ok(())
        }
    }

    #[cfg(windows)]
    mod agent {
        use anyhow::Result;

        use crate::utils::schtasks::{TaskMode, create_task, is_task_enabled, remove_task};

        pub fn install() -> Result<()> {
            if is_task_enabled(TaskMode::ConnectionCheck)? {
                return Ok(());
            }
            create_task(TaskMode::ConnectionCheck)
        }

        pub fn remove() -> Result<()> {
            remove_task(TaskMode::ConnectionCheck)
        }
    }

    pub use agent::{install, remove};
}
