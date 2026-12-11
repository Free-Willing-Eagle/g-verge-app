use std::time::Duration;

use reqwest::{Client, StatusCode};

const PROBE_TIMEOUT: Duration = Duration::from_secs(10);

/// Why a site did not open; the code is translated by the Test page.
pub(crate) struct Blocked {
    pub status: &'static str,
    pub reason: String,
}

/// Opens the main page the way a browser would and reports whether it answered.
pub(crate) async fn open_page(client: &Client, url: &str) -> Result<(), Blocked> {
    let response = match tokio::time::timeout(PROBE_TIMEOUT, client.get(url).send()).await {
        Err(_) => return Err(failed("timeout")),
        Ok(Err(error)) => return Err(failed(error_reason(&error))),
        Ok(Ok(response)) => response,
    };

    // A Cloudflare browser check means the site itself was reached.
    if response.headers().contains_key("cf-mitigated") {
        return Ok(());
    }

    match response.status() {
        StatusCode::UNAVAILABLE_FOR_LEGAL_REASONS => Err(Blocked {
            status: "No",
            reason: "legal".into(),
        }),
        StatusCode::FORBIDDEN => Err(Blocked {
            status: "No",
            reason: "forbidden".into(),
        }),
        status if status.is_server_error() => Err(failed(&format!("http:{}", status.as_u16()))),
        _ => Ok(()),
    }
}

fn failed(reason: &str) -> Blocked {
    Blocked {
        status: "Failed",
        reason: reason.into(),
    }
}

fn error_reason(error: &reqwest::Error) -> &'static str {
    if error.is_timeout() {
        "timeout"
    } else if error.is_connect() {
        "connect"
    } else if error.is_redirect() {
        "redirect"
    } else {
        "network"
    }
}
