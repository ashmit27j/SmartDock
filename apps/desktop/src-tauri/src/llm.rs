//! Rust-side HTTP for model providers. The agent passes this as a custom `fetch` to the
//! AI SDK: no CORS problems with local servers, and API keys are added here from the
//! credential store so they never enter the webview.

use std::collections::HashMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::secrets;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmRequest {
    pub url: String,
    #[serde(default = "default_method")]
    pub method: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub body: Option<String>,
    /// Name of a stored secret to send as `Authorization: Bearer <key>`.
    pub auth_secret: Option<String>,
    /// Header name to use instead of Authorization (e.g. "x-api-key"); value is the raw key.
    pub auth_header: Option<String>,
    pub timeout_ms: Option<u64>,
}

fn default_method() -> String {
    "POST".into()
}

#[derive(Debug, Serialize)]
pub struct LlmResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
}

#[tauri::command]
pub async fn llm_fetch(req: LlmRequest) -> Result<LlmResponse, String> {
    let url = reqwest::Url::parse(&req.url).map_err(|e| format!("Bad URL: {e}"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only http(s) model endpoints are allowed.".into());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(req.timeout_ms.unwrap_or(180_000)))
        .build()
        .map_err(|e| e.to_string())?;
    let method = reqwest::Method::from_bytes(req.method.as_bytes()).map_err(|e| e.to_string())?;
    let mut builder = client.request(method, url);
    for (k, v) in &req.headers {
        // The webview never supplies credentials itself.
        if k.eq_ignore_ascii_case("authorization") || k.eq_ignore_ascii_case("x-api-key") {
            continue;
        }
        builder = builder.header(k, v);
    }
    // A missing key is not an error here: local/custom servers often need none, and hosted
    // providers answer 401, which the UI reports as "check your API key".
    if let Some(key) = match &req.auth_secret {
        Some(name) => secrets::read(name)?,
        None => None,
    } {
        builder = match &req.auth_header {
            Some(h) => builder.header(h.as_str(), key),
            None => builder.bearer_auth(key),
        };
    }
    if let Some(body) = req.body {
        builder = builder.body(body);
    }

    let resp = builder.send().await.map_err(|e| {
        if e.is_connect() {
            format!(
                "Could not connect to {}. Is the model server running?",
                req.url
            )
        } else if e.is_timeout() {
            "The model took too long to answer.".into()
        } else {
            e.to_string()
        }
    })?;
    let status = resp.status().as_u16();
    let headers = resp
        .headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.to_string(), v.to_string())))
        .collect();
    let body = resp.text().await.map_err(|e| e.to_string())?;
    Ok(LlmResponse {
        status,
        headers,
        body,
    })
}
