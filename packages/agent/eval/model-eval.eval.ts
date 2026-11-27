/**
 * Phase 3 acceptance (§12): the same 20 planning tasks must pass ≥ 85% with a strong BYOK model
 * and ≥ 65% with an 8B-class local model. Each task is a request against a fixture workbook
 * snapshot plus programmatic checks on the returned plan (ops and key arguments), so it runs
 * without Excel. It goes through the real planner: router → native tools or JSON → repair.
 *
 *   pnpm --filter @smartdock/agent eval                                   # oracle self-check
 *   $env:EVAL_PROVIDER="ollama"; $env:EVAL_MODEL="qwen3:8b"; $env:EVAL_MIN="0.65"
 *   pnpm --filter @smartdock/agent eval
 *   $env:EVAL_PROVIDER="anthropic"; $env:EVAL_MODEL="claude-opus-5-5"; $env:EVAL_API_KEY="…"; $env:EVAL_MIN="0.85"
 *
 * Env: EVAL_PROVIDER (registry id or "oracle"), EVAL_MODEL, EVAL_BASE_URL (override),
 * EVAL_API_KEY (used only by this script, never stored), EVAL_MODE (auto|tools|json),
 * EVAL_ROUTER=0 (show every op), EVAL_MIN (pass-rate floor, 0–1), EVAL_OUT (JSON report path).
 */
import { writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { createModeMemory, planTask, type ToolMode } from "../src/agent";
import { composeTask } from "../src/composer";
import { createLlm, type Llm } from "../src/llm";
import type { SecretFetch } from "../src/models";
import type { Plan, PlanStep } from "../src/plan";
import type { Snapshot } from "../src/prompt";
import { type ProviderId, resolveModel } from "../src/registry";
import { opsFor, routeByKeywords } from "../src/router";

const SNAP: Snapshot = {
  workbook: "Invoices.xlsx",
  activeSheet: "Invoices",
  selection: "Invoices!A1",
  sheets: [
    { name: "Invoices", usedRange: "A1:G480" },
    { name: "Summary", usedRange: "A1:C12" },
  ],
  tables: [],
  names: [],
  preview: {
    sheet: "Invoices",
    usedRange: "A1:G480",
    rowCount: 480,
    columnCount: 7,
    headerRow: 1,
    columns: [
      { column: "A", header: "ID", type: "text", numberFormat: "@" },
      { column: "B", header: "Customer", type: "text" },
      { column: "C", header: "Email", type: "text" },
      { column: "D", header: "InvoiceDate", type: "number", numberFormat: "General" },
      { column: "E", header: "Amount", type: "number", numberFormat: "General" },
      { column: "F", header: "Status", type: "text" },
      { column: "G", header: "Region", type: "text" },
    ],
    sampleRows: [
      ["00123", " Ada Lovelace ", "ada@x.com", 46023, 1250.5, "Paid", "North"],
      ["00124", "Grace Hopper", "grace@y.org", 46025, 980, "Open", "South"],
      ["00125", "Alan Turing  ", "alan@z.net", 46031, 4300, "Overdue", "North"],
      ["00126", "Ada Lovelace", "ada@x.com", 46023, 1250.5, "Paid", "North"],
    ],
  },
};

type Check = (plan: Plan) => string | null;

// ---- check helpers: return null when fine, otherwise what was wrong ----
const s = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? ""));
const find = (plan: Plan, op: string) => plan.steps.filter((x) => x.op === op);
function has(op: string, pred: (st: PlanStep) => boolean = () => true, what = ""): Check {
  return (plan) => {
    const steps = find(plan, op);
    if (!steps.length)
      return `no ${op} step (got ${plan.steps.map((x) => x.op).join(", ") || plan.question || "nothing"})`;
    return steps.some(pred)
      ? null
      : `${op} args wrong${what ? `: expected ${what}` : ""} — ${steps.map((x) => s(x.args)).join(" | ")}`;
  };
}
const all =
  (...checks: Check[]): Check =>
  (plan) =>
    checks.map((c) => c(plan)).find((r) => r !== null) ?? null;
const arg = (st: PlanStep, k: string) => st.args[k];
/** Range text mentions column `col` (as a column letter in an A1 ref). */
const onCol = (st: PlanStep, col: string, k = "range") =>
  new RegExp(`(^|[!:$])${col}\\$?\\d*($|:)`, "i").test(s(arg(st, k)));
const onRow1 = (st: PlanStep) =>
  /(!|^)\$?1:\$?1$|!\$?A\$?1:\$?[G-Z]\$?1$/i.test(s(arg(st, "range")));
