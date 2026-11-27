import { describe, expect, it } from "vitest";
import { BridgeCallError } from "./agent";
import {
  createSheetsBridge,
  type SheetsHttp,
  sheetsNumberFormat,
  spreadsheetIdFrom,
} from "./sheets";

type CellData = {
  userEnteredValue?: Record<string, unknown>;
  userEnteredFormat?: Record<string, unknown>;
};

/** A tiny in-memory Google Sheet that understands the requests the bridge sends. */
function fakeSheets() {
  const sheets: {
    sheetId: number;
    title: string;
    index: number;
    cells: Map<string, CellData>;
    frozen: number;
  }[] = [{ sheetId: 0, title: "Data", index: 0, cells: new Map(), frozen: 0 }];
  let nextId = 1;
  const key = (r: number, c: number) => `${r},${c}`;
  const byTitle = (t: string) =>
    sheets.find((s) => s.title === t.replace(/^'(.*)'$/, "$1").replace(/''/g, "'"));
  const byId = (id: number) => sheets.find((s) => s.sheetId === id);
  const col = (l: string) => [...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const parse = (a1: string) => {
    const bang = a1.lastIndexOf("!");
    const s = byTitle(bang > 0 ? a1.slice(0, bang) : "Data");
    if (!s) throw new Error(`no sheet ${a1}`);
    const rest = bang > 0 ? a1.slice(bang + 1) : "";
    if (!rest) return { s, r1: 0, r2: 1000, c1: 0, c2: 26 };
    const [a, b = a] = rest.split(":") as [string, string];
    const p = (x: string) => {
      const m = /^([A-Z]*)(\d*)$/.exec(x) as RegExpExecArray;
      return { c: m[1] ? col(m[1]) : null, r: m[2] ? Number(m[2]) - 1 : null };
    };
    const pa = p(a);
    const pb = p(b);
    return { s, r1: pa.r ?? 0, r2: (pb.r ?? 999) + 1, c1: pa.c ?? 0, c2: (pb.c ?? 25) + 1 };
  };
  const shown = (c: CellData | undefined, render: string): unknown => {
    const v = c?.userEnteredValue;
    if (!v) return undefined;
    if ("formulaValue" in v) return render === "FORMULA" ? v.formulaValue : 0;
    return v.numberValue ?? v.stringValue ?? v.boolValue;
  };
  const typed = (v: unknown): Record<string, unknown> | undefined =>
    v === "" || v === null || v === undefined
      ? undefined
      : typeof v === "number"
        ? { numberValue: v }
        : String(v).startsWith("=")
          ? { formulaValue: v }
          : Number.isFinite(Number(v)) && String(v).trim() !== ""
            ? { numberValue: Number(v) } // USER_ENTERED parses numbers
            : { stringValue: v };
  const calls: string[] = [];

  const http: SheetsHttp = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    const url = new URL(`https://x${path}`);
    const seg = decodeURIComponent(url.pathname).split("/");
    if (method === "GET" && url.searchParams.get("fields") === "properties.title,sheets.properties")
      return {
        properties: { title: "Budget" },
        sheets: sheets.map((s) => ({
          properties: {
            sheetId: s.sheetId,
            title: s.title,
            index: s.index,
            gridProperties: { rowCount: 1000, columnCount: 26, frozenRowCount: s.frozen },
          },
        })),
      };
    if (method === "GET" && url.searchParams.get("includeGridData")) {
      const g = parse(url.searchParams.get("ranges") as string);
      return {
        sheets: [
          {
            data: [
              {
                rowData: Array.from({ length: g.r2 - g.r1 }, (_, i) => ({
                  values: Array.from({ length: g.c2 - g.c1 }, (_, j) =>
                    structuredClone(g.s.cells.get(key(g.r1 + i, g.c1 + j)) ?? {}),
                  ),
                })),
              },
            ],
          },
        ],
      };
    }
    if (method === "GET" && seg[4] === "values") {
      const render = url.searchParams.get("valueRenderOption") ?? "UNFORMATTED_VALUE";
      const g = parse(seg.slice(5).join("/"));
      const rows: unknown[][] = [];
      for (let r = g.r1; r < g.r2; r++) {
        const row: unknown[] = [];
        for (let c = g.c1; c < g.c2; c++) row.push(shown(g.s.cells.get(key(r, c)), render) ?? "");
        while (row.length && row[row.length - 1] === "") row.pop();
        rows.push(row);
      }
      while (rows.length && !rows[rows.length - 1]?.length) rows.pop();
      return { values: rows };
    }
    if (method === "PUT") {
      const g = parse(seg.slice(5).join("/"));
      (body as { values: unknown[][] }).values.forEach((row, i) =>
        row.forEach((v, j) => {
          const t = typed(v);
          const k = key(g.r1 + i, g.c1 + j);
          if (t) g.s.cells.set(k, { ...g.s.cells.get(k), userEnteredValue: t });
          else g.s.cells.delete(k);
        }),
      );
      return {};
    }
    if (method === "POST" && path.endsWith(":batchUpdate")) {
      const replies: unknown[] = [];
      for (const req of (body as { requests: Record<string, any>[] }).requests) {
        if (req.updateCells) {
          const { range, rows, fields } = req.updateCells;
          const s = byId(range.sheetId)!;
          rows.forEach((row: { values: CellData[] }, i: number) =>
            row.values.forEach((cell, j) => {
              const k = key(range.startRowIndex + i, range.startColumnIndex + j);
              const cur = { ...s.cells.get(k) };
              if (String(fields).includes("userEnteredValue"))
                cur.userEnteredValue = cell.userEnteredValue;
              if (
                String(fields).startsWith("userEnteredFormat") ||
                String(fields).includes(",userEnteredFormat")
              )
                cur.userEnteredFormat = cell.userEnteredFormat;
              s.cells.set(k, cur);
            }),
          );
        } else if (req.repeatCell) {
          const { range, cell } = req.repeatCell;
          const s = byId(range.sheetId)!;
          for (let r = range.startRowIndex; r < range.endRowIndex; r++)
            for (let c = range.startColumnIndex; c < range.endColumnIndex; c++) {
              const k = key(r, c);
              s.cells.set(k, { ...s.cells.get(k), ...cell });
            }
        } else if (req.addSheet) {
          const s = {
            sheetId: nextId++,
            title: req.addSheet.properties.title,
            index: sheets.length,
            cells: new Map(),
            frozen: 0,
          };
          sheets.push(s);
          replies.push({
            addSheet: { properties: { sheetId: s.sheetId, title: s.title, index: s.index } },
          });
          continue;
        } else if (req.deleteSheet) {
          sheets.splice(
            sheets.findIndex((s) => s.sheetId === req.deleteSheet.sheetId),
            1,
          );
        } else if (req.updateSheetProperties) {
          const s = byId(req.updateSheetProperties.properties.sheetId)!;
          const props = req.updateSheetProperties.properties;
          if (props.title) s.title = props.title;
          if (props.gridProperties) s.frozen = props.gridProperties.frozenRowCount;
        }
        replies.push({});
      }
      return { replies };
    }
    throw new Error(`fake can't ${method} ${path}`);
  };
  return { http, sheets, calls };
}

