// Live test for the 0.2.0 finance/quant bridge ops against a real Excel. Run on a machine with Excel:
//   node evals/finance-pack.mjs <WorkbookName.xlsx>
// The named workbook must be open and disposable (a new blank Book1 is ideal): the test writes to
// its first sheet, adds and removes sheets, and undoes every change. Every call names the workbook.
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = path.join(here, "..", "bridge", "out", "ExcelBridge.exe");
const workbook = process.argv[2];
if (!workbook) {
  console.error("usage: node evals/finance-pack.mjs <OpenWorkbookName.xlsx>");
  process.exit(2);
}

const pipe = `smartdock-finance-${process.pid}`;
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
  const msg = await p;
  if (msg.error)
    throw Object.assign(new Error(`${method}: ${msg.error.message}`), { rpc: msg.error });
  return msg.result;
}
const get = async (method, params) => (await call(method, params)).result;

let failures = 0;
function check(name, ok, detail) {
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  → ${JSON.stringify(detail)?.slice(0, 400)}`}`,
  );
  if (!ok) failures++;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, tol = 1e-3) => typeof a === "number" && Math.abs(a - b) <= tol;
const sheetCount = async () => (await get("context.snapshot")).sheets.length;

try {
  const status = await call("bridge.status");
  check("bridge.status sees Excel", status.excel === "running", status);
  check(
    "Excel tier probed",
    ["2016", "2019", "2021", "365"].includes(status.features?.tier),
    status.features,
  );
  console.log(
    `      Excel tier: ${status.features?.tier} ${JSON.stringify(status.features?.functions)}`,
  );

  const snap0 = await get("context.snapshot");
  check(
    "snapshot carries the Excel tier",
    snap0.excel?.tier === status.features?.tier,
    snap0.excel,
  );
  const sheet = snap0.activeSheet;
  const S = (a) => `${sheet}!${a}`;

  // Seed: a small price table plus a formula column (one with a hard-code, one inconsistent).
  const rows = [
    ["Date", "Ticker", "Close", "Bench", "CF"],
    [45600, "ABC", 100, 50, -1000],
    [45601, "ABC", 102, 50.5, 300],
    [45602, "ABC", 101, 50.2, 400],
    [45603, "ABC", 105, 51, 500],
    [45604, "ABC", 107, 51.4, 200],
  ];
  await call("write.values", { range: S("A1"), values: rows });
  await call("write.values", { range: S("F1"), values: [["Scaled"]] });
  await call("write.formula", { range: S("F2:F6"), formula: "=C2*1.05" });
  await call("write.values", { range: S("G1"), values: [["Ratio"]] });
  await call("write.formula", { range: S("G2:G6"), formula: "=C2/D2" });
  await call("write.values", { range: S("G4"), values: [["=C4/D3"]] }); // breaks the pattern
  const before = await get("read.range", { range: S("A1:G6"), formulas: true });

  // --- format.colorCode + undo
  const cc = await call("format.colorCode", { range: S("A1:G6") });
  check(
    "colour code counts inputs and formulas",
    cc.result.inputs >= 20 && cc.result.formulas === 10,
    cc.result,
  );
  const blue = await get("read.format", { range: S("C2") });
  check("typed number is blue", blue.format["Font.Color"] === 0xff0000, blue.format);
  await call("journal.undo", { runId: cc.journalId });
  const black = await get("read.format", { range: S("C2") });
  check("colour code undone", black.format["Font.Color"] === 0, black.format);

  // --- audit.model finds the hard-code and the inconsistent formula
  const audit = await get("audit.model", { sheet });
  const issues = audit.report.rows.map((r) => r[3]);
  check(
    "audit finds hard-coded 1.05",
    issues.some((t) => /Hard-coded 1\.05/.test(t)),
    audit.report.rows.slice(0, 5),
  );
  check(
    "audit finds the inconsistent formula in G4",
    audit.report.rows.some((r) => r[2] === "G4" && /differs/.test(r[3])),
    audit.report.rows,
  );

  // --- audit.trace: G3 uses C3 and D3
  const tr = await get("audit.trace", { range: S("G3") });
  check(
    "trace lists precedents of G3",
    tr.report.rows.filter((r) => r[0] === "Precedent").length >= 1,
    tr,
  );

  // --- formula.wrap + undo
  const w = await call("formula.wrap", { range: S("G2:G6"), fn: "iferror", fallback: 0 });
  const wf = await get("read.range", { range: S("G2"), formulas: true });
  check("IFERROR wrap", wf.formulas[0][0] === "=IFERROR(C2/D2,0)" && w.result.changed === 5, {
    wf,
    w: w.result,
  });
  const w2 = await call("formula.wrap", { range: S("G2:G6"), fn: "iferror" });
  check("already-wrapped formulas skipped", w2.result.changed === 0, w2.result);
  await call("journal.undo", { runId: w2.journalId });
  await call("journal.undo", { runId: w.journalId });

  // --- formula.anchor + undo
  const an = await call("formula.anchor", { range: S("G2:G6"), mode: "absolute" });
  const af = await get("read.range", { range: S("G2"), formulas: true });
  check("references made absolute", af.formulas[0][0] === "=$C$2/$D$2", af);
  await call("journal.undo", { runId: an.journalId });

  // --- write.scale + undo
  const sc = await call("write.scale", { range: S("C2:C6"), operation: "divide", value: 100 });
  const sv = await get("read.range", { range: S("C2:C3") });
  check("scale ÷100", eq(sv.values, [[1], [1.02]]) && sc.result.changed === 5, sv);
  await call("journal.undo", { runId: sc.journalId });

  // --- structure.unpivot + undo
  const n0 = await sheetCount();
  const up = await call("structure.unpivot", {
    range: S("A1:E6"),
    idColumns: 2,
    sheetName: "Long",
  });
  check("unpivot rows = 5 rows × 3 value columns", up.result.rows === 15, up.result);
  const long = await get("read.range", { range: `'${up.result.sheet}'!A1:D3` });
  check(
    "unpivot layout",
    eq(long.values[0], ["Date", "Ticker", "Attribute", "Value"]) && long.values[1][2] === "Close",
    long,
  );
  await call("journal.undo", { runId: up.journalId });
  check("unpivot undo removes the sheet", (await sheetCount()) === n0);

  // --- analysis.dataTable (two-variable) + undo
  await call("write.values", {
    range: S("A20"),
    values: [
      ["Rate", 0.05],
      ["Growth", 0.02],
      ["Value", "=1000/(B20-B21)"],
    ],
  });
  const dt = await call("analysis.dataTable", {
    output: S("B22"),
    at: S("D20"),
    rowInput: S("B20"),
    rowValues: [0.06, 0.08],
    columnInput: S("B21"),
    columnValues: [0.01, 0.03],
  });
  const body = await get("read.range", { range: S("D20:F22") });
  check(
    "data table computes 1000/(r-g)",
    near(body.values[1][1], 1000 / (0.06 - 0.01)) && near(body.values[2][2], 1000 / (0.08 - 0.03)),
    body,
  );
  await call("journal.undo", { runId: dt.journalId });
  const cleared = await get("read.range", { range: S("D20:F22") });
  check(
    "data table undone",
    cleared.values.flat().every((v) => v === null),
    cleared,
  );

  // --- analysis.goalSeek + undo
  const gs = await call("analysis.goalSeek", { set: S("B22"), to: 25000, by: S("B20") });
  const after = await get("read.range", { range: S("B20:B22") });
  check("goal seek hits target", gs.result.found && near(after.values[2][0], 25000, 0.5), {
    gs: gs.result,
    after,
  });
  await call("journal.undo", { runId: gs.journalId });
  check("goal seek undone", (await get("read.range", { range: S("B20") })).values[0][0] === 0.05);

  // --- names.fromHeaders + undo
  const nm = await call("names.fromHeaders", { range: S("A1:E6") });
  check("names created from headers", nm.result.created.includes("Close"), nm.result);
  await call("journal.undo", { runId: nm.journalId });
  const names = (await get("context.snapshot")).names.map((n) => n.name);
  check("names undone", !names.includes("Close"), names);

  // --- workbook.contents + undo
  const ct = await call("workbook.contents", {});
  const s1 = (await get("context.snapshot")).sheets[0].name;
  check("contents sheet first", s1 === ct.result.sheet, { s1, ct: ct.result });
  await call("journal.undo", { runId: ct.journalId });
  check("contents undone", (await sheetCount()) === n0);

  // --- colour scale + finance presets + undo
  const cs = await call("format.conditional", { range: S("C2:C6"), rule: "colorScale" });
  await call("journal.undo", { runId: cs.journalId });
  const mf = await call("format.numberFormat", { range: S("C2:C6"), preset: "millions" });
  const mfmt = await get("read.format", { range: S("C2") });
  check("millions preset", String(mfmt.format.NumberFormat).includes(",,"), mfmt.format);
  await call("journal.undo", { runId: mf.journalId });

  // --- workbook.refreshAll (nothing to refresh, must not fail)
  const rf = await call("workbook.refreshAll", {});
  check("refresh all runs", /Refreshed/.test(rf.result.note), rf.result);

  // --- Template formulas evaluate on this Excel (Black-Scholes, stats, regression).
  await call("write.values", {
    range: S("J1"),
    values: [
      [100],
      [100],
      [1],
      [0.05],
      [0.2],
      [0],
      ["=(LN(J1/J2)+(J4-J6+J5^2/2)*J3)/(J5*SQRT(J3))"],
      ["=J7-J5*SQRT(J3)"],
      ["=J1*EXP(-J6*J3)*NORM.S.DIST(J7,TRUE)-J2*EXP(-J4*J3)*NORM.S.DIST(J8,TRUE)"],
      ["=STDEV.S(C2:C6)*SQRT(252)"],
      ["=PERCENTILE.INC(C2:C6,0.95)"],
      ["=T.DIST.2T(2,3)"],
      ["=COVARIANCE.S(C2:C6,D2:D6)"],
      ["=SLOPE(C2:C6,D2:D6)/SQRT(DEVSQ(D2:D6))"],
      ['=COUNTIFS(C2:C6,">="&100,C2:C6,"<"&105)'],
      ["=XIRR({-1000,300,400,500,200},{45600,45965,46330,46695,47061})"],
      ["=PMT(0.065/12,360,-250000)"],
    ],
  });
  const tv = await get("read.range", { range: S("J9:J17") });
  check("Black-Scholes call = 10.4506", near(tv.values[0][0], 10.4506, 1e-4), tv.values[0]);
  check(
    "no template formula errors",
    tv.values.flat().every((v) => typeof v === "number"),
    tv.values,
  );
  check("mortgage payment = 1580.17", near(tv.values[8][0], 1580.17, 0.01), tv.values[8]);
  check("XIRR of yearly flows ≈ 15.3%", near(tv.values[7][0], 0.1532, 0.0005), tv.values[7]);

  // --- Undo history lives until the workbook closes: runs for this workbook are listed.
  const runs = await call("journal.list", { limit: 50 });
  check("journal lists this workbook's runs", Array.isArray(runs), runs);

  await call("write.values", {
    range: S("J1:J17"),
    values: Array.from({ length: 17 }, () => [null]),
  });
  await call("write.values", {
    range: S("A20:B22"),
    values: [
      [null, null],
      [null, null],
      [null, null],
    ],
  });
  await call("write.values", {
    range: S("A1:G6"),
    values: before.formulas.map((r) => r.map(() => null)),
  });
} catch (e) {
  failures++;
  console.error("ERROR", e.message, JSON.stringify(e.rpc ?? ""));
} finally {
  sock.end();
  bridge.kill();
}
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