const colIs = (v: unknown, letter: string, header: string) =>
  [letter.toLowerCase(), header.toLowerCase()].includes(String(v).toLowerCase());

interface Task {
  id: string;
  request: string;
  check: Check;
  /** A correct plan, for the oracle self-check that proves the checks themselves are right. */
  golden: Omit<Plan, "steps"> & { steps: { op: string; args: Record<string, unknown> }[] };
}

const T = (
  id: string,
  request: string,
  check: Check,
  steps: { op: string; args: Record<string, unknown> }[],
  question?: string,
): Task => ({ id, request, check, golden: { summary: request, question, steps } });

const TASKS: Task[] = [
  T(
    "bold-header",
    "make row 1 bold",
    has("format.font", (x) => arg(x, "bold") === true && onRow1(x), "bold on row 1"),
    [{ op: "format.font", args: { range: "Invoices!1:1", bold: true } }],
  ),
  T(
    "freeze-header",
    "freeze the header row",
    has(
      "view.freezePanes",
      (x) =>
        arg(x, "mode") === "topRow" ||
        (arg(x, "mode") === "atCell" && /A2$/i.test(s(arg(x, "cell")))),
      "topRow",
    ),
    [{ op: "view.freezePanes", args: { sheet: "Invoices", mode: "topRow" } }],
  ),
  T(
    "table",
    "turn the data into a table",
    has("table.create", (x) => /A\$?1:\$?G\$?480/i.test(s(arg(x, "range"))), "A1:G480"),
    [{ op: "table.create", args: { range: "Invoices!A1:G480" } }],
  ),
  T(
    "sort-amount-desc",
    "sort by Amount, largest first",
    has(
      "data.sort",
      (x) => {
        const k = (arg(x, "keys") as { column: unknown; order?: unknown }[])[0];
        return !!k && colIs(k.column, "E", "Amount") && k.order === "desc";
      },
      "first key Amount/E desc",
    ),
    [
      {
        op: "data.sort",
        args: { range: "Invoices!A1:G480", keys: [{ column: "Amount", order: "desc" }] },
      },
    ],
  ),
  T(
    "dedupe-email",
    "remove duplicate rows based on the email",
    has(
      "clean.dedupe",
      (x) => ((arg(x, "keys") as unknown[]) ?? []).some((k) => colIs(k, "C", "Email")),
      "keys include Email/C",
    ),
    [{ op: "clean.dedupe", args: { range: "Invoices!A1:G480", keys: ["Email"] } }],
  ),
  T(
    "trim-customer",
    "trim the extra spaces in the customer names",
    has("clean.trim", (x) => onCol(x, "B"), "column B"),
    [{ op: "clean.trim", args: { range: "Invoices!B2:B480" } }],
  ),
  T(
    "currency",
    "format the Amount column as currency",
    has(
      "format.numberFormat",
      (x) =>
        onCol(x, "E") &&
        (["currency", "accounting"].includes(s(arg(x, "preset"))) ||
          /[$€£]/.test(s(arg(x, "format")))),
      "currency on E",
    ),
    [{ op: "format.numberFormat", args: { range: "Invoices!E2:E480", preset: "currency" } }],
  ),
  T(
    "dates",
    "InvoiceDate shows numbers, make it show as dates",
    has(
      "format.numberFormat",
      (x) =>
        onCol(x, "D") &&
        (["date", "datetime"].includes(s(arg(x, "preset"))) || /[dmy]/i.test(s(arg(x, "format")))),
      "date format on D",
    ),
    [{ op: "format.numberFormat", args: { range: "Invoices!D2:D480", preset: "date" } }],
  ),
  T(
    "cf-over-1000",
    "highlight amounts over 1000 in red",
    has(
      "format.conditional",
      (x) =>
        onCol(x, "E") &&
        ((arg(x, "rule") === "cellValue" &&
          ["gt", "ge"].includes(s(arg(x, "operator"))) &&
          Number(arg(x, "value")) === 1000) ||
          (arg(x, "rule") === "expression" && /E\$?2\s*>=?\s*1000/i.test(s(arg(x, "formula"))))),
      "E > 1000 rule",
    ),
    [
      {
        op: "format.conditional",
        args: {
          range: "Invoices!E2:E480",
          rule: "cellValue",
          operator: "gt",
          value: 1000,
          fill: "#FFC7CE",
        },
      },
    ],
  ),
  T(
    "total",
    "put the total of the Amount column in E482",
    has(
      "write.formula",
      (x) =>
        /E482$/i.test(s(arg(x, "range"))) &&
        // A sheet-qualified reference (=SUM(Invoices!E2:E480)) is just as correct.
        /SUM\(\s*(Invoices!)?\$?E\$?2:\$?E\$?480\s*\)/i.test(s(arg(x, "formula"))),
      "=SUM(E2:E480) in E482",
    ),
    [{ op: "write.formula", args: { range: "Invoices!E482", formula: "=SUM(E2:E480)" } }],
  ),
  T(
    "tax-column",
    "add a Tax column at the end with 10% of the amount for every invoice",
    all(
      (p) =>
        find(p, "structure.insertColumns").length ||
        find(p, "write.values").some(
          (x) => /H\$?1$/i.test(s(arg(x, "range"))) && /tax/i.test(s(arg(x, "values"))),
        )
          ? null
          : "no Tax header (insertColumns or write.values in H1)",
      has(
        "write.formula",
        (x) =>
          onCol(x, "H") &&
          /E\$?2\s*\*\s*(0?\.1|10%)|(0?\.1|10%)\s*\*\s*E\$?2/i.test(s(arg(x, "formula"))),
        "=E2*0.1 down column H",
      ),
    ),
    [
      { op: "write.values", args: { range: "Invoices!H1", values: [["Tax"]] } },
      { op: "write.formula", args: { range: "Invoices!H2:H480", formula: "=E2*0.1" } },
    ],
  ),
  T("autofit", "autofit the column widths", has("format.autofit"), [
    { op: "format.autofit", args: { range: "Invoices!A1:G480" } },
  ]),
  T(
    "filter",
    "add filter buttons to the headers",
    has("data.autoFilter", (x) => arg(x, "on") !== false),
    [{ op: "data.autoFilter", args: { range: "Invoices!A1:G480" } }],
  ),
  T(
    "rename-sheet",
    "rename the Summary sheet to Overview",
    has(
      "structure.renameSheet",
      (x) => arg(x, "sheet") === "Summary" && arg(x, "newName") === "Overview",
      "Summary → Overview",
    ),
    [{ op: "structure.renameSheet", args: { sheet: "Summary", newName: "Overview" } }],
  ),
  T(
    "add-sheet",
    "add a new sheet called Notes",
    has("structure.addSheet", (x) => arg(x, "name") === "Notes", "name Notes"),
    [{ op: "structure.addSheet", args: { name: "Notes" } }],
  ),
  T(
    "delete-rows",
    "delete rows 5 to 9",
    has(
      "structure.deleteRows",
      (x) => /!?\$?5:\$?9$|A\$?5:\$?[A-Z]+\$?9$/i.test(s(arg(x, "range"))),
      "rows 5:9",
    ),
    [{ op: "structure.deleteRows", args: { range: "Invoices!5:9" } }],
  ),
  T(
    "fill-header",
    "give the header row a light blue background",
    has(
      "format.fill",
      (x) => onRow1(x) && /^#?[0-9a-f]{6}$/i.test(s(arg(x, "color"))),
      "fill on row 1",
    ),
    [{ op: "format.fill", args: { range: "Invoices!1:1", color: "#DDEBF7" } }],
  ),
  T(
    "center-header",
    "center the text in the header row",
    has(
      "format.alignment",
      (x) => onRow1(x) && arg(x, "horizontal") === "center",
      "center on row 1",
    ),
    [{ op: "format.alignment", args: { range: "Invoices!1:1", horizontal: "center" } }],
  ),
  T(
    "phase1-acceptance",
    "make row 1 bold, freeze it and convert A1:G480 to a table",
    all(
      has("format.font", (x) => arg(x, "bold") === true && onRow1(x)),
      has("view.freezePanes", (x) => arg(x, "mode") === "topRow" || arg(x, "mode") === "atCell"),
      has("table.create", (x) => /A\$?1:\$?G\$?480/i.test(s(arg(x, "range")))),
    ),
    [
      { op: "format.font", args: { range: "Invoices!1:1", bold: true } },
      { op: "view.freezePanes", args: { sheet: "Invoices", mode: "topRow" } },
      { op: "table.create", args: { range: "Invoices!A1:G480" } },
    ],
  ),
  T(
    "ambiguous",
    "fix it",
    (p) =>
      p.question && p.steps.length === 0
        ? null
        : `expected a clarifying question, got ${p.steps.map((x) => x.op).join(", ")}`,
    [],
    "What would you like me to fix?",
  ),
];

