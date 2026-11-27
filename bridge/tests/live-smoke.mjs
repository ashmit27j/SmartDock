// Live smoke test for ExcelBridge against a real Excel. Run on a machine with Excel:
//   node bridge/tests/live-smoke.mjs <WorkbookName.xlsx>
// The named workbook must be open and disposable: the test writes to its first sheet.
// Every call names the workbook explicitly so no other open workbook is touched.
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = path.join(here, "..", "out", "ExcelBridge.exe");
const workbook = process.argv[2];
if (!workbook) {
  console.error("usage: node live-smoke.mjs <OpenWorkbookName.xlsx>");
  process.exit(2);
}

const pipe = `autoexcel-smoke-${process.pid}`;
const bridge = spawn(exe, ["--pipe", pipe, "--parent-pid", String(process.pid)], {
  stdio: ["ignore", "ignore", "inherit"],
});
await new Promise((r) => setTimeout(r, 3000));

const sock = net.connect(`\\\\.\\pipe\\${pipe}`);
await new Promise((r, j) => {
  sock.once("connect", r);
  sock.once("error", j);
});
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
  if (process.env.SMOKE_DEBUG) console.log(">>", id, method);
  const msg = await p;
  if (process.env.SMOKE_DEBUG) console.log("<<", id, JSON.stringify(msg).slice(0, 200));
  if (msg.error)
    throw Object.assign(new Error(`${method}: ${msg.error.message}`), { rpc: msg.error });
  return msg.result;
}

