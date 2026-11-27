// Phase 5 acceptance: every tool in the pain-point pack against live Excel, each followed by
// undo. Also the Safe Import check: a CSV with 16-digit IDs and leading zeros imports losslessly.
//   node evals/tool-pack.mjs <OpenWorkbookName.xlsx>
// The named workbook must be open and disposable: the test writes to it and adds/removes sheets.
// Every call names the workbook explicitly so no other open workbook is touched.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = path.join(here, "..", "bridge", "out", "ExcelBridge.exe");
const workbook = process.argv[2];
if (!workbook) {
  console.error("usage: node evals/tool-pack.mjs <OpenWorkbookName.xlsx>");
  process.exit(2);
}

const pipe = `smartdock-toolpack-${process.pid}`;
const bridge = spawn(exe, ["--pipe", pipe, "--parent-pid", String(process.pid)], {
  stdio: ["ignore", "ignore", "inherit"],
});
// The bridge opens its pipe after start-up (slower on a cold start): retry for up to 15 s.
let sock;
for (let i = 0; ; i++) {
  await new Promise((r) => setTimeout(r, 500));
  try {
    sock = await new Promise((r, j) => {
      const s = net.connect(`\\\\.\\pipe\\${pipe}`);
      s.once("connect", () => r(s));
      s.once("error", j);
    });
    break;
  } catch (e) {
    if (i >= 30) throw e;
  }
}
let buf = "";
let nextId = 1;
const waiting = new Map();
sock.on("data", (d) => {
  buf += d.toString("utf8");
  let i = buf.indexOf("\n");
  while (i >= 0) {
    const msg = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
    i = buf.indexOf("\n");
  }
});

async function call(method, params = {}) {
  const id = nextId++;
  const p = new Promise((r) => waiting.set(id, r));
  sock.write(
    `${JSON.stringify({ jsonrpc: "2.0", id, method, params: { workbook, ...params } })}\n`,
  );
  const msg = await p;
  if (msg.error)
    throw Object.assign(new Error(`${method}: ${msg.error.message}`), { rpc: msg.error });
  return msg.result;
}
const get = async (method, params) => (await call(method, params)).result;

let failures = 0;
const timings = [];
function check(name, ok, detail) {
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  → ${JSON.stringify(detail)?.slice(0, 400)}`}`,
  );
  if (!ok) failures++;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Run one tool: dry run, apply, check, undo, check the sheet is back. */
async function tool(name, method, params, verify, { restore = true } = {}) {
  const t0 = Date.now();
  let res;
  try {
    const dry = await call(method, { ...params, dryRun: true });
    check(`${name}: preview`, dry.ok === true, dry);
    res = await call(method, params);
    await verify(res.result);
    if (restore && res.journalId) {
      const u = await call("journal.undo", { runId: res.journalId });
      check(`${name}: undo clean`, u.failures.length === 0, u);
      const now = await get("read.range", { range: S("A1:H8"), formulas: true });
      check(`${name}: undo restores the sheet`, eq(now.formulas, base.formulas), {
        now: now.formulas,
        base: base.formulas,
      });
    }
  } catch (e) {
    check(`${name}: no error`, false, e.rpc ?? e.message);
  }
  timings.push([name, Date.now() - t0]);
  return res;
}

