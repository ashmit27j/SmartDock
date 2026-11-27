import { BridgeCallError, type BridgeLike, type SecretFetch } from "@autoexcel/agent";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export const inTauri = isTauri();

/** ExcelBridge via the Rust sidecar client. Errors carry a stable `kind`. */
export const bridge: BridgeLike = {
  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!inTauri)
      throw new BridgeCallError(
        "no_desktop",
        "Run inside the AutoExcel desktop app to reach Excel.",
      );
    try {
      return await invoke<T>("bridge_call", { method, params });
    } catch (e) {
      const err = e as { kind?: string; message?: string };
      throw new BridgeCallError(err.kind ?? "bridge_error", err.message ?? String(e));
    }
  },
};

interface NativeResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const NULL_BODY = new Set([101, 204, 205, 304]);

/**
 * `fetch` for model providers, executed in Rust (no CORS; the API key named by `secretName`
 * is added from Windows Credential Manager, in `authHeader` or as a Bearer token, and never
 * enters this webview).
 */
export const secretFetch: SecretFetch =
  ({ secretName, authHeader, timeoutMs }) =>
  async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    const body =
      typeof init?.body === "string"
        ? init.body
        : init?.body
          ? await new Response(init.body).text()
          : undefined;
    if (!inTauri) return fetch(input, init);
    const res = await invoke<NativeResponse>("llm_fetch", {
      req: {
        url,
        method: init?.method ?? "GET",
        headers,
        body,
        authSecret: secretName,
        authHeader,
        timeoutMs,
      },
    });
    return new Response(NULL_BODY.has(res.status) ? null : res.body, {
      status: res.status,
      headers: res.headers,
    });
  };

export const secrets = {
  has: (name: string) =>
    inTauri ? invoke<boolean>("secret_has", { name }) : Promise.resolve(false),
  set: (name: string, value: string) => invoke<void>("secret_set", { name, value }),
  remove: (name: string) => invoke<void>("secret_delete", { name }),
};

export const overlay = {
  hide: () => (inTauri ? invoke<void>("overlay_hide") : Promise.resolve()),
  setSize: (width: number, height: number) =>
    inTauri ? invoke<void>("overlay_set_size", { width, height }) : Promise.resolve(),
};

// ---------- voice (Rust: src-tauri/src/voice) ----------

export type MicPhase = "idle" | "listening" | "processing";

export interface VoiceModel {
  id: string;
  name: string;
  description: string;
  license: string;
  sizeBytes: number;
  installed: boolean;
}

export interface VoiceStatus {
  models: VoiceModel[];
  activeModel: string;
  engine: "none" | "loading" | "ready" | "error";
  recording: boolean;
  downloading: string | null;
  devices: { id: string; name: string; isDefault: boolean }[];
  device: string | null;
  hotkey: string;
  modelsDir: string;
}

export interface Transcript {
  text: string;
  audioMs: number;
  speechMs: number;
  processMs: number;
  source: "button" | "hotkey" | string;
}

export interface DownloadProgress {
  model: string;
  received: number;
  total: number;
  stage: "downloading" | "verifying" | "done" | "error";
  file: string;
  error?: string | null;
}

export interface VoiceEvents {
  "voice-state": { state: MicPhase; source: string };
  "voice-level": number;
  "voice-transcript": Transcript;
  "voice-error": { kind: string; message: string };
  "voice-engine": VoiceStatus["engine"];
  "voice-download": DownloadProgress;
}

const noop = () => Promise.resolve();

export const voice = {
  status: () => (inTauri ? invoke<VoiceStatus>("voice_status") : Promise.resolve(null)),
  download: (id: string) => invoke<void>("voice_download", { id }),
  cancelDownload: () => (inTauri ? invoke<void>("voice_cancel_download") : noop()),
  deleteModel: (id: string) => invoke<void>("voice_delete_model", { id }),
  setDevice: (id: string | null) => (inTauri ? invoke<void>("voice_set_device", { id }) : noop()),
  start: () => (inTauri ? invoke<void>("voice_start") : noop()),
  stop: () => (inTauri ? invoke<void>("voice_stop") : noop()),
  cancel: () => (inTauri ? invoke<void>("voice_cancel") : noop()),
};

/** Subscribe to a Rust event; returns an unsubscribe function usable directly in an effect. */
export function onNative<K extends keyof VoiceEvents>(
  event: K,
  handler: (payload: VoiceEvents[K]) => void,
): () => void {
  if (!inTauri) return () => {};
  const off = listen<VoiceEvents[K]>(event, (e) => handler(e.payload));
  return () => {
    void off.then((f) => f());
  };
}

// ---------- Phase 4: key sequences, deep links, exports ----------

export interface KeyChordPayload {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  win: boolean;
  key: string | null;
}

export const shell = {
  /** Bring Excel forward and replay a validated key sequence. */
  sendKeys: (chords: KeyChordPayload[]) =>
    inTauri
      ? invoke<void>("send_keys", { chords })
      : Promise.reject(new Error("Key sequences need the desktop app.")),
  /** A deep link that arrived before the UI was listening (first launch from a link). */
  takeDeepLink: () => (inTauri ? invoke<string | null>("deep_link_take") : Promise.resolve(null)),
  /** Save text to Documents\AutoExcel\Exports; returns the full path. */
  saveExport: (name: string, contents: string) => invoke<string>("save_export", { name, contents }),
  reveal: (path: string) => (inTauri ? invoke<void>("reveal_path", { path }) : noop()),
};

/** `autoexcel://…` clicked while the app is running. */
export function onDeepLink(handler: (link: string) => void): () => void {
  if (!inTauri) return () => {};
  const off = listen<string>("deep-link", (e) => handler(e.payload));
  return () => {
    void off.then((f) => f());
  };
}

// ---------- Phase 6: crash reports, updates ----------

export interface CrashStatus {
  canSend: boolean;
  dir: string;
  pending: { path: string; summary: string }[];
}

export const crashes = {
  record: (kind: "render" | "error" | "rejection", message: string, stack?: string) =>
    inTauri
      ? invoke<string>("crash_record", { report: { kind, message, stack } })
      : Promise.resolve(""),
  status: () => (inTauri ? invoke<CrashStatus>("crash_status") : Promise.resolve(null)),
  send: () => invoke<number>("crash_send"),
  clear: () => (inTauri ? invoke<void>("crash_clear") : noop()),
};

export interface UpdateInfo {
  configured: boolean;
  current: string;
  available: string | null;
  notes: string | null;
}

export const updates = {
  check: () => (inTauri ? invoke<UpdateInfo>("update_check") : Promise.resolve(null)),
  install: () => invoke<void>("update_install"),
};
