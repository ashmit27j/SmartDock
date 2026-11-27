//! Google Sheets (beta): OAuth 2.0 for installed apps (PKCE + loopback redirect) and a proxy for
//! Sheets API calls. Tokens stay on the Rust side: the refresh token lives in Windows Credential
//! Manager, the short-lived access token in memory, and the webview only ever gets API responses.
//! The proxy reaches nothing but `https://sheets.googleapis.com/v4/spreadsheets/…`.
//!
//! The OAuth client comes from the build (`SMARTDOCK_GOOGLE_CLIENT_ID`, and for "Desktop app"
//! clients `SMARTDOCK_GOOGLE_CLIENT_SECRET`, which Google treats as non-confidential for
//! installed apps). Builds without one report "not set up" instead of failing.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::secrets;

const CLIENT_ID: Option<&str> = option_env!("SMARTDOCK_GOOGLE_CLIENT_ID");
const CLIENT_SECRET: Option<&str> = option_env!("SMARTDOCK_GOOGLE_CLIENT_SECRET");
const SCOPE: &str = "https://www.googleapis.com/auth/spreadsheets";
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const API: &str = "https://sheets.googleapis.com";
/// Credential Manager entry for the refresh token. Reserved: the webview can't set or read it.
pub const REFRESH_SECRET: &str = "google-refresh-token";

static ACCESS: Mutex<Option<(String, Instant)>> = Mutex::new(None);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleStatus {
    configured: bool,
    connected: bool,
}

fn status() -> Result<GoogleStatus, String> {
    Ok(GoogleStatus {
        configured: CLIENT_ID.is_some(),
        connected: secrets::read(REFRESH_SECRET)?.is_some(),
    })
}

#[tauri::command]
pub fn google_status() -> Result<GoogleStatus, String> {
    status()
}

fn client_id() -> Result<&'static str, String> {
    CLIENT_ID.ok_or_else(|| {
        "Google Sheets isn't set up in this build (no OAuth client). Official releases include one."
            .to_string()
    })
}