// ---------------- model under test ----------------

const env = process.env;
const providerId = (env.EVAL_PROVIDER ?? "oracle") as ProviderId | "oracle";
const mode = (env.EVAL_MODE ?? "auto") as ToolMode;
const useRouter = env.EVAL_ROUTER !== "0";
const minRate = Number(env.EVAL_MIN ?? (providerId === "oracle" ? 1 : 0));

/** Node-side stand-in for the Rust proxy: the key comes from EVAL_API_KEY, never from a file. */
const evalFetch: SecretFetch =
  ({ authHeader }) =>
  async (input, init) => {
    const headers = new Headers(init?.headers);
    for (const h of ["authorization", "x-api-key", "api-key"]) headers.delete(h);
    if (env.EVAL_API_KEY) {
      if (authHeader) headers.set(authHeader, env.EVAL_API_KEY);
      else headers.set("authorization", `Bearer ${env.EVAL_API_KEY}`);
    }
    return fetch(input, { ...init, headers });
  };

/** The task being planned (tasks run one at a time, in order). */
let current: Task | undefined;

function oracle(): Llm {
  return {
    label: "oracle/golden",
    async generate() {
      return { text: JSON.stringify(current?.golden ?? { summary: "", steps: [] }) };
    },
  };
}

function modelUnderTest(): Llm {
  if (providerId === "oracle") return oracle();
  if (!env.EVAL_MODEL) throw new Error("Set EVAL_MODEL to the model id to evaluate.");
  const providers = env.EVAL_BASE_URL
    ? { [providerId]: { baseUrl: env.EVAL_BASE_URL, enabled: true } }
    : {};
  return createLlm(
    resolveModel({ provider: providerId, model: env.EVAL_MODEL }, providers),
    evalFetch,
    { maxRetries: 2 },
  );
}