let sheet;
let S;
let base;
try {
  const status = await call("bridge.status");
  check("bridge sees Excel", status.excel === "running", status);
  sheet = (await get("context.snapshot")).activeSheet;
  S = (a) => `${/^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet) ? sheet : `'${sheet}'`}!${a}`;

  // Seed: messy, realistic data (text numbers, text dates, mixed case, a blank row, a merge).
  await call("format.numberFormat", { range: S("A:H"), preset: "text" });
  await call("write.values", {
    range: S("A1"),
    values: [
      ["ID", "Name", "Amount", "Due", "City", "Tags", "Price", "Qty"],
      ["00123", "ada LOVELACE", "1,234.50", "13/02/2024", "london", "a;b", "10", "2"],
      ["456", "alan turing", "$80", "03/14/2024", "Manchester", "c", "5", "3"],
      [null, null, null, null, null, null, null, null],
      ["00789", "grace hopper", "(42)", "2024-05-01", "new york", "d;e;f", "7", "1"],
      ["1000", "linus", "7%", "1/1/2024", "Helsinki", "", "3", "4"],
    ],
  });
  await call("format.numberFormat", { range: S("A:H"), preset: "general" });
  base = await get("read.range", { range: S("A1:H8"), formulas: true });

  await tool("Text → Number", "clean.textToNumber", { range: S("C2:C6") }, async (r) => {
    const v = (await get("read.range", { range: S("C2:C6") })).values.flat();
    check("Text → Number: values", eq(v, [1234.5, 80, null, -42, 0.07]), { r, v });
    const ids = (await get("read.range", { range: S("A2:A2") })).values[0][0];
    check("Text → Number: ID untouched", ids === "00123", ids);
  });

  await tool(
    "Normalise Dates",
    "clean.normaliseDates",
    { range: S("D2:D6"), order: "mdy" },
    async (r) => {
      const v = (await get("read.range", { range: S("D5:D6") })).values.flat();
      // 2024-05-01 = 45413, 2024-01-01 = 45292
      check("Normalise Dates: ISO and M/D", eq(v, [45413, 45292]), { r, v });
    },
  );

  await tool(
    "Fix Leading Zeros",
    "clean.fixLeadingZeros",
    { range: S("A2:A6"), width: 5 },
    async () => {
      const v = (await get("read.range", { range: S("A2:A6") })).values.flat();
      check("Fix Leading Zeros: padded", eq(v, ["00123", "00456", null, "00789", "01000"]), v);
    },
  );

  await tool("Proper case", "clean.case", { range: S("B2:B6"), mode: "proper" }, async () => {
    const v = (await get("read.range", { range: S("B2:B3") })).values.flat();
    check("Proper case: names", eq(v, ["Ada Lovelace", "Alan Turing"]), v);
  });

  await tool(
    "Find & Replace",
    "clean.findReplace",
    { range: S("E2:E6"), find: "^new (.*)$", replace: "New $1", regex: true },
    async () => {
      const v = (await get("read.range", { range: S("E5") })).values[0][0];
      check("Find & Replace: regex", v === "New york", v);
    },
  );

  await tool("Remove Blank Rows", "clean.removeBlankRows", { range: S("A1:H6") }, async (r) => {
    check("Remove Blank Rows: one removed", r.removed === 1, r);
    const v = (await get("read.range", { range: S("A4") })).values[0][0];
    check("Remove Blank Rows: rows moved up", v === "00789", v);
  });

  await tool("Split Column", "clean.split", { range: S("F1:F6"), delimiter: ";" }, async (r) => {
    check("Split Column: 3 parts", r.columns === 3, r);
    const v = (await get("read.range", { range: S("F5:H5") })).values[0];
    check("Split Column: values", eq(v, ["d", "e", "f"]), v);
  });

  await tool("Join Columns", "clean.join", { range: S("B1:E3"), separator: " | " }, async (r) => {
    const v = (await get("read.range", { range: S(`${r.column}2`) })).values[0][0];
    check("Join Columns: joined", v === "ada LOVELACE | 1,234.50 | 13/02/2024 | london", v);
  });

  // Merge B2:B3 first (separate run, undone after).
  const mergeRun = (await call("journal.beginRun", { label: "merge setup" })).runId;
  await call("write.formula", { range: S("H2:H3"), formula: "=G2*2", runId: mergeRun });
  base = await get("read.range", { range: S("A1:H8"), formulas: true });

  await tool("Formulas → values", "formula.toValues", { range: S("H2:H3") }, async () => {
    const f = await get("read.range", { range: S("H2:H3"), formulas: true });
    check(
      "Formulas → values: no formulas left",
      f.formulas.flat().every((x) => !String(x).startsWith("=")),
      f,
    );
  });
  await call("journal.undo", { runId: mergeRun });
  base = await get("read.range", { range: S("A1:H8"), formulas: true });

  await tool(
    "Transpose",
    "structure.transpose",
    { range: S("A1:B3"), destination: S("K1") },
    async () => {
      const v = (await get("read.range", { range: S("K1:M2") })).values;
      check("Transpose: shape", eq(v[0], ["ID", "00123", "456"]), v);
    },
  );

  await tool("Quick Summary", "analysis.summary", { range: S("G1:H6") }, async (r) => {
    check("Quick Summary: one row per column", r.report.rows.length === 2, r.report);
  });

  await tool(
    "Top N",
    "format.conditional",
    { range: S("G2:G6"), rule: "top", rank: 2 },
    async () => {
      const f = await get("read.format", { range: S("G2:G6") });
      check("Top N: rule added", f.conditionalFormats >= 1, f);
    },
  );
  await tool("Data Bars", "format.dataBars", { range: S("G2:G6") }, async () => {
    const f = await get("read.format", { range: S("G2:G6") });
    check("Data Bars: rule added", f.conditionalFormats >= 1, f);
  });
  await tool(
    "Dropdown",
    "format.validation",
    { range: S("E2:E6"), list: ["London", "Paris"] },
    async (r) => {
      check("Dropdown: applied", r.address === "E2:E6", r);
    },
  );

  await tool(
    "Chart",
    "analysis.chart",
    { range: S("B1:B3"), type: "bar", title: "Test" },
    async (r) => {
      check("Chart: created", typeof r.chart === "string", r);
    },
  );

  await tool(
    "Pivot",
    "analysis.pivot",
    {
      range: S("A1:H6"),
      rows: ["City"],
      values: [{ column: "Qty", fn: "sum" }],
      sheet: "PivotTest",
    },
    async (r) => {
      const snap = await get("context.snapshot");
      check(
        "Pivot: new sheet",
        snap.sheets.some((s) => s.name === r.sheet),
        r,
      );
      // The pivot activates its sheet; switch back for the restore check.
      await call("view.freezePanes", { sheet, mode: "none" });
    },
  );

  await tool("Health Check", "audit.health", {}, async (r) => {
    check(
      "Health Check: finds text numbers",
      r.report.rows.some((x) => String(x[2]).includes("stored as text")),
      r.report,
    );
    check("Health Check: offers a fix", r.fixes.length >= 1, r.fixes);
  });

  await tool("Unhide All", "workbook.unhide", {}, async (r) =>
    check("Unhide: ran", typeof r.note === "string", r),
  );
  await tool("Protect", "workbook.protectSheet", { sheet, protect: true }, async (r) =>
    check("Protect: on", r.protected === true, r),
  );

  // Compare: copy of the data on a second sheet with one change.
  const cmpRun = (await call("journal.beginRun", { label: "compare setup" })).runId;
  await call("structure.addSheet", { name: "CompareB", runId: cmpRun });
  await call("format.numberFormat", { range: "CompareB!A:A", preset: "text", runId: cmpRun });
  await call("write.values", {
    range: "CompareB!A1",
    values: [
      ["ID", "Name"],
      ["00123", "Ada"],
      ["456", "Alan T"],
    ],
    runId: cmpRun,
  });
  await call("write.values", { range: "CompareB!A10", values: [["x"]], runId: cmpRun });
  await tool(
    "Compare Sheets",
    "analysis.compare",
    { range: S("A1:B3"), other: "CompareB!A1:B3", key: "ID" },
    async (r) => {
      check("Compare: 2 changed names", r.changed === 2, r);
    },
  );
  await call("journal.undo", { runId: cmpRun });

  // Safe Import: 16-digit IDs, leading zeros, a date column, a text column that looks numeric-ish.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ae-toolpack-"));
  const csv = path.join(dir, "accounts.csv");
  fs.writeFileSync(
    csv,
    "AccountID,Zip,Amount,Opened,Code\r\n1234567890123456,02134,10.5,2024-01-31,1-2\r\n9876543210987654,00501,-3,2024-02-29,3E5\r\n",
  );
  fs.writeFileSync(
    path.join(dir, "more.csv"),
    "AccountID,Zip,Extra\r\n0000000000000001,99999,x\r\n",
  );
  const imported = await tool(
    "Safe Import",
    "data.importCsv",
    { path: csv },
    async (r) => {
      const v = (await get("read.range", { range: `${r.sheet}!A2:E3` })).values;
      check(
        "Safe Import: 16-digit IDs exact",
        v[0][0] === "1234567890123456" && v[1][0] === "9876543210987654",
        v,
      );
      check("Safe Import: leading zeros kept", v[0][1] === "02134" && v[1][1] === "00501", v);
      check("Safe Import: numbers are numbers", v[0][2] === 10.5 && v[1][2] === -3, v);
      check("Safe Import: dates are dates", v[0][3] === 45322, v);
      check("Safe Import: 1-2 and 3E5 stay text", v[0][4] === "1-2" && v[1][4] === "3E5", v);
    },
    { restore: false },
  );
  if (imported?.journalId) await call("journal.undo", { runId: imported.journalId });

  const combined = await tool(
    "Combine Files",
    "data.combineCsv",
    { folder: dir },
    async (r) => {
      check("Combine Files: 2 files, 3 rows", r.files === 2 && r.rows === 3, r);
    },
    { restore: false },
  );
  if (combined?.journalId) await call("journal.undo", { runId: combined.journalId });

  const exp = await get("export.csv", { sheet, range: S("A1:B3") });
  const text = fs.readFileSync(exp.path, "utf8");
  check("Export CSV: leading zeros in file", text.includes("00123"), text);
  fs.rmSync(exp.path);
  fs.rmSync(dir, { recursive: true });

  // Macros: refused without a token; list works or says how to enable access.
  try {
    await call("vba.run", { macro: "Nope" });
    check("vba.run without token refused", false);
  } catch (e) {
    check("vba.run without token refused", e.rpc?.data?.kind === "needs_confirm", e.rpc);
  }
  try {
    const list = await get("vba.list");
    check("vba.list answers", Array.isArray(list.macros), list);
  } catch (e) {
    check("vba.list explains trust setting", e.rpc?.data?.kind === "vba_trust", e.rpc);
  }
} catch (e) {
  failures++;
  console.error("ERROR", e.message, e.rpc ?? "");
} finally {
  sock.end();
  bridge.kill();
}
console.log("\nTimings (ms):", timings.map(([n, ms]) => `${n} ${ms}`).join(" · "));
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
