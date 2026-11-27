/**
 * Google Sheets bridge (beta). Speaks the same `call(method, params)` protocol as ExcelBridge, so
 * the planner, previews, apply/verify and undo work unchanged; behind it, ops become Sheets API
 * v4 requests. HTTP goes through a caller-supplied function (in the app: the Rust proxy, which adds
 * the user's OAuth token), so this module never sees credentials.
 *
 * Undo: before an op changes cells, the affected rectangle's values and formats are read with
 * `includeGridData` and restored with one `updateCells` on undo; added sheets are deleted, renamed
 * sheets renamed back, frozen panes and inserted rows/columns reverted. Runs live in memory for
 * the session (Google's own version history covers anything older).
 */
import { BridgeCallError, type BridgeLike } from "./agent";
import { colToNum, numToCol } from "./composer";
import type { Snapshot } from "./prompt";

/** Sheets API transport: path under https://sheets.googleapis.com. Resolves to the JSON body. */
export type SheetsHttp = (
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
) => Promise<unknown>;

interface SheetProps {
  sheetId: number;
  title: string;
  index: number;
  hidden?: boolean;
  gridProperties?: {
    rowCount?: number;
    columnCount?: number;
    frozenRowCount?: number;
    frozenColumnCount?: number;
  };
}
interface Meta {
  title: string;
  sheets: SheetProps[];
}
interface Grid {
  sheetId: number;
  sheet: string;
  r1: number; // 0-based inclusive
  r2: number; // 0-based exclusive
  c1: number;
  c2: number;
}
type Cell = Record<string, unknown>;
type Inverse =
  | { kind: "cells"; grid: Grid; rows: Cell[][] }
  | { kind: "deleteSheet"; sheetId: number }
  | { kind: "rename"; sheetId: number; title: string }
  | { kind: "frozen"; sheetId: number; rows: number; columns: number }
  | {
      kind: "deleteDimension";
      sheetId: number;
      dimension: "ROWS" | "COLUMNS";
      start: number;
      end: number;
    }
  | { kind: "deleteConditional"; sheetId: number; index: number }
  | { kind: "clearFilter"; sheetId: number }
  | { kind: "widths"; sheetId: number; widths: { index: number; px: number }[] };

interface Run {
  id: string;
  label?: string;
  created: string;
  undone: boolean;
  inverses: Inverse[];
  ops: string[];
}

const MAX_CELLS = 50_000;

/** The spreadsheet id from a docs.google.com URL (or the id itself). */
export function spreadsheetIdFrom(input: string): string | null {
  const m =
    /\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(input) ??
    /^([a-zA-Z0-9_-]{25,})$/.exec(input.trim());
  return m?.[1] ?? null;
}

function hex(color: string): { red: number; green: number; blue: number } {
  let h = color.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const n = Number.parseInt(h, 16);
  return { red: ((n >> 16) & 255) / 255, green: ((n >> 8) & 255) / 255, blue: (n & 255) / 255 };
}

const quote = (s: string) =>
  /^[A-Za-z_][A-Za-z0-9_.]*$/.test(s) ? s : `'${s.replace(/'/g, "''")}'`;

/** Number-format presets, same patterns as the Excel bridge. */
export function sheetsNumberFormat(
  preset: string,
  decimals?: number,
  symbol?: string,
): { type: string; pattern?: string } | null {
  const d = (n: number) => (n <= 0 ? "" : `.${"0".repeat(Math.min(n, 10))}`);
  const s = symbol ?? "$";
  switch (preset) {
    case "currency":
      return {
        type: "CURRENCY",
        pattern: `${s}#,##0${d(decimals ?? 2)};-${s}#,##0${d(decimals ?? 2)}`,
      };
    case "accounting":
      return {
        type: "CURRENCY",
        pattern: `_(${s}* #,##0${d(decimals ?? 2)}_);_(${s}* (#,##0${d(decimals ?? 2)});_(${s}* "-"??_);_(@_)`,
      };
    case "number":
      return { type: "NUMBER", pattern: `#,##0${d(decimals ?? 2)}` };
    case "integer":
      return { type: "NUMBER", pattern: "#,##0" };
    case "percent":
      return { type: "PERCENT", pattern: `0${d(decimals ?? 1)}%` };
    case "date":
      return { type: "DATE", pattern: "yyyy-mm-dd" };
    case "datetime":
      return { type: "DATE_TIME", pattern: "yyyy-mm-dd hh:mm" };
    case "text":
      return { type: "TEXT", pattern: "@" };
    case "financial":
      return {
        type: "NUMBER",
        pattern: `#,##0${d(decimals ?? 0)}_);(#,##0${d(decimals ?? 0)});"–"_)`,
      };
    case "thousands":
      return {
        type: "NUMBER",
        pattern: `#,##0${d(decimals ?? 0)},_);(#,##0${d(decimals ?? 0)},);"–"_)`,
      };
    case "millions":
      return {
        type: "NUMBER",
        pattern: `#,##0${d(decimals ?? 1)},,_);(#,##0${d(decimals ?? 1)},,);"–"_)`,
      };
    case "billions":
      return {
        type: "NUMBER",
        pattern: `#,##0${d(decimals ?? 1)},,,_);(#,##0${d(decimals ?? 1)},,,);"–"_)`,
      };
    case "multiple":
      return { type: "NUMBER", pattern: `0${d(decimals ?? 1)}"x"` };
    case "bps":
      return { type: "NUMBER", pattern: '#,##0" bps";-#,##0" bps"' };
    case "scientific":
      return { type: "SCIENTIFIC", pattern: `0${d(decimals ?? 2)}E+00` };
    case "general":
      return null;
    default:
      throw new BridgeCallError("bad_params", `Unknown number format preset '${preset}'.`);
  }
}

/** A cell value as Sheets `ExtendedValue`, the way a user would have typed it. */
function typed(v: unknown): Cell {
  if (v === null || v === undefined || v === "") return {};
  if (typeof v === "number") return { numberValue: v };
  if (typeof v === "boolean") return { boolValue: v };
  const s = String(v);
  if (s.startsWith("=")) return { formulaValue: s };
  return { stringValue: s };
}