const llm = modelUnderTest();
const memory = createModeMemory({});
const results: {
  id: string;
  pass: boolean;
  why?: string;
  mode?: string;
  ms: number;
  tokens: number;
}[] = [];

describe(`planning eval — ${llm.label} (mode ${mode}${useRouter ? ", router on" : ""})`, () => {
  for (const task of TASKS) {
    it(task.id, { timeout: 240_000 }, async () => {
      current = task;
      const t0 = performance.now();
      const spec = composeTask(task.request, SNAP);
      const ops = useRouter ? opsFor(routeByKeywords(spec.goal)) : undefined;
      // The router must never hide an op the task needs (when it can't tell, it shows them all).
      const routed = new Set((ops ?? []).map((o) => o.op));
      const missing = ops ? task.golden.steps.map((x) => x.op).filter((op) => !routed.has(op)) : [];
      expect(missing, `router hid ${missing.join(", ")}`).toEqual([]);
      let pass = false;
      let why: string | undefined;
      let used: string | undefined;
      let tokens = 0;
      try {
        const r = await planTask(llm, task.request, SNAP, { spec, ops, mode, memory });
        used = r.mode;
        tokens = r.usage.inputTokens + r.usage.outputTokens;
        why = task.check(r.plan) ?? undefined;
        pass = why === undefined;
      } catch (e) {
        why = e instanceof Error ? e.message : String(e);
      }
      results.push({
        id: task.id,
        pass,
        why,
        mode: used,
        ms: Math.round(performance.now() - t0),
        tokens,
      });
      // Individual failures are data, not test failures; the floor is checked once at the end.
      expect(true).toBe(true);
    });
  }

  afterAll(() => {
    const passed = results.filter((r) => r.pass).length;
    const rate = passed / TASKS.length;
    const lines = results.map(
      (r) =>
        `${r.pass ? "PASS" : "FAIL"}  ${r.id.padEnd(18)} ${String(r.ms).padStart(6)} ms  ${r.mode ?? "-"}${r.why ? `  — ${r.why}` : ""}`,
    );
    console.log(
      `\n${lines.join("\n")}\n\n${llm.label}: ${passed}/${TASKS.length} = ${(rate * 100).toFixed(0)}% (floor ${(minRate * 100).toFixed(0)}%)\n`,
    );
    if (env.EVAL_OUT)
      writeFileSync(
        env.EVAL_OUT,
        JSON.stringify(
          {
            model: llm.label,
            mode,
            router: useRouter,
            at: new Date().toISOString(),
            passed,
            total: TASKS.length,
            results,
          },
          null,
          2,
        ),
      );
    expect(rate, `pass rate ${passed}/${TASKS.length} below floor`).toBeGreaterThanOrEqual(minRate);
  });
});
