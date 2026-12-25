//! Checks of what surrounds G Verge on a computer: the owner's server and other VPNs.

use std::net::Ipv4Addr;
use std::time::Duration;

/// Addresses Tailscale gives to devices: 100.64.0.0/10.
const fn in_tailscale_range(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    a == 100 && b >= 64 && b <= 127
}

/// The server's public entry link, taken through Tailscale. Asked directly: a system proxy must not see it,
/// and the webview's HTTP scope does not cover this port. The error text is shown to the owner as it is.
#[tauri::command]
#[specta::specta]
pub async fn fetch_server_link(host: std::string::String) -> Result<std::string::String, std::string::String> {
    let address = host
        .parse::<Ipv4Addr>()
        .ok()
        .filter(|ip| in_tailscale_range(*ip))
        .ok_or_else(|| "Адрес сервера не похож на адрес Tailscale. Добавь сервер заново.".to_owned())?;
    request_link(&format!("http://{address}:1081/g-verge-link"), Duration::from_secs(10)).await
}

async fn request_link(url: &str, timeout: Duration) -> Result<std::string::String, std::string::String> {
    let failed = |error: reqwest::Error| {
        if error.is_timeout() {
            "Сервер не ответил вовремя. Проверь, что Tailscale на этом компьютере включен, и повтори.".to_owned()
        } else {
            "Не удалось соединиться с сервером. Проверь, что Tailscale на этом компьютере включен, и повтори."
                .to_owned()
        }
    };
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout)
        .build()
        .map_err(failed)?;
    let response = client.get(url).send().await.map_err(failed)?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "Сервер ответил отказом (код {}). Данные входа на нем не настроены или это другой сервер.",
            status.as_u16()
        ));
    }
    let link = response.text().await.map_err(failed)?.trim().to_owned();
    if !link.starts_with("vless://") {
        return Err("Сервер прислал не ссылку для входа. Проверь, тот ли это сервер.".to_owned());
    }
    Ok(link)
}

/// The interface named by `route -n get`.
#[cfg(any(target_os = "macos", test))]
fn route_interface(route: &str) -> Option<&str> {
    route
        .lines()
        .find_map(|line| line.trim().strip_prefix("interface:"))
        .map(str::trim)
}

/// Names of the connected VPNs in `scutil --nc list`, without Tailscale, which runs beside G Verge by design.
#[cfg(any(target_os = "macos", test))]
fn connected_vpns(list: &str) -> Vec<&str> {
    list.lines()
        .filter(|line| line.contains("(Connected)"))
        .filter_map(|line| line.split('"').nth(1))
        .filter(|name| !name.to_ascii_lowercase().contains("tailscale"))
        .collect()
}

#[cfg(any(target_os = "macos", test))]
fn has_tailscale_address(ifconfig: &str) -> bool {
    ifconfig
        .lines()
        .filter_map(|line| line.trim().strip_prefix("inet "))
        .filter_map(|rest| rest.split_whitespace().next()?.parse().ok())
        .any(in_tailscale_range)
}

#[cfg(any(target_os = "macos", test))]
fn foreign_message(tailscale: bool, names: &[&str]) -> std::string::String {
    if tailscale {
        return "Весь интернет забирает Tailscale: в нем выбран выход через другой компьютер (Exit Node). \
                Открой Tailscale и в пункте Exit Node выбери None."
            .to_owned();
    }
    let program = if names.is_empty() {
        "другая программа VPN. Отключи VPN в ней".to_owned()
    } else {
        format!("другая программа VPN: {}. Отключи VPN в ней", names.join(", "))
    };
    format!(
        "Весь интернет этого Mac забирает {program}: одного закрытия окна мало. \
         То же можно сделать в Системных настройках, раздел VPN."
    )
}

#[cfg(target_os = "macos")]
fn output(program: &str, args: &[&str]) -> Option<std::string::String> {
    let output = std::process::Command::new(program).args(args).output().ok()?;
    Some(std::string::String::from_utf8_lossy(&output.stdout).into_owned())
}