const get = async (method, params) => (await call(method, params)).result;

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  → ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
  const status = await call("bridge.status");
  check("bridge.status sees Excel", status.excel === "running", status);

  const sheet = (await get("context.snapshot")).activeSheet;
  const S = (a) => `${sheet}!${a}`;

  // --- Seed data: text IDs with leading zeros, dates, messy text, a duplicate email.
  await call("format.numberFormat", { range: S("A:A"), preset: "text" });
  await call("format.numberFormat", { range: S("E:E"), preset: "date" });
  const rows = [
    ["ID", "Name", "Email", "Amount", "DueDate", "Status"],
    ["00123", "  Ada   Lovelace ", "ada@x.com", 120.5, 45600, "Paid"],
    ["00456", "Alan Turing", "alan@x.com", 80, 45200, "Open"],
    ["00789", "Grace Hopper", "ADA@x.com", 300, 45000, "Open"],
    ["01000", "Linus", "linus@x.com", 42, 45900, "Open"],
  ];
  const seed = await call("write.values", { range: S("A1"), values: rows });
  const before = await get("read.range", { range: S("A1:F5"), formulas: true });

  // --- Phase 1 acceptance: bold row 1, freeze it, convert A1:F200 to a table, then undo all.
  const { runId } = await call("journal.beginRun", { label: "acceptance" });
  await call("format.font", { range: S("1:1"), bold: true, runId });
  await call("view.freezePanes", { sheet, mode: "topRow", runId });
  const tbl = await call("table.create", { range: S("A1:F200"), runId });
  const snap = await get("context.snapshot");
  check(
    "table created",
    snap.tables.some((t) => t.name === tbl.result.table),
    snap.tables,
  );
  const fmt = await get("read.format", { range: S("A1:F1") });
  check("row 1 bold", fmt.format["Font.Bold"] === true, fmt);
  check("top row frozen", fmt.freeze?.frozen === true && fmt.freeze.splitRow === 1, fmt.freeze);
  check("header is in the table", fmt.table === tbl.result.table, fmt);

  const undo = await call("journal.undo", { runId });
  check("undo reported no failures", undo.failures.length === 0, undo);
  const fmtAfter = await get("read.format", { range: S("A1:F1") });
  check("bold undone", fmtAfter.format["Font.Bold"] === false, fmtAfter);
  check("freeze undone", fmtAfter.freeze?.frozen === false, fmtAfter.freeze);
  check(
    "table style removed (no fill)",
    fmtAfter.format["Interior.Pattern"] === -4142,
    fmtAfter.format,
  );
  const after = await get("read.range", { range: S("A1:F5"), formulas: true });
  check("values identical after undo", eq(before.values, after.values), { before, after });
  check("formulas identical after undo", eq(before.formulas, after.formulas));
  check(
    "table removed by undo",
    (await get("read.tables")).every((t) => t.sheet !== sheet),
  );

  // --- Lossless text: "00123" stays text through trim + undo.
  const trimPreview = await call("clean.trim", { range: S("B2:B5"), dryRun: true });
  check("trim dry-run counts 2 changes", trimPreview.result.note.startsWith("2 "), trimPreview);
  const trim = await call("clean.trim", { range: S("A2:B5") });
  const trimmed = await get("read.range", { range: S("A2:B5") });
  check(
    "trim cleaned names",
    trimmed.values[0][1] === "Ada Lovelace" && trimmed.values[1][1] === "Alan Turing",
    trimmed,
  );
  check("trim kept leading zeros", trimmed.values[0][0] === "00123", trimmed);
  await call("journal.undo", { runId: trim.journalId });
  check(
    "trim undo restores spaces",
    eq((await get("read.range", { range: S("A1:F5") })).values, before.values),
  );

  // --- Dedupe by email (case-insensitive) + undo.
  const dd = await call("clean.dedupe", { range: S("A1:F5"), keys: ["Email"], dryRun: true });
  check("dedupe dry-run finds 1 duplicate", dd.result.duplicates === 1, dd);
  const ded = await call("clean.dedupe", { range: S("A1:F5"), keys: ["Email"] });
  check("dedupe removed 1", ded.result.removed === 1, ded);
  await call("journal.undo", { runId: ded.journalId });
  check(
    "dedupe undo restores rows",
    eq((await get("read.range", { range: S("A1:F5") })).values, before.values),
  );

  // --- Sort desc by Amount + conditional highlight + formula column, as one run, then undo.
  const run2 = (await call("journal.beginRun", { label: "multi" })).runId;
  await call("data.sort", {
    range: S("A1:F5"),
    keys: [{ column: "Amount", order: "desc" }],
    runId: run2,
  });
  const sorted = await get("read.range", { range: S("D2:D5") });
  check("sorted desc", eq(sorted.values.flat(), [300, 120.5, 80, 42]), sorted);
  await call("format.conditional", {
    range: S("A2:F5"),
    rule: "expression",
    formula: '=AND($E2<TODAY(),$F2<>"Paid")',
    fill: "#F8D7DA",
    runId: run2,
  });
  await call("structure.insertColumns", { sheet, before: "G", headers: ["Tax"], runId: run2 });
  const f = await call("write.formula", { range: S("G2:G5"), formula: "=D2*0.2", runId: run2 });
  check("formula wrote without errors", f.result.errorCells === 0, f);
  const g = await get("read.range", { range: S("G2:G5"), formulas: true });
  check("formula references adjust per row", g.formulas[1][0] === "=D3*0.2", g);
  const errs = await get("audit.errors", { ranges: [S("A1:G5")] });
  check("no error cells", errs.count === 0, errs);
  const u2 = await call("journal.undo", { runId: run2 });
  check("multi-op undo clean", u2.failures.length === 0, u2);
  check(
    "multi-op undo restores data",
    eq((await get("read.range", { range: S("A1:F5") })).values, before.values),
  );
  check("column G removed", (await get("read.range", { range: S("G1") })).values[0][0] === null);

  // --- Errors surface with stable kinds.
  try {
    await get("read.range", { range: "NoSuchSheet!A1" });
    check("bad sheet rejected", false);
  } catch (e) {
    check("bad sheet → sheet_not_found", e.rpc?.data?.kind === "sheet_not_found", e.rpc);
  }

  void seed;
} catch (e) {
  failures++;
  console.error("ERROR", e.message, e.rpc ?? "");
} finally {
  sock.end();
  bridge.kill();
}
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
