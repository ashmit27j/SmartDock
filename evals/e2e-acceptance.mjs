// Phase 1 acceptance, end to end through the real desktop UI.
//   1. node evals/mock-llm.mjs                      (or use a real model; see below)
//   2. start the app with WebView2 debugging:       $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333"
//   3. node evals/e2e-acceptance.mjs <DisposableWorkbook.xlsx> [screenshotDir]
// Types "make row 1 bold, freeze it and convert A1:F200 to a table" into the pill, checks the
// preview, applies, verifies the live workbook, then undoes and verifies it is restored.
// Set E2E_REAL_MODEL=1 to keep the app's configured provider instead of the scripted mock.
import { writeFileSync } from "node:fs";
import path from "node:path";

const workbook = process.argv[2];
const shots = process.argv[3];
if (!workbook) {
  console.error("usage: node evals/e2e-acceptance.mjs <DisposableWorkbook.xlsx> [screenshotDir]");
  process.exit(2);
}
const REQUEST = "make row 1 bold, freeze it and convert A1:F200 to a table";

const targets = await (await fetch("http://127.0.0.1:9333/json")).json();
const page = targets.find(
  (t) => t.type === "page" && /tauri\.localhost|localhost:1420/.test(t.url),
);
if (!page) throw new Error("Smart Dock webview not found on port 9333");

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  pending.get(msg.id)?.(msg);
});
const cdp = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails)
    throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(desc, expression, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await evaluate(expression)) return;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for: ${desc}`);
}
const bridge = (method, params = {}) =>
  evaluate(
    `window.__TAURI_INTERNALS__.invoke("bridge_call", ${JSON.stringify({ method, params: { workbook, ...params } })})`,
  );
const shot = async (name) => {
  if (!shots) return;
  const { data } = await cdp("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(shots, name), Buffer.from(data, "base64"));
};
const clickButton = (label) =>
  evaluate(
    `(() => { const b = [...document.querySelectorAll("button")].find(b => b.textContent.trim().startsWith(${JSON.stringify(label)}) && !b.disabled); if (!b) return false; b.click(); return true; })()`,
  );

let failures = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  → ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
};

try {
  if (!process.env.E2E_REAL_MODEL) {
    await evaluate(
      `localStorage.setItem("ae-provider", JSON.stringify({kind:"custom", baseUrl:"http://localhost:18080/v1", model:"scripted", secretName:"custom"})); location.reload(); true`,
    );
    await sleep(1500);
  }

  // Safety: only ever act on the disposable workbook.
  const status = await bridge("bridge.status");
  if (status.workbook !== workbook)
    throw new Error(
      `Active workbook is "${status.workbook}", not "${workbook}". Bring the test workbook's Excel window to the front.`,
    );
  const sheet = (await bridge("context.snapshot")).result.activeSheet;
  const before = (await bridge("read.range", { range: `${sheet}!A1:F5`, formulas: true })).result;
  const fmtBefore = (await bridge("read.format", { range: `${sheet}!A1:F1` })).result;

  // Type the request into the pill and submit.
  await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Request for Smart Dock"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(REQUEST)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.form.requestSubmit();
    return true;
  })()`);
  const t0 = Date.now();
  await waitFor(
    "preview with Apply button",
    `[...document.querySelectorAll("button")].some(b => /^Apply \\d+ step/.test(b.textContent.trim()))`,
    120_000,
  );
  check(`plan + preview ready (${((Date.now() - t0) / 1000).toFixed(1)}s)`, true);
  const cards = await evaluate(
    `[...document.querySelectorAll("section li p.font-medium")].map(p => p.textContent)`,
  );
  console.log("      plan:", cards.join(" | "));
  check(
    "preview shows bold, freeze and table steps",
    /Bold/.test(cards[0] ?? "") && /Freeze/.test(cards[1] ?? "") && /table/i.test(cards[2] ?? ""),
    cards,
  );
  check(
    "nothing changed before Apply",
    (await bridge("read.format", { range: `${sheet}!A1:F1` })).result.format["Font.Bold"] ===
      fmtBefore.format["Font.Bold"],
  );
  await shot("e2e-1-preview.png");

  await clickButton("Apply");
  await waitFor(
    "applied (Undo button)",
    `[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Undo")`,
    60_000,
  );
  await shot("e2e-2-applied.png");
  const fmt = (await bridge("read.format", { range: `${sheet}!A1:F1` })).result;
  check("row 1 is bold", fmt.format["Font.Bold"] === true, fmt.format);
  check("top row frozen", fmt.freeze?.frozen === true && fmt.freeze.splitRow === 1, fmt.freeze);
  check("A1:F200 is a table", !!fmt.table, fmt);
  const tables = (await bridge("read.tables")).result;
  check(
    "table spans A1:F200",
    tables.some((t) => t.sheet === sheet && t.range === "A1:F200"),
    tables,
  );

  await clickButton("Undo");
  await waitFor(
    "panel back to idle",
    `!document.querySelector('section[aria-label="Plan and preview"]')`,
    30_000,
  );
  const fmtAfter = (await bridge("read.format", { range: `${sheet}!A1:F1` })).result;
  const after = (await bridge("read.range", { range: `${sheet}!A1:F5`, formulas: true })).result;
  check(
    "undo: bold restored",
    fmtAfter.format["Font.Bold"] === fmtBefore.format["Font.Bold"],
    fmtAfter.format,
  );
  check("undo: unfrozen", fmtAfter.freeze?.frozen === false, fmtAfter.freeze);
  check(
    "undo: table removed",
    !fmtAfter.table && !(await bridge("read.tables")).result.some((t) => t.sheet === sheet),
  );
  check("undo: values and formulas identical", JSON.stringify(before) === JSON.stringify(after), {
    before,
    after,
  });

  const history = await evaluate(`JSON.parse(localStorage.getItem("ae-history") ?? "[]")[0]`);
  check(
    "history records the run as undone",
    history?.request === REQUEST && history.status === "undone",
    history,
  );
  await shot("e2e-3-undone.png");
} catch (e) {
  failures++;
  console.error("ERROR", e.message);
} finally {
  ws.close();
}
console.log(failures === 0 ? "\nACCEPTANCE PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
