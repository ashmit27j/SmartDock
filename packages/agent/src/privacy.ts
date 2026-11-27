/**
 * Privacy modes (§5 "Security & safety"): what workbook content a model may see.
 *
 * - Local-only: every cloud provider is switched off; only servers on this PC are called, and a
 *   request to any other host is refused before it leaves (see `assertAllowedUrl`).
 * - Schema-only: the model sees sheet/table/column names, types and at most 5 sample rows.
 * - Private columns: values in these columns (matched by header name or column letter) are
 *   replaced with a placeholder before anything is sent. Headers stay so the model can still
 *   refer to the column.
 *
 * Schema-only and private columns apply when a cloud model is in the chain; local models see the
 * workbook as usual unless `applyToLocal` is set.
 */
import type { Snapshot } from "./prompt";
import { isLocal, type ModelRef } from "./registry";

export interface PrivacySettings {
  localOnly: boolean;
  schemaOnly: boolean;
  /** Header names (case-insensitive) or column letters ("C"). */
  privateColumns: string[];
  /** Also redact for models on this PC. */
  applyToLocal: boolean;
}

export const SCHEMA_ONLY_ROWS = 5;
export const MASK = "‹private›";

export function defaultPrivacy(): PrivacySettings {
  return { localOnly: false, schemaOnly: false, privateColumns: [], applyToLocal: false };
}

export function normalisePrivacy(raw: unknown): PrivacySettings {
  const base = defaultPrivacy();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<PrivacySettings>;
  return {
    localOnly: r.localOnly === true,
    schemaOnly: r.schemaOnly === true,
    applyToLocal: r.applyToLocal === true,
    privateColumns: Array.isArray(r.privateColumns)
      ? [
          ...new Set(
            r.privateColumns
              .filter((c): c is string => typeof c === "string")
              .map((c) => c.trim())
              .filter(Boolean),
          ),
        ].slice(0, 100)
      : [],
  };
}

/** "Email, phone ; C" → ["Email", "phone", "C"]. */
export function parseColumnList(text: string): string[] {
  return normalisePrivacy({ privateColumns: text.split(/[,;\n]/) }).privateColumns;
}

/** Anything to redact at all? */
export function redacts(p: PrivacySettings): boolean {
  return p.schemaOnly || p.privateColumns.length > 0;
}

/** Should the snapshot be redacted before going to these models? */
export function needsRedaction(p: PrivacySettings, refs: readonly ModelRef[]): boolean {
  if (!redacts(p)) return false;
  return p.applyToLocal || refs.some((r) => !isLocal(r.provider));
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return LOOPBACK.has(host) || host.endsWith(".localhost") || /^127\./.test(host);
  } catch {
    return false;
  }
}

export class PrivacyError extends Error {
  readonly kind = "privacy";
  constructor(message: string) {
    super(message);
    this.name = "PrivacyError";
  }
}

/** Local-only mode: refuse any model request that would leave this PC. */
export function assertAllowedUrl(p: PrivacySettings, url: string): void {
  if (p.localOnly && !isLoopbackUrl(url))
    throw new PrivacyError(
      `Local-only mode is on, so Smart Dock won't contact ${safeHost(url)}. Turn it off in Settings → Privacy to use cloud models.`,
    );
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "that server";
  }
}

const norm = (s: unknown) =>
  String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");

/** Is this column (letter + header) private? */
export function isPrivateColumn(p: PrivacySettings, letter: string, header: unknown): boolean {
  if (!p.privateColumns.length) return false;
  const h = norm(header);
  return p.privateColumns.some((c) => {
    if (/^[A-Z]{1,3}$/.test(c) && c === letter.toUpperCase()) return true;
    return h !== "" && norm(c) === h;
  });
}

/**
 * The snapshot a model is allowed to see. Never mutates the input: the composer and built-in
 * tools keep using the full snapshot locally.
 */
export function redactSnapshot(snap: Snapshot, p: PrivacySettings): Snapshot {
  if (!redacts(p)) return snap;
  const out: Snapshot = { ...snap };
  const pv = snap.preview;
  if (pv) {
    const privateIdx = pv.columns
      .map((c, i) => (isPrivateColumn(p, c.column, c.header) ? i : -1))
      .filter((i) => i >= 0);
    const rows = p.schemaOnly ? pv.sampleRows.slice(0, SCHEMA_ONLY_ROWS) : pv.sampleRows;
    out.preview = {
      ...pv,
      columns: pv.columns.map((c, i) =>
        privateIdx.includes(i) ? { ...c, type: `${c.type}, private` } : c,
      ),
      sampleRows: rows.map((row) =>
        privateIdx.length
          ? row.map((v, i) => (privateIdx.includes(i) && v !== null && v !== "" ? MASK : v))
          : row,
      ),
    };
  }
  if (p.schemaOnly) {
    // Named-range formulas and any extra fields the bridge adds may carry values: drop them.
    out.names = snap.names?.map((n) => ({ name: n.name }));
    for (const k of Object.keys(out))
      if (!KNOWN_KEYS.has(k)) delete (out as Record<string, unknown>)[k];
  }
  return out;
}

const KNOWN_KEYS = new Set([
  "workbook",
  "activeSheet",
  "selection",
  "sheets",
  "tables",
  "names",
  "preview",
  "excel",
  "app",
]);
