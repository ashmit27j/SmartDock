//! Client for the ExcelBridge sidecar (JSON-RPC 2.0, newline-delimited over stdio).
//! Spawns the bridge on first use, restarts it if it dies, and health-checks it.

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};

/// Error returned to the UI: `kind` is stable (excel_busy, excel_not_running, bridge_missing, …).
#[derive(Debug, Clone, Serialize)]
pub struct BridgeError {
    pub kind: String,
    pub message: String,
}

impl BridgeError {
    fn new(kind: &str, message: impl Into<String>) -> Self {
        Self {
            kind: kind.into(),
            message: message.into(),
        }
    }
}

type Pending = Arc<std::sync::Mutex<HashMap<u64, oneshot::Sender<Value>>>>;

struct Running {
    child: Child,
    stdin: ChildStdin,
}

pub struct Bridge {
    running: Mutex<Option<Running>>,
    pending: Pending,
    next_id: AtomicU64,
    app: AppHandle,
}

/// Slightly above the bridge's own 30 s per-call timeout, so the bridge reports first.
const CALL_TIMEOUT: Duration = Duration::from_secs(35);

impl Bridge {
    pub fn new(app: AppHandle) -> Self {
        Self {
            running: Mutex::new(None),
            pending: Arc::new(std::sync::Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
            app,
        }
    }

    fn exe_path(&self) -> Option<PathBuf> {
        if let Ok(p) = std::env::var("AUTOEXCEL_BRIDGE") {
            return Some(PathBuf::from(p));
        }
        let mut candidates = Vec::new();
        if let Ok(dir) = self.app.path().resource_dir() {
            candidates.push(dir.join("bridge").join("ExcelBridge.exe"));
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("ExcelBridge.exe"));
            }
        }
        // Dev build output (bridge/out) relative to this crate.
        candidates.push(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("..")
                .join("..")
                .join("..")
                .join("bridge")
                .join("out")
                .join("ExcelBridge.exe"),
        );
        candidates.into_iter().find(|p| p.exists())
    }

    async fn spawn(&self) -> Result<Running, BridgeError> {
        let exe = self.exe_path().ok_or_else(|| {
            BridgeError::new(
                "bridge_missing",
                "ExcelBridge.exe was not found. Build it with `dotnet build bridge/ExcelBridge`.",
            )
        })?;

        let mut cmd = Command::new(&exe);
        cmd.arg("--parent-pid")
            .arg(std::process::id().to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

        let mut child = cmd.spawn().map_err(|e| {
            BridgeError::new(
                "bridge_missing",
                format!("Could not start ExcelBridge: {e}"),
            )
        })?;
        let stdin = child.stdin.take().expect("piped stdin");
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = child.stderr.take().expect("piped stderr");

        let pending = self.pending.clone();
        let app = self.app.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(msg) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                let Some(id) = msg.get("id").and_then(Value::as_u64) else {
                    continue;
                };
                if let Some(tx) = pending.lock().unwrap().remove(&id) {
                    let _ = tx.send(msg);
                }
            }
            // Bridge exited: fail everything still waiting (dropping senders wakes receivers).
            pending.lock().unwrap().clear();
            let _ = app.emit("bridge-status", json!({ "state": "stopped" }));
        });
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                log::info!("[bridge] {line}");
            }
        });

        let _ = self
            .app
            .emit("bridge-status", json!({ "state": "running" }));
        Ok(Running { child, stdin })
    }

    /// Call a bridge method. Restarts the bridge once if it has died.
    pub async fn call(&self, method: &str, params: Value) -> Result<Value, BridgeError> {
        for attempt in 0..2 {
            let id = self.next_id.fetch_add(1, Ordering::Relaxed);
            let (tx, rx) = oneshot::channel();
            {
                let mut guard = self.running.lock().await;
                let alive = match guard.as_mut() {
                    Some(r) => matches!(r.child.try_wait(), Ok(None)),
                    None => false,
                };
                if !alive {
                    *guard = Some(self.spawn().await?);
                }
                let running = guard.as_mut().expect("bridge running");
                self.pending.lock().unwrap().insert(id, tx);
                let line = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
                    .to_string() + "\n";
                if running.stdin.write_all(line.as_bytes()).await.is_err()
                    || running.stdin.flush().await.is_err()
                {
                    self.pending.lock().unwrap().remove(&id);
                    *guard = None;
                    continue;
                }
            }

            match tokio::time::timeout(CALL_TIMEOUT, rx).await {
                Ok(Ok(msg)) => {
                    if let Some(err) = msg.get("error") {
                        let kind = err
                            .pointer("/data/kind")
                            .and_then(Value::as_str)
                            .unwrap_or("bridge_error");
                        let message = err
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("Bridge error");
                        return Err(BridgeError::new(kind, message));
                    }
                    return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
                }
                Ok(Err(_)) if attempt == 0 => continue, // bridge died mid-call: restart and retry once
                Ok(Err(_)) => {
                    return Err(BridgeError::new(
                        "bridge_crashed",
                        "ExcelBridge stopped unexpectedly.",
                    ))
                }
                Err(_) => {
                    self.pending.lock().unwrap().remove(&id);
                    self.restart().await;
                    return Err(BridgeError::new(
                        "excel_unresponsive",
                        "Excel didn't respond in time. Close any open dialog in Excel and try again.",
                    ));
                }
            }
        }
        Err(BridgeError::new(
            "bridge_crashed",
            "ExcelBridge could not be started.",
        ))
    }

    pub async fn restart(&self) {
        if let Some(mut r) = self.running.lock().await.take() {
            let _ = r.child.kill().await;
        }
    }

    /// Ping every 15 s; a hung bridge is killed and restarted lazily on the next call.
    pub fn start_health_check(self: &Arc<Self>) {
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(15)).await;
                if me.running.lock().await.is_none() {
                    continue;
                }
                let ping =
                    tokio::time::timeout(Duration::from_secs(5), me.call("bridge.ping", json!({})))
                        .await;
                if !matches!(ping, Ok(Ok(_))) {
                    log::warn!("bridge health check failed; restarting");
                    me.restart().await;
                }
            }
        });
    }
}

#[tauri::command]
pub async fn bridge_call(
    bridge: tauri::State<'_, Arc<Bridge>>,
    method: String,
    params: Option<Value>,
) -> Result<Value, BridgeError> {
    bridge
        .call(&method, params.unwrap_or_else(|| json!({})))
        .await
}
