import {
  type AgentSettings,
  migrateSettings,
  pruneLedger,
  type UsageEntry,
} from "@autoexcel/agent";
import { type Library, migrateLibrary } from "@autoexcel/recipes";

// Non-secret preferences only. API keys live in Windows Credential Manager (see native.ts).

const SETTINGS_KEY = "ae-settings";
const LEGACY_PROVIDER_KEY = "ae-provider";
const HISTORY_KEY = "ae-history";
const USAGE_KEY = "ae-usage";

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

const MIC_KEY = "ae-mic-device";

/** Chosen microphone id, or null for the system default. */
export function loadMicDevice(): string | null {
  return read<string | null>(MIC_KEY, null);
}

export function saveMicDevice(id: string | null): void {
  write(MIC_KEY, id);
}

const LIBRARY_KEY = "ae-library";

/** Toolbars and recipes (§7.2); a damaged or missing value falls back to the General toolbar. */
export function loadLibrary(): Library {
  return migrateLibrary(read<unknown>(LIBRARY_KEY, null));
}

export function saveLibrary(lib: Library): void {
  write(LIBRARY_KEY, lib);
}

const PREFS_KEY = "ae-prefs";

export interface Prefs {
  /** Apply built-in tool plans without a preview when every step is "safe". */
  autoApplySafe: boolean;
}

export function loadPrefs(): Prefs {
  return { autoApplySafe: true, ...read<Partial<Prefs>>(PREFS_KEY, {}) };
}

export function savePrefs(p: Prefs): void {
  write(PREFS_KEY, p);
}
