use std::{
    fs,
    path::Path,
    process::Command,
    thread::sleep,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const SCRIPT: &str = include_str!("claude_guard.sh");
const HOME: &str = "/Library/Application Support/G Verge Guard";
// The guard rewrites its state every minute, so an older one means it no longer runs.
const STALE_SECS: u64 = 300;

fn script_version() -> &'static str {
    SCRIPT
        .lines()
        .find_map(|line| line.strip_prefix("version="))
        .unwrap_or_default()
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

/// The last record of the guard: its state, marked when another version of the script wrote it, and the moment.
fn record() -> Option<(String, u64)> {
    let text = fs::read_to_string(Path::new(HOME).join("state")).ok()?;
    let mut fields = text.split_whitespace();
    let state = fields.next().unwrap_or("failed");
    let installed = fields.next().unwrap_or_default();
    let checked = fields.next().and_then(|value| value.parse().ok()).unwrap_or(0);
    let state = if installed == script_version() {
        state.to_owned()
    } else {
        format!("outdated:{state}")
    };
    Some((state, checked))
}

fn read_state() -> String {
    if !cfg!(target_os = "macos") {
        return "unsupported".to_owned();
    }
    match record() {
        None => "absent".to_owned(),
        Some((state, checked)) if now().saturating_sub(checked) > STALE_SECS => {
            let outdated = if state.starts_with("outdated:") {
                "outdated:"
            } else {
                ""
            };
            format!("{outdated}failed")
        }
        Some((state, _)) => state,
    }
}

/// launchd starts the guard on any change inside its control folder, so a living guard renews its record
/// without the Mac password. None means that it did not answer.
fn refresh() -> Option<String> {
    let asked = now();
    let poke = Path::new(HOME).join("control/poke");
    fs::write(&poke, "").ok()?;
    let _ = fs::remove_file(&poke);
    for _ in 0..10 {
        sleep(Duration::from_millis(500));
        if record().is_some_and(|(_, checked)| checked >= asked) {
            return Some(read_state());
        }
    }
    None
}

fn install() -> Result<(), String> {
    let path = std::env::temp_dir().join("g-verge-claude-guard.sh");
    fs::write(&path, SCRIPT).map_err(|_| "failed".to_owned())?;
    let quoted = path.to_string_lossy().replace('\'', r"'\''");
    let shell = format!("/bin/bash '{quoted}' install")
        .replace('\\', "\\\\")
        .replace('"', "\\\"");
    let prompt = "G Verge ставит запрет: Claude не выйдет в интернет мимо G Verge.";
    let command = format!(r#"do shell script "{shell}" with administrator privileges with prompt "{prompt}""#);
    let output = Command::new("/usr/bin/osascript")
        .args(["-e", &command])
        .output()
        .map_err(|_| "failed".to_owned())?;
    let _ = fs::remove_file(&path);
    if output.status.success() {
        return Ok(());
    }
    let detail = String::from_utf8_lossy(&output.stderr);
    // -128 is the answer of AppleScript when the password window is closed.
    if detail.contains("-128") {
        return Err("canceled".to_owned());
    }
    Err(["foreign", "daemon"]
        .into_iter()
        .find(|reason| detail.contains(*reason))
        .unwrap_or("failed")
        .to_owned())
}

/// State of the system rule that keeps Claude from leaving past G Verge.
#[tauri::command]
#[specta::specta]
pub async fn claude_guard_state() -> String {
    tauri::async_runtime::spawn_blocking(|| {
        let state = read_state();
        // A Mac that slept keeps an old record although the guard is alive.
        if state.ends_with("failed") {
            refresh().unwrap_or(state)
        } else {
            state
        }
    })
    .await
    .unwrap_or_else(|_| "failed".to_owned())
}

/// Turns the rule on or off. The Mac password is asked only when the rule has to be installed or does not answer.
#[tauri::command]
#[specta::specta]
pub async fn set_claude_guard(enabled: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let switch = Path::new(HOME).join("control/off");
        let before = read_state();
        if !enabled {
            if before == "absent" {
                return Ok(before);
            }
            fs::write(&switch, "").map_err(|_| "failed".to_owned())?;
        } else {
            let _ = fs::remove_file(&switch);
            let answer = if before == "absent" || before.starts_with("outdated:") {
                None
            } else {
                refresh()
            };
            match answer.as_deref() {
                None => install()?,
                // The guard itself names what stops it; installing it anew would ask the password for nothing.
                Some(reason @ ("foreign" | "failed")) => return Err(reason.to_owned()),
                Some(_) => {}
            }
        }
        let wanted = if enabled { "on" } else { "off" };
        // launchd starts the guard on the change of the switch within a few seconds.
        for _ in 0..30 {
            if read_state().ends_with(wanted) {
                break;
            }
            sleep(Duration::from_millis(500));
        }
        Ok(read_state())
    })
    .await
    .map_err(|_| "failed".to_owned())?
}