/// `own` is the interface of G Verge's tunnel, absent while it has none.
#[cfg(target_os = "macos")]
fn find_foreign_tunnel(own: Option<&str>) -> Option<std::string::String> {
    // A name the system does not know means G Verge's tunnel cannot be told apart, so nothing is claimed.
    if own.is_some_and(|name| output("/sbin/ifconfig", &[name]).is_none_or(|text| text.is_empty())) {
        return None;
    }
    let taken = ["1.1.1.1", "8.8.8.8"].iter().find_map(|address| {
        let route = output("/sbin/route", &["-n", "get", address])?;
        let interface = route_interface(&route)?;
        (interface.starts_with("utun") && Some(interface) != own).then(|| interface.to_owned())
    })?;
    let tailscale = output("/sbin/ifconfig", &[&taken]).is_some_and(|text| has_tailscale_address(&text));
    let list = output("/usr/sbin/scutil", &["--nc", "list"]).unwrap_or_default();
    Some(foreign_message(tailscale, &connected_vpns(&list)))
}

/// Says which program took the Mac's traffic away from G Verge, or nothing when none did.
#[tauri::command]
#[specta::specta]
pub async fn foreign_tunnel() -> Option<std::string::String> {
    #[cfg(target_os = "macos")]
    {
        use crate::core::{handle::Handle, manager::CoreManager, manager::RunningMode};
        let own = if matches!(*CoreManager::global().get_running_mode(), RunningMode::NotRunning) {
            None
        } else {
            let tun = Handle::mihomo().get_base_config().await.ok()?.tun;
            if tun.enable && tun.device.is_empty() {
                return None;
            }
            tun.enable.then_some(tun.device)
        };
        tauri::async_runtime::spawn_blocking(move || find_foreign_tunnel(own.as_deref()))
            .await
            .ok()
            .flatten()
    }
    #[cfg(not(target_os = "macos"))]
    None
}

#[cfg(test)]
#[allow(clippy::expect_used, reason = "tests assert by panicking")]
mod tests {
    use super::*;
    use std::io::{Read as _, Write as _};

    /// Answers one request with the given HTTP response; `None` keeps silent.
    fn server(response: Option<&'static str>) -> std::string::String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let url = format!("http://{}/g-verge-link", listener.local_addr().expect("address"));
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let _ = stream.read(&mut [0; 1024]);
            match response {
                Some(text) => stream.write_all(text.as_bytes()).expect("write"),
                None => std::thread::sleep(Duration::from_secs(2)),
            }
        });
        url
    }

    #[tokio::test]
    async fn every_answer_of_the_server_ends_in_a_link_or_a_reason() {
        let ask = |response| async move { request_link(&server(response), Duration::from_millis(500)).await };
        let ok = "HTTP/1.1 200 OK\r\nContent-Length: 9\r\nConnection: close\r\n\r\nvless://x";
        assert_eq!(ask(Some(ok)).await, Ok("vless://x".to_owned()));
        let missing = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        assert!(ask(Some(missing)).await.expect_err("404").contains("404"));
        let page = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi";
        assert!(ask(Some(page)).await.expect_err("page").contains("не ссылку"));
        assert!(ask(None).await.expect_err("silence").contains("вовремя"));
    }

    #[tokio::test]
    async fn only_a_tailscale_address_is_asked() {
        assert!(fetch_server_link("8.8.8.8".to_owned()).await.is_err());
        assert!(fetch_server_link("100.64.0.1/x".to_owned()).await.is_err());
    }

    #[test]
    fn other_vpns_are_named() {
        let list = concat!(
            "Available network connection services in the current set (*=enabled):\n",
            "* (Connected)      A VPN (su.happ) \"Happ\" [VPN:su.happ]\n",
            "* (Connected)      B VPN (io.tailscale) \"Tailscale\" [VPN:io.tailscale]\n",
            "* (Disconnected)   C VPN (x) \"Other\" [VPN:x]\n",
        );
        assert_eq!(connected_vpns(list), ["Happ"]);
        assert!(foreign_message(false, &["Happ"]).contains("Happ"));
        assert_eq!(
            route_interface("   route to: 1.1.1.1\n  interface: utun6\n"),
            Some("utun6")
        );
        assert!(has_tailscale_address("\tinet 100.101.1.2 --> 100.101.1.2\n"));
        assert!(!has_tailscale_address("\tinet 198.18.0.1 --> 198.18.0.1\n"));
    }
}
