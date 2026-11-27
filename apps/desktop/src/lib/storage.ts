import {
  type AgentSettings,
  migrateSettings,
  pruneLedger,
  type UsageEntry,
} from "@smartdock/agent";
import { type Library, migrateLibrary } from "@smartdock/recipes";

import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./native";

// Non-secret preferences only. API keys live in Windows Credential Manager (see native.ts).
// In the desktop app they are kept in %APPDATA%\dev.smartdock.desktop\settings.json (Rust:
// store.rs), loaded once by `initStorage` before the UI renders; the browser preview (and a
// failed load) falls back to localStorage.

const SETTINGS_KEY = "ae-settings";
const LEGACY_PROVIDER_KEY = "ae-provider";
const HISTORY_KEY = "ae-history";
const USAGE_KEY = "ae-usage";
const MIC_KEY = "ae-mic-device";
const LIBRARY_KEY = "ae-library";
const PREFS_KEY = "ae-prefs";

/** Everything that moves from localStorage to the settings file on first run of Phase 6. */
const MIGRATED_KEYS = [
  SETTINGS_KEY,
  LEGACY_PROVIDER_KEY,
  HISTORY_KEY,
  USAGE_KEY,
  MIC_KEY,
  LIBRARY_KEY,
  PREFS_KEY,
];

const cache = new Map<string, unknown>();
let fileBacked = false;
let queue: Promise<unknown> = Promise.resolve();

function localRead(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

/** Load the settings file (or migrate localStorage into it). Call once before rendering. */
export async function initStorage(): Promise<void> {
  if (!inTauri) return;
  try {
    const stored = await invoke<Record<string, unknown>>("store_load");
    const keys = Object.keys(stored);
    if (keys.length) for (const k of keys) cache.set(k, stored[k]);
    else
      for (const k of MIGRATED_KEYS) {
        const v = localRead(k);
        if (v === undefined) continue;
        cache.set(k, v);
        await invoke("store_set", { key: k, value: v });
      }
    fileBacked = true;
  } catch (e) {
    console.warn("settings file unavailable; using browser storage", e);
  }
}

function read<T>(key: string, fallback: T): T {
  if (fileBacked) return cache.has(key) ? (cache.get(key) as T) : fallback;
  const v = localRead(key);
  return v === undefined ? fallback : (v as T);
}

function write(key: string, value: unknown): void {
  if (fileBacked) {
    cache.set(key, value);
    // Serialise writes so an older value never lands after a newer one.
    queue = queue
      .then(() => invoke("store_set", { key, value: value ?? null }))
      .catch((e) => console.warn(`couldn't save ${key}`, e));
    return;
  }
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable: settings just won't persist this session.
  }
}

/** Model settings; carries a Phase 1–2 single-provider setting over on first run. */
export function loadSettings(): AgentSettings {
  return migrateSettings(
    read<unknown>(SETTINGS_KEY, null) ?? read<unknown>(LEGACY_PROVIDER_KEY, null),
  );
}

export function saveSettings(s: AgentSettings): void {
  write(SETTINGS_KEY, s);
}

export function loadLedger(): UsageEntry[] {
  return pruneLedger(read<UsageEntry[]>(USAGE_KEY, []));
}

export function saveLedger(entries: readonly UsageEntry[]): void {
  write(USAGE_KEY, pruneLedger(entries));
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
  /** Estimated USD for the run's model calls; null when a price was unknown. */
  cost?: number | null;
  /** Models skipped by the fallback chain before `model` answered. */
  hops?: string[];
  /** Set when the request was spoken. */
  source?: "voice";
  /** Set when a toolbar button, command or recipe ran it (no model call for built-in tools). */
  via?: string;
}

export function loadHistory(): HistoryEntry[] {
  return read<HistoryEntry[]>(HISTORY_KEY, []);
}

export function saveHistory(entries: HistoryEntry[]): void {
  write(HISTORY_KEY, entries.slice(0, 50));
}

/** Forget saved request history (when the user turns history off). */
export function clearHistory(): void {
  write(HISTORY_KEY, []);
}

/** Chosen microphone id, or null for the system default. */
export function loadMicDevice(): string | null {
  return read<string | null>(MIC_KEY, null);
}

export function saveMicDevice(id: string | null): void {
  write(MIC_KEY, id);
}

/** Toolbars and recipes (§7.2); a damaged or missing value falls back to the General toolbar. */
export function loadLibrary(): Library {
  return migrateLibrary(read<unknown>(LIBRARY_KEY, null));
}

export function saveLibrary(lib: Library): void {
  write(LIBRARY_KEY, lib);
}

export interface Prefs {
  /** Apply built-in tool plans without a preview when every step is "safe". */
  autoApplySafe: boolean;
  /** First-run setup finished or skipped (§7.7). */
  onboarded: boolean;
  /** Opt-in: send saved crash reports (builds with a report endpoint only). */
  crashReports: boolean;
  /** Look for a new version once a day. */
  updateCheck: boolean;
  /** Last update check (ISO time). */
  lastUpdateCheck?: string;
  /**
   * Keep the request history on this PC across restarts (chosen in setup). Off by default: only
   * toolbars, recipes and settings are saved; history lasts for the session.
   */
  saveHistory: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  autoApplySafe: true,
  onboarded: false,
  crashReports: false,
  updateCheck: true,
  saveHistory: false,
};

export function loadPrefs(): Prefs {
  const stored = read<Partial<Prefs>>(PREFS_KEY, {});
  // Anyone who already has model settings set up before Phase 6 skips the first-run tour.
  const existing = read<unknown>(SETTINGS_KEY, null) !== null;
  return { ...DEFAULT_PREFS, onboarded: existing, ...stored };
}

export function savePrefs(p: Prefs): void {
  write(PREFS_KEY, p);
}