/** CellData for updateCells: empty cells clear the value (the field mask still names it). */
function asCell(v: unknown): Cell {
  const t = typed(v);
  return Object.keys(t).length ? { userEnteredValue: t } : {};
}

const ERROR = /^#(N\/A|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|NULL!|ERROR!)$/;

export interface SheetsBridge extends BridgeLike {
  readonly spreadsheetId: string;
  /** Which tab tools act on (Sheets has no "selection" the API can see). */
  setActiveSheet(title: string | null): void;
}

export function createSheetsBridge(http: SheetsHttp, spreadsheetId: string): SheetsBridge {
  const base = `/v4/spreadsheets/${spreadsheetId}`;
  let meta: Meta | null = null;
  let active: string | null = null;
  const runs = new Map<string, Run>();
  let seq = 0;

  const fail = (kind: string, message: string): never => {
    throw new BridgeCallError(kind, message);
  };

  async function loadMeta(force = false): Promise<Meta> {
    if (meta && !force) return meta;
    const r = (await http("GET", `${base}?fields=properties.title,sheets.properties`)) as {
      properties?: { title?: string };
      sheets?: { properties: SheetProps }[];
    };
    meta = {
      title: r.properties?.title ?? "Google Sheet",
      sheets: (r.sheets ?? []).map((s) => s.properties).sort((a, b) => a.index - b.index),
    };
    return meta;
  }

  async function sheetByName(name?: string | null): Promise<SheetProps> {
    const m = await loadMeta();
    const want = name ?? active;
    const s = want
      ? m.sheets.find((x) => x.title.toLowerCase() === want.toLowerCase())
      : m.sheets.find((x) => !x.hidden);
    return s ?? fail("sheet_not_found", `There is no sheet named '${want}'.`);
  }

  /** "Sheet1!A1:F200", "'My Sheet'!C:C", "Sheet1!1:1", "B2" → 0-based grid, clamped to the sheet. */
  async function grid(spec: string): Promise<Grid> {
    let sheetName: string | null = null;
    let addr = spec.trim();
    const bang = addr.lastIndexOf("!");
    if (bang > 0) {
      sheetName = addr
        .slice(0, bang)
        .replace(/^'(.*)'$/, "$1")
        .replace(/''/g, "'");
      addr = addr.slice(bang + 1);
    }
    const s = await sheetByName(sheetName);
    const rows = s.gridProperties?.rowCount ?? 1000;
    const cols = s.gridProperties?.columnCount ?? 26;
    const [a, b = a] = addr.replace(/\$/g, "").toUpperCase().split(":") as [string, string?];
    const part = (p: string) => {
      const m = /^([A-Z]{0,3})(\d*)$/.exec(p);
      if (!m || (!m[1] && !m[2])) fail("bad_range", `'${spec}' is not a valid range.`);
      return { c: m?.[1] ? colToNum(m[1]) - 1 : null, r: m?.[2] ? Number(m[2]) - 1 : null };
    };
    const pa = part(a);
    const pb = part(b as string);
    return {
      sheetId: s.sheetId,
      sheet: s.title,
      r1: pa.r ?? 0,
      r2: (pb.r ?? rows - 1) + 1,
      c1: pa.c ?? 0,
      c2: (pb.c ?? cols - 1) + 1,
    };
  }

  const gr = (g: Grid) => ({
    sheetId: g.sheetId,
    startRowIndex: g.r1,
    endRowIndex: g.r2,
    startColumnIndex: g.c1,
    endColumnIndex: g.c2,
  });
  const a1 = (g: Grid) =>
    `${quote(g.sheet)}!${numToCol(g.c1 + 1)}${g.r1 + 1}:${numToCol(g.c2)}${g.r2}`;
  const addr = (g: Grid) =>
    g.r2 - g.r1 === 1 && g.c2 - g.c1 === 1
      ? `${numToCol(g.c1 + 1)}${g.r1 + 1}`
      : `${numToCol(g.c1 + 1)}${g.r1 + 1}:${numToCol(g.c2)}${g.r2}`;

  async function values(
    g: Grid,
    render: "UNFORMATTED_VALUE" | "FORMULA" | "FORMATTED_VALUE" = "UNFORMATTED_VALUE",
  ): Promise<unknown[][]> {
    const r = (await http(
      "GET",
      `${base}/values/${encodeURIComponent(a1(g))}?valueRenderOption=${render}&dateTimeRenderOption=SERIAL_NUMBER`,
    )) as { values?: unknown[][] };
    const h = g.r2 - g.r1;
    const w = g.c2 - g.c1;
    return Array.from({ length: h }, (_, i) =>
      Array.from({ length: w }, (_, j) => r.values?.[i]?.[j] ?? null),
    );
  }

  /** Data extent of a sheet: last row/column that has anything. */
  async function used(s: SheetProps): Promise<Grid | null> {
    const r = (await http(
      "GET",
      `${base}/values/${encodeURIComponent(quote(s.title))}?valueRenderOption=FORMULA`,
    )) as {
      range?: string;
      values?: unknown[][];
    };
    if (!r.values?.length) return null;
    const width = Math.max(...r.values.map((row) => row.length));
    // values start at A1 when the sheet range is requested whole.
    return { sheetId: s.sheetId, sheet: s.title, r1: 0, r2: r.values.length, c1: 0, c2: width };
  }

  async function batch(requests: unknown[]): Promise<{ replies?: Record<string, unknown>[] }> {
    return (await http("POST", `${base}:batchUpdate`, { requests })) as {
      replies?: Record<string, unknown>[];
    };
  }

  async function snapshotCells(g: Grid): Promise<Inverse> {
    if ((g.r2 - g.r1) * (g.c2 - g.c1) > MAX_CELLS)
      fail(
        "too_large",
        `${a1(g)} has more than ${MAX_CELLS.toLocaleString("en-US")} cells; select a smaller range.`,
      );
    const r = (await http(
      "GET",
      `${base}?ranges=${encodeURIComponent(a1(g))}&includeGridData=true&fields=sheets.data.rowData.values(userEnteredValue,userEnteredFormat)`,
    )) as { sheets?: { data?: { rowData?: { values?: Cell[] }[] }[] }[] };
    const rowData = r.sheets?.[0]?.data?.[0]?.rowData ?? [];
    const rows = Array.from({ length: g.r2 - g.r1 }, (_, i) =>
      Array.from({ length: g.c2 - g.c1 }, (_, j) => rowData[i]?.values?.[j] ?? {}),
    );
    return { kind: "cells", grid: g, rows };
  }

  function record(runId: string | undefined, op: string, inv: Inverse[]): string {
    let run = runId ? runs.get(runId) : undefined;
    if (!run) {
      run = {
        id: `${Date.now()}-${++seq}`,
        created: new Date().toISOString(),
        undone: false,
        inverses: [],
        ops: [],
      };
      runs.set(run.id, run);
    }
    if (run.undone) fail("conflict", "That run was already undone.");
    run.ops.push(op);
    run.inverses.push(...inv);
    return run.id;
  }

  async function applyInverse(inv: Inverse): Promise<void> {
    switch (inv.kind) {
      case "cells":
        await batch([
          {
            updateCells: {
              range: gr(inv.grid),
              rows: inv.rows.map((r) => ({ values: r })),
              fields: "userEnteredValue,userEnteredFormat",
            },
          },
        ]);
        return;
      case "deleteSheet":
        await batch([{ deleteSheet: { sheetId: inv.sheetId } }]);
        await loadMeta(true);
        return;
      case "rename":
        await batch([
          {
            updateSheetProperties: {
              properties: { sheetId: inv.sheetId, title: inv.title },
              fields: "title",
            },
          },
        ]);
        await loadMeta(true);
        return;
      case "frozen":
        await batch([
          {
            updateSheetProperties: {
              properties: {
                sheetId: inv.sheetId,
                gridProperties: { frozenRowCount: inv.rows, frozenColumnCount: inv.columns },
              },
              fields: "gridProperties.frozenRowCount,gridProperties.frozenColumnCount",
            },
          },
        ]);
        return;
      case "deleteDimension":
        await batch([
          {
            deleteDimension: {
              range: {
                sheetId: inv.sheetId,
                dimension: inv.dimension,
                startIndex: inv.start,
                endIndex: inv.end,
              },
            },
          },
        ]);
        await loadMeta(true);
        return;
      case "deleteConditional":
        await batch([{ deleteConditionalFormatRule: { sheetId: inv.sheetId, index: inv.index } }]);
        return;
      case "clearFilter":
        await batch([{ clearBasicFilter: { sheetId: inv.sheetId } }]);
        return;
      case "widths":
        await batch(
          inv.widths.map((w) => ({
            updateDimensionProperties: {
              range: {
                sheetId: inv.sheetId,
                dimension: "COLUMNS",
                startIndex: w.index,
                endIndex: w.index + 1,
              },
              properties: { pixelSize: w.px },
              fields: "pixelSize",
            },
          })),
        );
        return;
    }
  }

  const envelope = (result: unknown, journalId: string | null) => ({ ok: true, result, journalId });
  const note = (g: Grid, text: string) => ({ sheet: g.sheet, address: addr(g), note: text });

  /** Rewrite a range's cells from a transform of their current contents (formulas kept as "=…"). */
  async function transform(
    p: Record<string, unknown>,
    op: string,
    fn: (cells: unknown[][]) => { out: unknown[][]; changed: number; note: string },
  ) {
    const g = await clampToData(await grid(String(p.range)));
    const cells = await values(g, "FORMULA");
    const { out, changed, note: text } = fn(cells);
    if (p.dryRun)
      return envelope(
        {
          sheet: g.sheet,
          address: addr(g),
          before: cells.slice(0, 8),
          after: out.slice(0, 8),
          note: text,
          totalRows: cells.length,
        },
        null,
      );
    const inv = await snapshotCells(g);
    await batch([
      {
        updateCells: {
          range: gr(g),
          rows: out.map((r) => ({ values: r.map(asCell) })),
          fields: "userEnteredValue",
        },
      },
    ]);
    return envelope(
      { address: addr(g), changed },
      record(p.runId as string | undefined, op, [inv]),
    );
  }

  /** Whole columns/rows become just the part that has data. */
  async function clampToData(g: Grid): Promise<Grid> {
    const s = await sheetByName(g.sheet);
    const u = await used(s);
    if (!u) fail("empty_range", `${g.sheet} has no data.`);
    const out = { ...g, r2: Math.min(g.r2, (u as Grid).r2), c2: Math.min(g.c2, (u as Grid).c2) };
    if (out.r2 <= out.r1 || out.c2 <= out.c1) fail("empty_range", `${a1(g)} has no data.`);
    return out;
  }

  /** Format-only ops: snapshot, then one repeatCell with the given format fields. */
  async function format(
    p: Record<string, unknown>,
    op: string,
    cellFormat: Record<string, unknown>,
    fields: string,
    text: string,
  ) {
    const g = await grid(String(p.range));
    const bounded = await clampToData(g).catch(() => g);
    if (p.dryRun) return envelope(note(bounded, text), null);
    const inv = await snapshotCells(bounded);
    await batch([
      { repeatCell: { range: gr(bounded), cell: { userEnteredFormat: cellFormat }, fields } },
    ]);
    return envelope({ address: addr(bounded) }, record(p.runId as string | undefined, op, [inv]));
  }

  async function snapshotContext(p: Record<string, unknown>): Promise<Snapshot> {
    const m = await loadMeta(true);
    const s = await sheetByName(null);
    const sampleRows = Math.min(Math.max(Number(p.sampleRows ?? 20), 0), 100);
    const u = await used(s);
    const snap: Snapshot = {
      workbook: m.title,
      activeSheet: s.title,
      selection: null,
      sheets: m.sheets.map((x) => ({ name: x.title, usedRange: "A1" })),
      tables: [],
      names: [],
      app: "sheets",
      excel: { tier: "365" },
    };
    if (u) {
      const vals = await values({ ...u, r2: Math.min(u.r2, 1 + sampleRows + 1) });
      const header = vals[0] ?? [];
      const body = vals.slice(1);
      const type = (j: number) => {
        const col = body.map((r) => r[j]).filter((v) => v !== null && v !== "");
        if (!col.length) return "empty";
        if (col.every((v) => typeof v === "number")) return "number";
        if (col.every((v) => typeof v === "boolean")) return "boolean";
        return "text";
      };
      snap.preview = {
        sheet: s.title,
        usedRange: addr(u),
        rowCount: u.r2 - u.r1,
        columnCount: u.c2 - u.c1,
        headerRow: 1,
        columns: header.map((h, j) => ({ column: numToCol(j + 1), header: h, type: type(j) })),
        sampleRows: body.slice(0, sampleRows),
      };
      const me = snap.sheets?.find((x) => x.name === s.title);
      if (me) me.usedRange = addr(u);
    }
    return snap;
  }

  const handlers: Record<string, (p: Record<string, unknown>) => Promise<unknown>> = {
    "bridge.ping": async () => ({ pong: true, version: "sheets" }),
    "bridge.status": async () => {
      const m = await loadMeta(true);
      return { excel: "running", app: "sheets", workbook: m.title, features: { tier: "sheets" } };
    },
    "context.snapshot": async (p) => envelope(await snapshotContext(p), null),
    "read.range": async (p) => {
      const g = await grid(String(p.range));
      const v = await values(g);
      return envelope(
        {
          address: addr(g),
          values: v,
          ...(p.formulas ? { formulas: await values(g, "FORMULA") } : {}),
        },
        null,
      );
    },
    "audit.errors": async (p) => {
      const errors: { cell: string; error: string; formula?: string | null }[] = [];
      for (const r of (p.ranges as string[]) ?? []) {
        const g = await clampToData(await grid(r)).catch(() => null);
        if (!g) continue;
        const shown = await values(g, "FORMATTED_VALUE");
        shown.forEach((row, i) =>
          row.forEach((v, j) => {
            if (typeof v === "string" && ERROR.test(v))
              errors.push({
                cell: `${quote(g.sheet)}!${numToCol(g.c1 + j + 1)}${g.r1 + i + 1}`,
                error: v,
              });
          }),
        );
      }
      return envelope({ count: errors.length, errors: errors.slice(0, 200) }, null);
    },
    "journal.beginRun": async (p) => {
      const id = `${Date.now()}-${++seq}`;
      runs.set(id, {
        id,
        label: p.label as string | undefined,
        created: new Date().toISOString(),
        undone: false,
        inverses: [],
        ops: [],
      });
      return { runId: id, workbook: (await loadMeta()).title };
    },
    "journal.undo": async (p) => {
      const run = p.runId
        ? runs.get(String(p.runId))
        : [...runs.values()].reverse().find((r) => !r.undone && r.inverses.length);
      if (!run) return fail("not_found", "Nothing to undo.");
      if (run.undone) return fail("conflict", "That run was already undone.");
      const failures: { step: string; error: string }[] = [];
      for (const inv of [...run.inverses].reverse()) {
        try {
          await applyInverse(inv);
        } catch (e) {
          failures.push({ step: inv.kind, error: e instanceof Error ? e.message : String(e) });
        }
      }
      run.undone = true;
      return { runId: run.id, undoneSteps: run.inverses.length - failures.length, failures };
    },
    "journal.list": async (p) =>
      [...runs.values()]
        .reverse()
        .slice(0, Number(p.limit ?? 20))
        .map((r) => ({
          runId: r.id,
          label: r.label,
          created: r.created,
          ops: r.ops,
          undone: r.undone,
          steps: r.inverses.length,
        })),

    // ---------- writing ----------
    "write.values": async (p) => {
      const top = await grid(String(p.range));
      const vals = (p.values as unknown[][]) ?? fail("bad_params", "'values' is required");
      const width = Math.max(...vals.map((r) => r.length));
      const g = { ...top, r2: top.r1 + vals.length, c2: top.c1 + width };
      if (p.dryRun)
        return envelope(
          { sheet: g.sheet, address: addr(g), before: await values(g), after: vals.slice(0, 8) },
          null,
        );
      const inv = await snapshotCells(g);
      await http(
        "PUT",
        `${base}/values/${encodeURIComponent(a1(g))}?valueInputOption=USER_ENTERED`,
        {
          values: vals.map((r) => Array.from({ length: width }, (_, j) => r[j] ?? "")),
        },
      );
      return envelope(
        { address: `${quote(g.sheet)}!${addr(g)}` },
        record(p.runId as string, "write.values", [inv]),
      );
    },
    "write.formula": async (p) => {
      const g = await grid(String(p.range));
      let f = String(p.formula ?? "");
      if (!f.startsWith("=")) f = `=${f}`;
      if (p.dryRun)
        return envelope(note(g, `Formula ${f} in ${addr(g)} (references adjust per row)`), null);
      const inv = await snapshotCells(g);
      await batch([
        {
          repeatCell: {
            range: gr(g),
            cell: { userEnteredValue: { formulaValue: f } },
            fields: "userEnteredValue",
          },
        },
      ]);
      return envelope({ address: addr(g) }, record(p.runId as string, "write.formula", [inv]));
    },
    "write.fillDown": async (p) => {
      const g = await grid(String(p.range));
      if (p.dryRun) return envelope(note(g, `Copy row ${g.r1 + 1} down through ${addr(g)}`), null);
      const inv = await snapshotCells(g);
      await batch([
        {
          copyPaste: {
            source: gr({ ...g, r2: g.r1 + 1 }),
            destination: gr({ ...g, r1: g.r1 + 1 }),
            pasteType: "PASTE_NORMAL",
          },
        },
      ]);
      return envelope({ address: addr(g) }, record(p.runId as string, "write.fillDown", [inv]));
    },
    "formula.toValues": (p) =>
      (async () => {
        const g = await clampToData(await grid(String(p.range)));
        const v = await values(g);
        return transform(p, "formula.toValues", () => ({
          out: v,
          changed: v.flat().length,
          note: `Replace formulas with values in ${addr(g)}`,
        }));
      })(),

    // ---------- formatting ----------
    "format.font": (p) => {
      const tf: Record<string, unknown> = {};
      const fields: string[] = [];
      for (const k of ["bold", "italic", "underline"] as const)
        if (typeof p[k] === "boolean") {
          tf[k] = p[k];
          fields.push(`userEnteredFormat.textFormat.${k}`);
        }
      if (typeof p.color === "string") {
        tf.foregroundColor = hex(p.color);
        fields.push("userEnteredFormat.textFormat.foregroundColor");
      }
      if (typeof p.size === "number") {
        tf.fontSize = p.size;
        fields.push("userEnteredFormat.textFormat.fontSize");
      }
      if (!fields.length)
        fail("bad_params", "Give at least one of bold, italic, underline, color, size.");
      return format(
        p,
        "format.font",
        { textFormat: tf },
        fields.join(","),
        `Font ${Object.keys(tf).join(", ")}`,
      );
    },
    "format.fill": (p) =>
      p.color === "none"
        ? format(p, "format.fill", {}, "userEnteredFormat.backgroundColor", "Remove fill")
        : format(
            p,
            "format.fill",
            { backgroundColor: hex(String(p.color)) },
            "userEnteredFormat.backgroundColor",
            `Fill ${p.color}`,
          ),
    "format.numberFormat": (p) => {
      const nf = p.format
        ? { type: "NUMBER", pattern: String(p.format) }
        : sheetsNumberFormat(
            String(p.preset),
            p.decimals as number | undefined,
            p.symbol as string | undefined,
          );
      return format(
        p,
        "format.numberFormat",
        nf ? { numberFormat: nf } : {},
        "userEnteredFormat.numberFormat",
        `Number format ${nf?.pattern ?? "automatic"}`,
      );
    },
    "format.alignment": (p) => {
      const f: Record<string, unknown> = {};
      const fields: string[] = [];
      if (p.horizontal) {
        f.horizontalAlignment =
          p.horizontal === "general" ? undefined : String(p.horizontal).toUpperCase();
        fields.push("userEnteredFormat.horizontalAlignment");
      }
      if (typeof p.wrap === "boolean") {
        f.wrapStrategy = p.wrap ? "WRAP" : "OVERFLOW_CELL";
        fields.push("userEnteredFormat.wrapStrategy");
      }
      return format(
        p,
        "format.alignment",
        f,
        fields.join(",") || "userEnteredFormat.horizontalAlignment",
        "Alignment",
      );
    },
    "format.autofit": async (p) => {
      const s = await sheetByName((p.sheet as string) ?? null);
      const g = p.range ? await grid(String(p.range)) : await used(s);
      if (!g) return fail("empty_range", `${s.title} has no data.`);
      if (p.dryRun) return envelope(note(g, "Autofit column widths"), null);
      const r = (await http(
        "GET",
        `${base}?ranges=${encodeURIComponent(a1(g))}&includeGridData=true&fields=sheets.data.columnMetadata.pixelSize`,
      )) as { sheets?: { data?: { columnMetadata?: { pixelSize?: number }[] }[] }[] };
      const widths = (r.sheets?.[0]?.data?.[0]?.columnMetadata ?? []).map((c, i) => ({
        index: g.c1 + i,
        px: c.pixelSize ?? 100,
      }));
      await batch([
        {
          autoResizeDimensions: {
            dimensions: {
              sheetId: g.sheetId,
              dimension: "COLUMNS",
              startIndex: g.c1,
              endIndex: g.c2,
            },
          },
        },
      ]);
      return envelope(
        { address: addr(g) },
        record(p.runId as string, "format.autofit", [
          { kind: "widths", sheetId: g.sheetId, widths },
        ]),
      );
    },
    "format.conditional": async (p) => {
      const g = await clampToData(await grid(String(p.range)));
      const fmt = {
        backgroundColor: hex(String(p.fill ?? "#FFC7CE")),
        ...(p.fontColor || p.bold
          ? {
              textFormat: {
                ...(p.fontColor ? { foregroundColor: hex(String(p.fontColor)) } : {}),
                ...(p.bold ? { bold: true } : {}),
              },
            }
          : {}),
      };
      const op: Record<string, string> = {
        gt: "NUMBER_GREATER",
        ge: "NUMBER_GREATER_THAN_EQ",
        lt: "NUMBER_LESS",
        le: "NUMBER_LESS_THAN_EQ",
        eq: "NUMBER_EQ",
        ne: "NUMBER_NOT_EQ",
        between: "NUMBER_BETWEEN",
        notBetween: "NUMBER_NOT_BETWEEN",
      };
      let rule: Record<string, unknown>;
      switch (p.rule) {
        case "expression":
          rule = {
            booleanRule: {
              condition: {
                type: "CUSTOM_FORMULA",
                values: [{ userEnteredValue: String(p.formula) }],
              },
              format: fmt,
            },
          };
          break;
        case "cellValue":
          rule = {
            booleanRule: {
              condition: {
                type: op[String(p.operator)] ?? "NUMBER_GREATER",
                values: [p.value, p.value2]
                  .filter((v) => v !== undefined)
                  .map((v) => ({ userEnteredValue: String(v) })),
              },
              format: fmt,
            },
          };
          break;
        case "textContains":
          rule = {
            booleanRule: {
              condition: { type: "TEXT_CONTAINS", values: [{ userEnteredValue: String(p.text) }] },
              format: fmt,
            },
          };
          break;
        case "blanks":
          rule = { booleanRule: { condition: { type: "BLANK" }, format: fmt } };
          break;
        case "duplicates":
        case "unique": {
          const first = `${numToCol(g.c1 + 1)}$${g.r1 + 1}:${numToCol(g.c1 + 1)}$${g.r2}`;
          const cell = `${numToCol(g.c1 + 1)}${g.r1 + 1}`;
          rule = {
            booleanRule: {
              condition: {
                type: "CUSTOM_FORMULA",
                values: [
                  {
                    userEnteredValue: `=COUNTIF($${first.replace(":", ":$")},${cell})${p.rule === "duplicates" ? ">1" : "=1"}`,
                  },
                ],
              },
              format: fmt,
            },
          };
          break;
        }
        case "colorScale":
          rule = {
            gradientRule: {
              minpoint: { type: "MIN", color: hex("#F8696B") },
              midpoint: { type: "PERCENTILE", value: "50", color: hex("#FFFFFF") },
              maxpoint: { type: "MAX", color: hex("#63BE7B") },
            },
          };
          break;
        default:
          return fail(
            "unsupported",
            `Conditional rule '${p.rule}' isn't available for Google Sheets yet.`,
          );
      }
      if (p.dryRun) return envelope(note(g, `Highlight when ${p.rule}`), null);
      await batch([{ addConditionalFormatRule: { index: 0, rule: { ranges: [gr(g)], ...rule } } }]);
      return envelope(
        { address: addr(g) },
        record(p.runId as string, "format.conditional", [
          { kind: "deleteConditional", sheetId: g.sheetId, index: 0 },
        ]),
      );
    },

    // ---------- structure ----------
    "structure.addSheet": async (p) => {
      const name = (p.name as string) ?? `Sheet${(await loadMeta()).sheets.length + 1}`;
      if (p.dryRun) return envelope({ sheet: name, address: "", note: `Add sheet ${name}` }, null);
      const r = await batch([{ addSheet: { properties: { title: name } } }]);
      const props = (r.replies?.[0]?.addSheet as { properties?: SheetProps } | undefined)
        ?.properties;
      await loadMeta(true);
      return envelope(
        { sheet: props?.title ?? name },
        record(
          p.runId as string,
          "structure.addSheet",
          props ? [{ kind: "deleteSheet", sheetId: props.sheetId }] : [],
        ),
      );
    },
    "structure.renameSheet": async (p) => {
      const s = await sheetByName(String(p.sheet));
      if (p.dryRun)
        return envelope({ sheet: s.title, address: "", note: `Rename to ${p.newName}` }, null);
      await batch([
        {
          updateSheetProperties: {
            properties: { sheetId: s.sheetId, title: String(p.newName) },
            fields: "title",
          },
        },
      ]);
      await loadMeta(true);
      return envelope(
        { sheet: p.newName },
        record(p.runId as string, "structure.renameSheet", [
          { kind: "rename", sheetId: s.sheetId, title: s.title },
        ]),
      );
    },
    "structure.insertColumns": async (p) => {
      const s = await sheetByName(p.sheet as string | undefined);
      const at = colToNum(String(p.before)) - 1;
      const count = Math.min(Math.max(Number(p.count ?? 1), 1), 100);
      if (p.dryRun)
        return envelope(
          {
            sheet: s.title,
            address: `${p.before}`,
            note: `Insert ${count} column(s) before ${p.before}`,
          },
          null,
        );
      await batch([
        {
          insertDimension: {
            range: {
              sheetId: s.sheetId,
              dimension: "COLUMNS",
              startIndex: at,
              endIndex: at + count,
            },
            inheritFromBefore: at > 0,
          },
        },
      ]);
      await loadMeta(true);
      const headers = p.headers as string[] | undefined;
      if (headers?.length) {
        const row = Number(p.headerRow ?? 1);
        await http(
          "PUT",
          `${base}/values/${encodeURIComponent(`${quote(s.title)}!${numToCol(at + 1)}${row}`)}?valueInputOption=USER_ENTERED`,
          { values: [headers.slice(0, count)] },
        );
      }
      return envelope(
        { columns: `${numToCol(at + 1)}:${numToCol(at + count)}` },
        record(p.runId as string, "structure.insertColumns", [
          {
            kind: "deleteDimension",
            sheetId: s.sheetId,
            dimension: "COLUMNS",
            start: at,
            end: at + count,
          },
        ]),
      );
    },
    "structure.insertRows": async (p) => {
      const s = await sheetByName(p.sheet as string | undefined);
      const at = Number(p.before) - 1;
      const count = Math.min(Math.max(Number(p.count ?? 1), 1), 1000);
      if (p.dryRun)
        return envelope(
          {
            sheet: s.title,
            address: `${p.before}`,
            note: `Insert ${count} row(s) before ${p.before}`,
          },
          null,
        );
      await batch([
        {
          insertDimension: {
            range: { sheetId: s.sheetId, dimension: "ROWS", startIndex: at, endIndex: at + count },
            inheritFromBefore: at > 0,
          },
        },
      ]);
      await loadMeta(true);
      return envelope(
        { rows: `${at + 1}:${at + count}` },
        record(p.runId as string, "structure.insertRows", [
          {
            kind: "deleteDimension",
            sheetId: s.sheetId,
            dimension: "ROWS",
            start: at,
            end: at + count,
          },
        ]),
      );
    },
    "view.freezePanes": async (p) => {
      const s = await sheetByName(p.sheet as string | undefined);
      const before = {
        rows: s.gridProperties?.frozenRowCount ?? 0,
        columns: s.gridProperties?.frozenColumnCount ?? 0,
      };
      let rows = 0;
      let columns = 0;
      if (p.mode === "topRow") rows = Number(p.rows ?? 1);
      else if (p.mode === "firstColumn") columns = Number(p.columns ?? 1);
      else if (p.mode === "atCell" && p.cell) {
        const m = /([A-Z]+)(\d+)/i.exec(String(p.cell));
        if (m?.[1] && m[2]) {
          columns = colToNum(m[1]) - 1;
          rows = Number(m[2]) - 1;
        }
      } else if (p.mode === "atCell") {
        rows = Number(p.rows ?? 0);
        columns = Number(p.columns ?? 0);
      }
      if (p.dryRun)
        return envelope(
          { sheet: s.title, address: "", note: `Freeze ${rows} row(s), ${columns} column(s)` },
          null,
        );
      await batch([
        {
          updateSheetProperties: {
            properties: {
              sheetId: s.sheetId,
              gridProperties: { frozenRowCount: rows, frozenColumnCount: columns },
            },
            fields: "gridProperties.frozenRowCount,gridProperties.frozenColumnCount",
          },
        },
      ]);
      await loadMeta(true);
      return envelope(
        { sheet: s.title },
        record(p.runId as string, "view.freezePanes", [
          { kind: "frozen", sheetId: s.sheetId, ...before },
        ]),
      );
    },
    "data.autoFilter": async (p) => {
      const g = await clampToData(await grid(String(p.range)));
      if (p.dryRun)
        return envelope(note(g, p.on === false ? "Remove filter" : "Add filter buttons"), null);
      await batch([
        p.on === false
          ? { clearBasicFilter: { sheetId: g.sheetId } }
          : { setBasicFilter: { filter: { range: gr(g) } } },
      ]);
      return envelope(
        { address: addr(g) },
        record(
          p.runId as string,
          "data.autoFilter",
          p.on === false ? [] : [{ kind: "clearFilter", sheetId: g.sheetId }],
        ),
      );
    },
    "data.sort": async (p) => {
      const g = await clampToData(await grid(String(p.range)));
      const hasHeaders = p.hasHeaders !== false;
      const header = hasHeaders ? ((await values({ ...g, r2: g.r1 + 1 }))[0] ?? []) : [];
      const keys = (p.keys as { column: string; order?: string }[]) ?? [];
      const specs = keys.map((k) => {
        const byName = header.findIndex(
          (h) => String(h ?? "").toLowerCase() === k.column.toLowerCase(),
        );
        const idx = byName >= 0 ? g.c1 + byName : colToNum(k.column) - 1;
        return { dimensionIndex: idx, sortOrder: k.order === "desc" ? "DESCENDING" : "ASCENDING" };
      });
      const body = hasHeaders ? { ...g, r1: g.r1 + 1 } : g;
      if (p.dryRun) return envelope(note(body, `Sort ${addr(body)}`), null);
      const inv = await snapshotCells(body);
      await batch([{ sortRange: { range: gr(body), sortSpecs: specs } }]);
      return envelope({ address: addr(body) }, record(p.runId as string, "data.sort", [inv]));
    },

    // ---------- cleaning (computed here, written back in one update) ----------
    "clean.trim": (p) =>
      transform(p, "clean.trim", (cells) => {
        let n = 0;
        const out = cells.map((r) =>
          r.map((v) => {
            if (typeof v !== "string" || v.startsWith("=")) return v;
            const t = v
              .replace(/[ ​]/g, " ")
              .replace(/[\x00-\x1f]/g, "")
              .replace(/\s+/g, " ")
              .trim();
            if (t !== v) n++;
            return t;
          }),
        );
        return { out, changed: n, note: `${n} cell(s) trimmed` };
      }),
    "clean.case": (p) =>
      transform(p, "clean.case", (cells) => {
        let n = 0;
        const mode = String(p.mode);
        const f = (s: string) =>
          mode === "upper"
            ? s.toUpperCase()
            : mode === "lower"
              ? s.toLowerCase()
              : mode === "proper"
                ? s.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase())
                : s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
        const out = cells.map((r) =>
          r.map((v) => (typeof v === "string" && !v.startsWith("=") ? (n++, f(v)) : v)),
        );
        return { out, changed: n, note: `Change case (${mode})` };
      }),
    "clean.textToNumber": (p) =>
      transform(p, "clean.textToNumber", (cells) => {
        let n = 0;
        const out = cells.map((r) =>
          r.map((v) => {
            if (typeof v !== "string" || v.startsWith("=")) return v;
            const s = v.trim();
            if (/^0\d/.test(s) || s.replace(/\D/g, "").length > 15) return v; // IDs stay text
            const neg = /^\(.*\)$/.test(s) || s.startsWith("-");
            const pctSign = s.endsWith("%");
            const num = Number(s.replace(/[()$€£,%\s-]/g, ""));
            if (!s || Number.isNaN(num)) return v;
            n++;
            return (neg ? -1 : 1) * (pctSign ? num / 100 : num);
          }),
        );
        return { out, changed: n, note: `${n} number(s) stored as text converted` };
      }),
    "clean.findReplace": (p) =>
      transform(p, "clean.findReplace", (cells) => {
        let n = 0;
        const flags = p.matchCase ? "g" : "gi";
        const re = p.regex
          ? new RegExp(String(p.find), flags)
          : new RegExp(String(p.find).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
        const out = cells.map((r) =>
          r.map((v) => {
            if (typeof v !== "string" || v.startsWith("=")) return v;
            const t = p.wholeCell
              ? new RegExp(`^(?:${re.source})$`, flags).test(v)
                ? String(p.replace ?? "")
                : v
              : v.replace(re, String(p.replace ?? ""));
            if (t !== v) n++;
            return t;
          }),
        );
        return { out, changed: n, note: `${n} cell(s) changed` };
      }),
    "clean.dedupe": (p) =>
      transform(p, "clean.dedupe", (cells) => {
        const hasHeaders = p.hasHeaders !== false;
        const head = hasHeaders ? (cells[0] ?? []) : [];
        const keys = ((p.keys as string[]) ?? []).map((k) => {
          const i = head.findIndex((h) => String(h ?? "").toLowerCase() === k.toLowerCase());
          return i >= 0 ? i : colToNum(k) - 1;
        });
        const body = hasHeaders ? cells.slice(1) : cells;
        const seen = new Set<string>();
        const kept = body.filter((r) => {
          const key = JSON.stringify(
            (keys.length ? keys.map((i) => r[i]) : r).map((v) =>
              typeof v === "string" ? v.trim().toLowerCase() : v,
            ),
          );
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        const removed = body.length - kept.length;
        const blank = Array.from({ length: removed }, () => (cells[0] ?? []).map(() => null));
        return {
          out: [...(hasHeaders ? [head] : []), ...kept, ...blank],
          changed: removed,
          note: `${removed} duplicate row(s) removed`,
        };
      }),
    "clean.removeBlankRows": (p) =>
      transform(p, "clean.removeBlankRows", (cells) => {
        const kept = cells.filter((r) => r.some((v) => v !== null && v !== ""));
        const removed = cells.length - kept.length;
        return {
          out: [
            ...kept,
            ...Array.from({ length: removed }, () => (cells[0] ?? []).map(() => null)),
          ],
          changed: removed,
          note: `${removed} blank row(s) removed`,
        };
      }),
    "clean.fixLeadingZeros": (p) =>
      transform(p, "clean.fixLeadingZeros", (cells) => {
        const width = Number(
          p.width ?? Math.max(...cells.flat().map((v) => String(v ?? "").length)),
        );
        let n = 0;
        // stringValue keeps the padded ID as text.
        const out = cells.map((r) =>
          r.map((v) =>
            typeof v === "number" && Number.isInteger(v)
              ? (n++, String(v).padStart(width, "0"))
              : v,
          ),
        );
        return { out, changed: n, note: `Pad to ${width} digits` };
      }),
    "write.scale": (p) =>
      transform(p, "write.scale", (cells) => {
        let n = 0;
        const value = p.operation === "negate" ? -1 : Number(p.value);
        const opn = p.operation === "negate" ? "multiply" : String(p.operation);
        const f = (x: number) =>
          opn === "multiply"
            ? x * value
            : opn === "divide"
              ? x / value
              : opn === "add"
                ? x + value
                : x - value;
        const sym = { multiply: "*", divide: "/", add: "+", subtract: "-" }[opn] ?? "*";
        const out = cells.map((r) =>
          r.map((v) => {
            if (typeof v === "number") return (n++, f(v));
            if (p.formulas && typeof v === "string" && v.startsWith("="))
              return (n++, `=(${v.slice(1)})${sym}${value}`);
            return v;
          }),
        );
        return { out, changed: n, note: `${opn} ${n} number(s) by ${value}` };
      }),
    "formula.wrap": (p) =>
      transform(p, "formula.wrap", (cells) => {
        let n = 0;
        const fn = String(p.fn ?? "iferror").toUpperCase();
        const fb =
          p.fallback === undefined
            ? '""'
            : typeof p.fallback === "string"
              ? `"${String(p.fallback).replace(/"/g, '""')}"`
              : String(p.fallback);
        const wrap = (body: string) =>
          fn === "IFERROR" || fn === "IFNA"
            ? `=${fn}(${body},${fb})`
            : `=${fn}(${body},${Number(p.digits ?? 2)})`;
        const out = cells.map((r) =>
          r.map((v) =>
            typeof v === "string" &&
            v.startsWith("=") &&
            !v.slice(1).toUpperCase().startsWith(`${fn}(`)
              ? (n++, wrap(v.slice(1)))
              : v,
          ),
        );
        return { out, changed: n, note: `Wrap ${n} formula(s) in ${fn}` };
      }),
    "format.colorCode": async (p) => {
      const g = await clampToData(await grid(String(p.range)));
      const cells = await values(g, "FORMULA");
      const color = (c: string) => ({
        userEnteredFormat: { textFormat: { foregroundColor: hex(c) } },
      });
      const rows = cells.map((r) => ({
        values: r.map((v) =>
          typeof v === "number"
            ? color(String(p.inputs ?? "#0000FF"))
            : typeof v === "string" && v.startsWith("=")
              ? color(
                  v.includes("!") ? String(p.links ?? "#008000") : String(p.formulas ?? "#000000"),
                )
              : {},
        ),
      }));
      if (p.dryRun)
        return envelope(note(g, "Colour inputs blue, formulas black, links green"), null);
      const inv = await snapshotCells(g);
      await batch([
        {
          updateCells: {
            range: gr(g),
            rows,
            fields: "userEnteredFormat.textFormat.foregroundColor",
          },
        },
      ]);
      return envelope({ address: addr(g) }, record(p.runId as string, "format.colorCode", [inv]));
    },
    "structure.unpivot": async (p) => {
      const g = await clampToData(await grid(String(p.range)));
      const v = await values(g);
      const ids = Math.max(1, Number(p.idColumns ?? 1));
      const head = v[0] ?? [];
      const out: unknown[][] = [
        [...head.slice(0, ids), p.attributeHeader ?? "Attribute", p.valueHeader ?? "Value"],
      ];
      for (const row of v.slice(1))
        for (let j = ids; j < row.length; j++) {
          if (!p.keepBlanks && (row[j] === null || row[j] === "")) continue;
          out.push([...row.slice(0, ids), head[j], row[j]]);
        }
      const name = String(p.sheetName ?? `${g.sheet} long`).slice(0, 90);
      if (p.dryRun)
        return envelope(
          {
            ...note(g, `Unpivot into ${out.length - 1} rows on a new sheet`),
            after: out.slice(0, 8),
          },
          null,
        );
      const r = await batch([
        {
          addSheet: {
            properties: {
              title: name,
              gridProperties: { rowCount: Math.max(out.length + 10, 100), columnCount: ids + 2 },
            },
          },
        },
      ]);
      const props = (r.replies?.[0]?.addSheet as { properties?: SheetProps } | undefined)
        ?.properties;
      await loadMeta(true);
      await http(
        "PUT",
        `${base}/values/${encodeURIComponent(`${quote(name)}!A1`)}?valueInputOption=RAW`,
        { values: out },
      );
      return envelope(
        { sheet: name, rows: out.length - 1 },
        record(
          p.runId as string,
          "structure.unpivot",
          props ? [{ kind: "deleteSheet", sheetId: props.sheetId }] : [],
        ),
      );
    },
  };

  return {
    spreadsheetId,
    setActiveSheet(title) {
      active = title;
    },
    async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      const h = handlers[method];
      if (!h)
        throw new BridgeCallError(
          "unsupported",
          `“${method}” isn't available for Google Sheets yet. It works in Excel; in Sheets, try asking in your own words.`,
        );
      return (await h(params)) as T;
    },
  };
}

/** Ops the Sheets bridge supports (the planner is limited to these when a Google Sheet is open). */
export const SHEETS_OPS = [
  "write.values",
  "write.formula",
  "write.fillDown",
  "formula.toValues",
  "format.font",
  "format.fill",
  "format.numberFormat",
  "format.alignment",
  "format.autofit",
  "format.conditional",
  "structure.addSheet",
  "structure.renameSheet",
  "structure.insertColumns",
  "structure.insertRows",
  "view.freezePanes",
  "data.autoFilter",
  "data.sort",
  "clean.trim",
  "clean.case",
  "clean.textToNumber",
  "clean.findReplace",
  "clean.dedupe",
  "clean.removeBlankRows",
  "clean.fixLeadingZeros",
  "write.scale",
  "formula.wrap",
  "format.colorCode",
  "structure.unpivot",
] as const;