fn random_bytes<const N: usize>() -> Result<[u8; N], String> {
    let mut buf = [0u8; N];
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{
            BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        };
        unsafe { BCryptGenRandom(None, &mut buf, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }
            .ok()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    {
        std::fs::File::open("/dev/urandom")
            .and_then(|mut f| f.read_exact(&mut buf))
            .map_err(|e| e.to_string())?;
    }
    Ok(buf)
}

fn b64url(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(bytes.len() * 4 / 3 + 2);
    for chunk in bytes.chunks(3) {
        let n = match chunk.len() {
            3 => (u32::from(chunk[0]) << 16) | (u32::from(chunk[1]) << 8) | u32::from(chunk[2]),
            2 => (u32::from(chunk[0]) << 16) | (u32::from(chunk[1]) << 8),
            _ => u32::from(chunk[0]) << 16,
        };
        let chars = chunk.len() + 1;
        for i in 0..chars {
            out.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    out
}

fn pct(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn unpct(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
                out.push(b'%');
            }
            b'+' => out.push(b' '),
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn form(pairs: &[(&str, &str)]) -> String {
    pairs
        .iter()
        .map(|(k, v)| format!("{}={}", pct(k), pct(v)))
        .collect::<Vec<_>>()
        .join("&")
}

fn open_browser(url: &str) -> Result<(), String> {
    std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Wait for Google to redirect the browser to our loopback port; return the query string.
fn wait_for_redirect(listener: TcpListener, deadline: Instant) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    loop {
        if Instant::now() > deadline {
            return Err("Google sign-in timed out. Try Connect again.".into());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                stream.set_nonblocking(false).ok();
                stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
                let mut buf = [0u8; 8192];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let line = req.lines().next().unwrap_or("");
                let target = line.split_whitespace().nth(1).unwrap_or("");
                // Browsers also ask for /favicon.ico; only the redirect carries a query.
                let Some(query) = target.split_once('?').map(|(_, q)| q.to_string()) else {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    continue;
                };
                let body = "<!doctype html><meta charset=utf-8><title>Smart Dock</title><body style=\"font-family:Segoe UI,sans-serif;padding:40px\"><h2>Smart Dock is connected to Google Sheets.</h2><p>You can close this tab.</p>";
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
                return Ok(query);
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == key).then(|| unpct(v))
    })
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

async fn token_request(body: String) -> Result<TokenResponse, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(TOKEN_URL)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let text = resp.text().await.map_err(|e| e.to_string())?;
    let t: TokenResponse = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if let Some(err) = &t.error {
        return Err(format!(
            "Google refused the sign-in: {}",
            t.error_description.clone().unwrap_or_else(|| err.clone())
        ));
    }
    Ok(t)
}

fn remember(t: &TokenResponse) {
    if let Some(a) = &t.access_token {
        let ttl = t.expires_in.unwrap_or(3600).saturating_sub(60);
        *ACCESS.lock().unwrap() = Some((a.clone(), Instant::now() + Duration::from_secs(ttl)));
    }
}

/// Sign in with Google in the default browser (PKCE, loopback redirect, 3-minute window).
#[tauri::command]
pub async fn google_connect() -> Result<GoogleStatus, String> {
    let id = client_id()?;
    let verifier = b64url(&random_bytes::<48>()?);
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    let state = b64url(&random_bytes::<16>()?);
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let url = format!(
        "{AUTH_URL}?{}",
        form(&[
            ("client_id", id),
            ("redirect_uri", &redirect),
            ("response_type", "code"),
            ("scope", SCOPE),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("state", &state),
            ("access_type", "offline"),
            ("prompt", "consent"),
        ])
    );
    open_browser(&url)?;
    let deadline = Instant::now() + Duration::from_secs(180);
    let query = tokio::task::spawn_blocking(move || wait_for_redirect(listener, deadline))
        .await
        .map_err(|e| e.to_string())??;
    if param(&query, "state").as_deref() != Some(state.as_str()) {
        return Err("The sign-in reply didn't match this request. Try again.".into());
    }
    if let Some(err) = param(&query, "error") {
        return Err(if err == "access_denied" {
            "Google access wasn't granted.".into()
        } else {
            format!("Google sign-in failed: {err}")
        });
    }
    let code = param(&query, "code").ok_or("Google didn't return a sign-in code.")?;
    let mut pairs = vec![
        ("client_id", id),
        ("code", code.as_str()),
        ("code_verifier", verifier.as_str()),
        ("grant_type", "authorization_code"),
        ("redirect_uri", redirect.as_str()),
    ];
    if let Some(secret) = CLIENT_SECRET {
        pairs.push(("client_secret", secret));
    }
    let t = token_request(form(&pairs)).await?;
    let refresh = t
        .refresh_token
        .clone()
        .ok_or("Google didn't return a refresh token. Remove Smart Dock's access in your Google account and connect again.")?;
    secrets::write_reserved(REFRESH_SECRET, &refresh)?;
    remember(&t);
    status()
}

#[tauri::command]
pub async fn google_disconnect() -> Result<GoogleStatus, String> {
    if let Some(refresh) = secrets::read(REFRESH_SECRET)? {
        // Best effort: also revoke the grant at Google.
        if let Ok(client) = reqwest::Client::builder().timeout(Duration::from_secs(10)).build() {
            let _ = client
                .post(REVOKE_URL)
                .header("content-type", "application/x-www-form-urlencoded")
                .body(form(&[("token", refresh.as_str())]))
                .send()
                .await;
        }
    }
    secrets::delete_reserved(REFRESH_SECRET)?;
    *ACCESS.lock().unwrap() = None;
    status()
}

async fn access_token() -> Result<String, String> {
    if let Some((tok, until)) = ACCESS.lock().unwrap().clone() {
        if Instant::now() < until {
            return Ok(tok);
        }
    }
    let refresh = secrets::read(REFRESH_SECRET)?
        .ok_or("Connect Google Sheets in Settings first.")?;
    let id = client_id()?;
    let mut pairs = vec![
        ("client_id", id),
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh.as_str()),
    ];
    if let Some(secret) = CLIENT_SECRET {
        pairs.push(("client_secret", secret));
    }
    let t = token_request(form(&pairs)).await?;
    remember(&t);
    t.access_token.ok_or_else(|| "Google didn't return an access token.".into())
}

#[derive(Deserialize)]
pub struct SheetsRequest {
    method: String,
    /// Path under https://sheets.googleapis.com, e.g. "/v4/spreadsheets/<id>/values/A1:B2".
    path: String,
    body: Option<String>,
}

#[derive(Serialize)]
pub struct SheetsResponse {
    status: u16,
    body: String,
}

fn allowed_path(path: &str) -> bool {
    path.starts_with("/v4/spreadsheets/")
        && !path.contains("..")
        && !path.contains('#')
        && path.chars().all(|c| !c.is_control() && c != ' ')
}

/// Call the Sheets API with the signed-in user's token. Only spreadsheet endpoints.
#[tauri::command]
pub async fn google_sheets_fetch(req: SheetsRequest) -> Result<SheetsResponse, String> {
    if !allowed_path(&req.path) {
        return Err("Only Google Sheets spreadsheet endpoints can be called.".into());
    }
    let method = match req.method.as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        _ => return Err("Unsupported method.".into()),
    };
    let token = access_token().await?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut b = client
        .request(method, format!("{API}{}", req.path))
        .bearer_auth(token);
    if let Some(body) = req.body {
        b = b.header("content-type", "application/json").body(body);
    }
    let resp = b.send().await.map_err(|e| {
        if e.is_connect() {
            "Can't reach Google Sheets. Check your internet connection.".to_string()
        } else {
            e.to_string()
        }
    })?;
    let status = resp.status().as_u16();
    if status == 401 {
        *ACCESS.lock().unwrap() = None;
    }
    let body = resp.text().await.map_err(|e| e.to_string())?;
    Ok(SheetsResponse { status, body })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64url_matches_rfc4648() {
        assert_eq!(b64url(b""), "");
        assert_eq!(b64url(b"f"), "Zg");
        assert_eq!(b64url(b"fo"), "Zm8");
        assert_eq!(b64url(b"foo"), "Zm9v");
        assert_eq!(b64url(&[0xfb, 0xff]), "-_8");
    }

    #[test]
    fn pkce_challenge_matches_rfc7636_example() {
        let v = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(b64url(&Sha256::digest(v.as_bytes())), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn query_params_decode() {
        let q = "state=abc&code=4%2F0Ab_cd&scope=x+y";
        assert_eq!(param(q, "code").as_deref(), Some("4/0Ab_cd"));
        assert_eq!(param(q, "scope").as_deref(), Some("x y"));
        assert_eq!(param(q, "nope"), None);
    }

    #[test]
    fn only_spreadsheet_paths_are_proxied() {
        assert!(allowed_path("/v4/spreadsheets/abc/values/Sheet1!A1:B2"));
        assert!(!allowed_path("/v1/files"));
        assert!(!allowed_path("/v4/spreadsheets/../../drive"));
        assert!(!allowed_path("/v4/spreadsheets/a b"));
    }
}
