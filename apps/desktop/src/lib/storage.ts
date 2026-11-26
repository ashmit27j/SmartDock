import { PROVIDERS, type ProviderSettings } from "@autoexcel/agent";

// Non-secret preferences only. API keys live in Windows Credential Manager (see native.ts).
// Phase 3 moves settings to tauri-plugin-store and history to the SQLite journal.

const SETTINGS_KEY = "ae-provider";
const HISTORY_KEY = "ae-history";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable: settings just won't persist this session.
  }
}

export function loadProvider(): ProviderSettings {
  const def = PROVIDERS.ollama;
  return read<ProviderSettings>(SETTINGS_KEY, {
    kind: "ollama",
    baseUrl: def.baseUrl,
    model: def.model,
  });
}

export function saveProvider(s: ProviderSettings): void {
  write(SETTINGS_KEY, s);
}

export interface HistoryEntry {
  runId: string;
  request: string;
  summary: string;
  workbook: string | null;
  model: string;
  steps: string[];
  status: "applied" | "partial" | "undone";
  at: string;
  durationMs: number;
  tokens: { input: number; output: number };
  /** Set when the request was spoken. */
  source?: "voice";
}

export function loadHistory(): HistoryEntry[] {
  return read<HistoryEntry[]>(HISTORY_KEY, []);
}

export function saveHistory(entries: HistoryEntry[]): void {
  write(HISTORY_KEY, entries.slice(0, 50));
}

const MIC_KEY = "ae-mic-device";

/** Chosen microphone id, or null for the system default. */
export function loadMicDevice(): string | null {
  return read<string | null>(MIC_KEY, null);
}

export function saveMicDevice(id: string | null): void {
  write(MIC_KEY, id);
}