async function seeded() {
  const f = fakeSheets();
  const b = createSheetsBridge(f.http, "abc123");
  await b.call("write.values", {
    range: "Data!A1",
    values: [
      ["Name", "Email", "Amount"],
      ["  Ada ", "ada@x.com", 120],
      ["Alan", "ADA@x.com", 80],
      ["Grace", "grace@x.com", 300],
    ],
  });
  return { ...f, b };
}

const read = async (b: ReturnType<typeof createSheetsBridge>, range: string) =>
  (await b.call<{ result: { values: unknown[][] } }>("read.range", { range })).result.values;

describe("Google Sheets bridge", () => {
  it("parses spreadsheet links", () => {
    expect(
      spreadsheetIdFrom(
        "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_0123/edit#gid=0",
      ),
    ).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz_0123");
    expect(spreadsheetIdFrom("not a link")).toBeNull();
  });

  it("builds a snapshot the planner understands", async () => {
    const { b } = await seeded();
    const snap = (
      await b.call<{ result: Record<string, any> }>("context.snapshot", { sampleRows: 5 })
    ).result;
    expect(snap.workbook).toBe("Budget");
    expect(snap.app).toBe("sheets");
    expect(snap.preview.usedRange).toBe("A1:C4");
    expect(snap.preview.columns.map((c: { header: unknown }) => c.header)).toEqual([
      "Name",
      "Email",
      "Amount",
    ]);
    expect(snap.preview.columns[2].type).toBe("number");
  });

  it("trims and undoes exactly", async () => {
    const { b } = await seeded();
    const before = await read(b, "Data!A1:C4");
    const r = await b.call<{ journalId: string; result: { changed: number } }>("clean.trim", {
      range: "Data!A1:C4",
    });
    expect(r.result.changed).toBe(1);
    expect((await read(b, "Data!A2"))[0]?.[0]).toBe("Ada");
    await b.call("journal.undo", { runId: r.journalId });
    expect(await read(b, "Data!A1:C4")).toEqual(before);
  });

  it("dedupes by a header name, case-insensitively, as one undoable run", async () => {
    const { b } = await seeded();
    const before = await read(b, "Data!A1:C4");
    const { runId } = await b.call<{ runId: string }>("journal.beginRun", { label: "clean" });
    await b.call("clean.dedupe", { range: "Data!A1:C4", keys: ["Email"], runId });
    await b.call("format.font", { range: "Data!A1:C1", bold: true, runId });
    expect((await read(b, "Data!A1:A4")).map((r) => r[0])).toEqual([
      "Name",
      "  Ada ",
      "Grace",
      null,
    ]);
    const u = await b.call<{ failures: unknown[] }>("journal.undo", { runId });
    expect(u.failures).toEqual([]);
    expect(await read(b, "Data!A1:C4")).toEqual(before);
  });

  it("writes one formula per row and colour-codes inputs vs formulas", async () => {
    const { b, sheets } = await seeded();
    await b.call("write.formula", { range: "Data!D2:D4", formula: "=C2*2" });
    const cc = await b.call<{ journalId: string }>("format.colorCode", { range: "Data!A1:D4" });
    const fmt = (r: number, c: number) =>
      sheets[0]?.cells.get(`${r},${c}`)?.userEnteredFormat as any;
    expect(fmt(1, 2).textFormat.foregroundColor).toEqual({ red: 0, green: 0, blue: 1 });
    expect(fmt(1, 3).textFormat.foregroundColor).toEqual({ red: 0, green: 0, blue: 0 });
    await b.call("journal.undo", { runId: cc.journalId });
    expect(fmt(1, 2)).toBeUndefined();
  });

  it("adds and removes sheets through undo, and unpivots onto a new one", async () => {
    const { b, sheets } = await seeded();
    const up = await b.call<{ journalId: string; result: { rows: number } }>("structure.unpivot", {
      range: "Data!A1:C4",
      idColumns: 2,
    });
    expect(up.result.rows).toBe(3);
    expect(sheets).toHaveLength(2);
    await b.call("journal.undo", { runId: up.journalId });
    expect(sheets).toHaveLength(1);
  });

  it("refuses ops it doesn't support with a clear error", async () => {
    const { b } = await seeded();
    await expect(b.call("analysis.pivot", {})).rejects.toBeInstanceOf(BridgeCallError);
    await expect(b.call("vba.run", {})).rejects.toThrow(/isn't available for Google Sheets/);
  });

  it("maps finance number formats", () => {
    expect(sheetsNumberFormat("millions")?.pattern).toContain(",,");
    expect(sheetsNumberFormat("general")).toBeNull();
  });
});
