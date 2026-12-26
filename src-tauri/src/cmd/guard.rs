use std::{
    fs,
    path::Path,
    process::Command,
    thread::sleep,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const SCRIPT: &str = include_str!("guard.sh");
const HOME: &str = "/Library/Application Support/G Verge Guard";
// The guard rewrites its state every minute, so an older one means it no longer runs.
const STALE_SECS: u64 = 300;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

/// What the guard keeps from leaving past G Verge: the first script version that knows the service and the
/// version that last changed its rules. Raise the second with every change of the service's list in guard.sh.
/// A guard of an older version keeps working by its own list; a service it does not know counts as absent.
fn since(service: &str) -> Option<(u32, u32)> {
    match service {
        "claude" => Some((1, 1)),
        "openai" => Some((2, 2)),
        _ => None,
    }
}

/// The switch file of a service inside the control folder and whether its presence means on.
fn switch(service: &str) -> (&'static str, bool) {
    if service == "openai" {
        ("openai", true)
    } else {
        ("off", false)
    }
}

/// The last record of the guard for one service: its state, marked when an older script wrote it, and the moment.
fn record(service: &str) -> Option<(String, u64)> {
    let text = fs::read_to_string(Path::new(HOME).join("state")).ok()?;
    let fields: Vec<&str> = text.split_whitespace().collect();
    let installed: u32 = fields.get(1).and_then(|value| value.parse().ok()).unwrap_or(0);
    let checked = fields.get(2).and_then(|value| value.parse().ok()).unwrap_or(0);
    let (known, rules) = since(service).unwrap_or((u32::MAX, u32::MAX));
    if installed < known {
        return Some(("absent".to_owned(), checked));
    }
    let field = if service == "openai" { 3 } else { 0 };
    let state = fields.get(field).copied().unwrap_or("failed");
    // A guard installed for this service before its rules changed keeps the old rules until it is renewed.
    let state = if installed < rules {
        format!("outdated:{state}")
    } else {
        state.to_owned()
    };
    Some((state, checked))
}

fn read_state(service: &str) -> String {
    if !cfg!(target_os = "macos") || since(service).is_none() {
        return "unsupported".to_owned();
    }
    match record(service) {
        None => "absent".to_owned(),
        Some((state, _)) if state == "absent" => state,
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
fn refresh(service: &str) -> Option<String> {
    let asked = now();
    let poke = Path::new(HOME).join("control/poke");
    fs::write(&poke, "").ok()?;
    let _ = fs::remove_file(&poke);
    for _ in 0..10 {
        sleep(Duration::from_millis(500));
        if record(service).is_some_and(|(_, checked)| checked >= asked) {
            return Some(read_state(service));
        }
    }
    None
}

fn install(service: &str, claude: bool, openai: bool) -> Result<(), String> {
    let path = std::env::temp_dir().join("g-verge-guard.sh");
    fs::write(&path, SCRIPT).map_err(|_| "failed".to_owned())?;
    let quoted = path.to_string_lossy().replace('\'', r"'\''");
    let word = |on: bool| if on { "on" } else { "off" };
    let shell = format!(
        "/bin/bash '{quoted}' install {service} {} {}",
        word(claude),
        word(openai)
    )
    .replace('\\', "\\\\")
    .replace('"', "\\\"");
    let prompt = if service == "openai" {
        "G Verge ставит запрет: ChatGPT и Codex не выйдут в интернет мимо G Verge."
    } else {
        "G Verge ставит запрет: Claude не выйдет в интернет мимо G Verge."
    };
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

/// Whether a service is on in the guard as it stands, judged by its switch file; false without a guard.
fn wants(service: &str) -> bool {
    let (file, on_when_present) = switch(service);
    let control = Path::new(HOME).join("control");
    if !matches!(record(service), Some((state, _)) if state != "absent") {
        return false;
    }
    control.join(file).exists() == on_when_present
}

/// State of the system rule that keeps a service (`claude` or `openai`) from leaving past G Verge.
#[tauri::command]
#[specta::specta]
pub async fn guard_state(service: String) -> String {
    tauri::async_runtime::spawn_blocking(move || {
        let state = read_state(&service);
        // A Mac that slept keeps an old record although the guard is alive.
        if state.ends_with("failed") {
            refresh(&service).unwrap_or(state)
        } else {
            state
        }
    })
    .await
    .unwrap_or_else(|_| "failed".to_owned())
}

/// Turns the rule of one service on or off; the other keeps its own. The Mac password is asked only when
/// the guard has to be installed or renewed, or does not answer.
#[tauri::command]
#[specta::specta]
pub async fn set_guard(service: String, enabled: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if since(&service).is_none() {
            return Err("failed".to_owned());
        }
        let (file, on_when_present) = switch(&service);
        let switch = Path::new(HOME).join("control").join(file);
        let flip = |on: bool| {
            if on == on_when_present {
                fs::write(&switch, "")
            } else {
                fs::remove_file(&switch).or_else(|error| {
                    if error.kind() == std::io::ErrorKind::NotFound {
                        Ok(())
                    } else {
                        Err(error)
                    }
                })
            }
        };
        let before = read_state(&service);
        if !enabled {
            if before == "absent" {
                return Ok(before);
            }
            flip(false).map_err(|_| "failed".to_owned())?;
        } else {
            let answer = if before == "absent" || before.starts_with("outdated:") {
                None
            } else {
                let _ = flip(true);
                refresh(&service)
            };
            match answer.as_deref() {
                None => {
                    let other = if service == "openai" { "claude" } else { "openai" };
                    let keep = wants(other);
                    let (claude, openai) = if service == "openai" {
                        (keep, true)
                    } else {
                        (true, keep)
                    };
                    install(&service, claude, openai)?
                }
                // The guard itself names what stops it; installing it anew would ask the password for nothing.
                Some(reason @ ("foreign" | "failed")) => return Err(reason.to_owned()),
                Some(_) => {}
            }
        }
        let wanted = if enabled { "on" } else { "off" };
        // launchd starts the guard on the change of the switch within a few seconds.
        for _ in 0..30 {
            if read_state(&service).ends_with(wanted) {
                break;
            }
            sleep(Duration::from_millis(500));
        }
        Ok(read_state(&service))
    })
    .await
    .map_err(|_| "failed".to_owned())?
}
