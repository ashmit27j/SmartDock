/**
 * Finance & quant tool pack. Most tools are deterministic plans built from the snapshot (no model
 * call): model hygiene (colour coding, audits, IFERROR/ROUND, $ anchoring, scaling), period and
 * return columns, risk statistics, correlation and regression blocks, an amortisation schedule and
 * a Black-Scholes pricer. Formulas only use functions Excel 2016 has, so every template works on
 * every supported Excel; tools that need judgement hand a focused prompt to the AI, which is told
 * which functions this Excel has.
 */
import { colToNum, numToCol, type Snapshot, sheetRef } from "@smartdock/agent";
import { CommandError, dataBox, parseBox, selectionBox, selectionOrData } from "./target";
import type { BuiltinTool, PlanDraft, ToolArgs } from "./tools";

const step = (op: string, args: Record<string, unknown>, why?: string) => ({ op, args, why });
const plan = (summary: string, ...steps: PlanDraft["steps"]): PlanDraft => ({ summary, steps });

interface Col {
  sheet: string;
  letter: string;
  header: string;
  /** First and last data rows (below the header). */
  first: number;
  last: number;
}

/** Column `i` of the command (named, else the selection's columns, else the active cell's column). */
function col(snap: Snapshot, a: ToolArgs, i = 0, what = "a column"): Col {
  const d = dataBox(snap);
  let letter = a.columns[i];
  if (!letter) {
    const sel = selectionBox(snap);
    if (sel && sel.sheet === snap.preview?.sheet) {
      const c = sel.c1 + i;
      if (c <= sel.c2 || i === 0) letter = numToCol(c);
    }
  }
  if (!letter) throw new CommandError(`Name ${what} or select it first.`);
  const header = snap.preview?.columns.find((c) => c.column === letter)?.header;
  if (d.r2 <= d.r1) throw new CommandError("There are no data rows under the header.");
  return {
    sheet: d.sheet,
    letter,
    header: header === null || header === undefined || header === "" ? letter : String(header),
    first: d.r1 + 1,
    last: d.r2,
  };
}

/** Every named column, else every selected column, else every numeric column (capped). */
function cols(snap: Snapshot, a: ToolArgs, max = 15): Col[] {
  if (a.columns.length) return a.columns.map((_, i) => col(snap, a, i));
  const sel = selectionBox(snap);
  if (sel && sel.sheet === snap.preview?.sheet && sel.c2 > sel.c1)
    return Array.from({ length: Math.min(max, sel.c2 - sel.c1 + 1) }, (_, i) =>
      col(snap, { ...a, columns: [numToCol(sel.c1 + i)] }, 0),
    );
  const numeric = (snap.preview?.columns ?? []).filter((c) =>
    /number|currency|percent/i.test(c.type),
  );
  if (!numeric.length) throw new CommandError("Select the numeric columns, or name them.");
  return numeric.slice(0, max).map((c) => col(snap, { ...a, columns: [c.column] }, 0));
}

const abs = (c: Col, external = false) =>
  `${external ? `${sheetRef(c.sheet)}!` : ""}$${c.letter}$${c.first}:$${c.letter}$${c.last}`;
const cellRef = (sheet: string, cell: string) => `${sheetRef(sheet)}!${cell}`;

/** The first empty column right of the data, for a new calculated column. */
function nextColumn(snap: Snapshot): { letter: string; headerRow: number; sheet: string } {
  const d = dataBox(snap);
  return { letter: numToCol(d.c2 + 1), headerRow: d.r1, sheet: d.sheet };
}

/** A sheet name that doesn't clash with the workbook's sheets. */
export function freeSheetName(snap: Snapshot, wanted: string): string {
  const taken = new Set((snap.sheets ?? []).map((s) => s.name.toLowerCase()));
  const base = wanted.slice(0, 28);
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
  return name;
}

/** Header + formula column right of the data; `f(row)` gives the formula for the first row. */
function formulaColumn(
  snap: Snapshot,
  header: string,
  startRow: number,
  lastRow: number,
  formula: string,
  format?: Record<string, unknown>,
): PlanDraft["steps"] {
  const n = nextColumn(snap);
  const range = cellRef(n.sheet, `${n.letter}${startRow}:${n.letter}${lastRow}`);
  const steps = [
    step("write.values", {
      range: cellRef(n.sheet, `${n.letter}${n.headerRow}`),
      values: [[header]],
    }),
    step("write.formula", { range, formula }),
  ];
  if (format) steps.push(step("format.numberFormat", { range, ...format }));
  steps.push(
    step("format.font", { range: cellRef(n.sheet, `${n.letter}${n.headerRow}`), bold: true }),
  );
  return steps;
}

function activeCell(snap: Snapshot): string {
  const sel = snap.selection ? parseBox(snap.selection) : null;
  if (!sel) throw new CommandError("Select a cell first.");
  return cellRef(sel.sheet, `${numToCol(sel.c1)}${sel.r1}`);
}

const NUM = /-?\d[\d,]*(?:\.\d+)?/g;
function numbersIn(raw: string): number[] {
  return [...raw.matchAll(NUM)].map((m) => Number(m[0].replace(/,/g, "")));
}
function percentIn(raw: string): number | undefined {
  const m = /(-?\d+(?:\.\d+)?)\s*%/.exec(raw);
  return m ? Number(m[1]) / 100 : undefined;
}

const ANNUAL: Record<string, number> = {
  daily: 252,
  weekly: 52,
  monthly: 12,
  quarterly: 4,
  annual: 1,
  yearly: 1,
};
function periodsPerYear(raw: string): number {
  const m = /\b(daily|weekly|monthly|quarterly|annual|yearly)\b/i.exec(raw);
  return m ? (ANNUAL[m[1]!.toLowerCase()] ?? 252) : 252;
}

function numberFormat(
  id: string,
  name: string,
  preset: string,
  aliases: string[],
  icon: string,
  description: string,
): BuiltinTool {
  return {
    id,
    name,
    category: "finance",
    icon,
    aliases,
    usage: `${aliases[0]} [column]`,
    description,
    accepts: { columns: 6 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range =
          a.columns.length || !snap.selection ? colsRange(snap, a) : selectionOrData(snap);
        return plan(`${name} format on ${range}`, step("format.numberFormat", { range, preset }));
      },
    },
  };
}

function colsRange(snap: Snapshot, a: ToolArgs): string {
  const cs = a.columns.length ? a.columns.map((_, i) => col(snap, a, i)) : [col(snap, a)];
  const letters = cs.map((c) => colToNum(c.letter)).sort((x, y) => x - y);
  const c0 = cs[0] as Col;
  return cellRef(
    c0.sheet,
    `${numToCol(letters[0] as number)}${c0.first}:${numToCol(letters[letters.length - 1] as number)}${c0.last}`,
  );
}

export const FINANCE_TOOLS: BuiltinTool[] = [
  // ---------- Finance & models: hygiene ----------
  {
    id: "color-code",
    name: "Colour-code Inputs",
    category: "finance",
    icon: "palette",
    aliases: ["colour code", "color code", "colour-code", "color-code", "blue inputs"],
    usage: "colour code",
    description:
      "Banker's convention: typed numbers blue, formulas black, links to other sheets green.",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = selectionOrData(snap);
        return plan(
          `Colour-code inputs and formulas in ${range}`,
          step("format.colorCode", { range }),
        );
      },
    },
  },
  {
    id: "model-audit",
    name: "Model Audit",
    category: "finance",
    icon: "shield-check",
    aliases: ["model audit", "audit model", "audit", "find hardcodes", "hardcodes", "check model"],
    usage: "audit [this sheet]",
    description:
      "Hard-coded numbers inside formulas, formulas that break the pattern, circular references, errors.",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const sheet = /\b(this|sheet)\b/i.test(a.raw) ? snap.activeSheet : undefined;
        return plan(
          `Audit ${sheet ? sheet : "the workbook"} for hard-codes, inconsistent formulas and circular references`,
          step("audit.model", sheet ? { sheet } : {}),
        );
      },
    },
  },
  {
    id: "trace",
    name: "Trace Precedents & Dependents",
    category: "finance",
    icon: "git-fork",
    aliases: [
      "trace precedents",
      "trace dependents",
      "trace",
      "precedents",
      "dependents",
      "where is this used",
    ],
    usage: "trace (on the selected cell)",
    description:
      "Every cell the selected formula uses and every cell that uses it, across sheets, with arrows.",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = activeCell(snap);
        return plan(`Trace ${range}`, step("audit.trace", { range, arrows: true }));
      },
    },
  },
  {
    id: "iferror",
    name: "Wrap in IFERROR",
    category: "finance",
    icon: "shield",
    aliases: ["wrap iferror", "iferror", "hide errors"],
    usage: "iferror [fallback]",
    description: "Wrap every formula in the selection in IFERROR (blank, or the value you give).",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = selectionOrData(snap);
        const raw = a.raw.trim();
        const fallback = raw === "" ? undefined : Number.isFinite(Number(raw)) ? Number(raw) : raw;
        return plan(
          `Wrap formulas in ${range} with IFERROR`,
          step("formula.wrap", {
            range,
            fn: "iferror",
            ...(fallback !== undefined ? { fallback } : {}),
          }),
        );
      },
    },
  },
  {
    id: "round-formulas",
    name: "Round Formulas",
    category: "finance",
    icon: "circle-dot",
    aliases: ["round formulas", "wrap round", "round to"],
    usage: "round to 2",
    description: "Wrap every formula in ROUND(…, n) so totals tie out to what's displayed.",
    accepts: { number: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = selectionOrData(snap);
        const digits = a.number ?? 2;
        return plan(
          `Round formulas in ${range} to ${digits} dp`,
          step("formula.wrap", { range, fn: "round", digits }),
        );
      },
    },
  },
  {
    id: "anchor",
    name: "Lock References ($)",
    category: "finance",
    icon: "lock",
    aliases: [
      "make absolute",
      "lock references",
      "absolute references",
      "anchor",
      "make relative",
      "relative references",
      "f4",
    ],
    usage: "make absolute · make relative · anchor rows · anchor columns",
    description: "F4 for the whole selection: $A$1, A1, A$1 or $A1 in every formula.",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = selectionOrData(snap);
        const t = `${a.alias ?? ""} ${a.raw}`.toLowerCase();
        const mode = /relative/.test(t)
          ? "relative"
          : /\brows?\b/.test(t)
            ? "row"
            : /\bcol(umn)?s?\b/.test(t)
              ? "column"
              : "absolute";
        return plan(`Make references ${mode} in ${range}`, step("formula.anchor", { range, mode }));
      },
    },
  },
  {
    id: "flip-sign",
    name: "Flip Sign",
    category: "finance",
    icon: "diff",
    aliases: ["flip sign", "flip signs", "negate", "reverse sign"],
    usage: "flip sign [column]",
    description: "Multiply typed numbers by −1 (formulas are left alone).",
    accepts: { columns: 6 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = a.columns.length ? colsRange(snap, a) : selectionOrData(snap);
        return plan(
          `Flip the sign of numbers in ${range}`,
          step("write.scale", { range, operation: "negate" }),
        );
      },
    },
  },
  {
    id: "scale",
    name: "Scale Numbers",
    category: "finance",
    icon: "scaling",
    aliases: [
      "divide by",
      "multiply by",
      "scale by",
      "convert to thousands",
      "convert to millions",
    ],
    usage: "divide by 1000 · multiply by 100 · convert to millions",
    description:
      "Paste-Special arithmetic on typed numbers. Changes the values (use Show in Thousands to only change the display).",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = selectionOrData(snap);
        const t = `${a.alias ?? ""} ${a.raw}`.toLowerCase();
        const value = /thousand/.test(t)
          ? 1000
          : /million/.test(t)
            ? 1e6
            : /billion/.test(t)
              ? 1e9
              : numbersIn(a.raw)[0];
        if (value === undefined || !Number.isFinite(value))
          throw new CommandError("Say the number, e.g. “divide by 1000”.");
        const operation = /multiply|times/.test(t) ? "multiply" : "divide";
        return plan(
          `${operation === "divide" ? "Divide" : "Multiply"} numbers in ${range} by ${value}`,
          step("write.scale", { range, operation, value }),
        );
      },
    },
  },
  numberFormat(
    "fmt-financial",
    "Financial",
    "financial",
    ["financial format", "format financial", "brackets for negatives", "parentheses negatives"],
    "banknote",
    "1,234 and (1,234): negatives in brackets, a dash for zero.",
  ),
  numberFormat(
    "fmt-thousands",
    "Show in Thousands",
    "thousands",
    ["show in thousands", "in thousands", "format thousands"],
    "scale",
    "Display numbers in thousands (values don't change).",
  ),
  numberFormat(
    "fmt-millions",
    "Show in Millions",
    "millions",
    ["show in millions", "in millions", "format millions"],
    "scale",
    "Display numbers in millions (values don't change).",
  ),
  numberFormat(
    "fmt-multiple",
    "Multiple (x)",
    "multiple",
    ["format multiple", "show as multiple", "multiples"],
    "x",
    "8.5x, for EV/EBITDA and other multiples.",
  ),
  numberFormat(
    "fmt-bps",
    "Basis Points",
    "bps",
    ["format bps", "basis points", "bps"],
    "percent",
    "Show numbers as 25 bps.",
  ),
  {
    id: "names-from-headers",
    name: "Named Ranges from Headers",
    category: "finance",
    icon: "tag",
    aliases: ["create names", "names from headers", "named ranges"],
    usage: "create names",
    description: "One named range per column, named after its header.",
    action: {
      kind: "plan",
      build: (snap) => {
        const d = dataBox(snap);
        const range = cellRef(d.sheet, `${numToCol(d.c1)}${d.r1}:${numToCol(d.c2)}${d.r2}`);
        return plan(
          `Create named ranges from the headers of ${range}`,
          step("names.fromHeaders", { range }),
        );
      },
    },
  },
  {
    id: "contents",
    name: "Contents Sheet",
    category: "finance",
    icon: "list",
    aliases: ["table of contents", "contents sheet", "toc", "index of sheets"],
    usage: "toc",
    description: "A Contents sheet at the front linking to every sheet.",
    action: {
      kind: "plan",
      build: () => plan("Add a Contents sheet with links", step("workbook.contents", {})),
    },
  },
  {
    id: "refresh-all",
    name: "Refresh All",
    category: "finance",
    icon: "refresh-cw",
    aliases: ["refresh all", "refresh data", "refresh pivots", "refresh"],
    usage: "refresh",
    description: "Refresh every query, connection and pivot table, then recalculate.",
    action: {
      kind: "plan",
      build: () => plan("Refresh all data and pivots", step("workbook.refreshAll", {})),
    },
  },
  {
    id: "scheduled-refresh",
    name: "Scheduled Refresh",
    category: "finance",
    icon: "timer",
    aliases: [
      "refresh every",
      "auto refresh",
      "schedule refresh",
      "stop refreshing",
      "stop auto refresh",
    ],
    usage: "refresh every 15 minutes · stop refreshing",
    description:
      "Refresh all data on a timer while Smart Dock is running (stops when you say so or quit).",
    accepts: { number: true, text: true },
    action: { kind: "scheduleRefresh" },
  },
  {
    id: "unpivot",
    name: "Unpivot (Wide → Long)",
    category: "finance",
    icon: "rows-3",
    aliases: ["unpivot", "wide to long", "melt"],
    usage: "unpivot [number of id columns]",
    description:
      "Months (or any headers) across the top become rows: one row per value, on a new sheet.",
    accepts: { number: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = selectionOrData(snap);
        // Default: keep the leading text/date columns as ids.
        const lead = (snap.preview?.columns ?? []).findIndex((c) =>
          /number|currency|percent/i.test(c.type),
        );
        const idColumns = a.number ?? Math.max(1, lead);
        return plan(
          `Unpivot ${range}, keeping ${idColumns} id column${idColumns > 1 ? "s" : ""}`,
          step("structure.unpivot", { range, idColumns }),
        );
      },
    },
  },
  {
    id: "goal-seek",
    name: "Goal Seek",
    category: "finance",
    icon: "crosshair",
    aliases: ["goal seek", "breakeven", "break even"],
    usage: "goal seek B20 to 0 by B4",
    description: "Change an input until a formula hits a target.",
    accepts: { text: true },
    action: {
      kind: "ai",
      prompt: (snap, a) => {
        const m =
          /([A-Z]{1,3}\$?\d+)\s+(?:to|=)\s+(-?[\d.,]+)\s+(?:by|changing)\s+([A-Z]{1,3}\$?\d+)/i.exec(
            a.raw,
          );
        const sheet = snap.activeSheet ?? "";
        return m
          ? `Use analysis.goalSeek with set ${sheetRef(sheet)}!${m[1]?.toUpperCase()}, to ${m[2]?.replace(/,/g, "")}, by ${sheetRef(sheet)}!${m[3]?.toUpperCase()}.`
          : `Goal seek: ${a.raw || "find the input that makes the selected formula reach the target"}. Use analysis.goalSeek; ask which cell to change and the target if unclear.`;
      },
    },
  },
  {
    id: "sensitivity",
    name: "Sensitivity Table",
    category: "finance",
    icon: "grid-3x3",
    aliases: ["sensitivity table", "sensitivity", "data table", "what if table"],
    usage: "sensitivity of <output> to <input> and <input>",
    description:
      "One- or two-variable What-If data table around an output (e.g. NPV vs WACC and growth).",
    accepts: { text: true },
    action: {
      kind: "ai",
      prompt: (snap, a) =>
        `Build a sensitivity table with analysis.dataTable: ${a.raw || "for the selected output cell"}. Use 5–7 values centred on each input's current value (read it from the workbook), place the table in an empty block on the same sheet as the inputs (Excel requires that), then format the body like the output cell.${snap.selection ? ` The selection is ${snap.selection}.` : ""}`,
    },
  },
  {
    id: "npv-irr",
    name: "NPV / IRR / XIRR",
    category: "finance",
    icon: "trending-up",
    aliases: ["xirr", "xnpv", "irr", "npv"],
    usage:
      "irr [cash flows] · xirr [cash flows] [dates] · npv 8% [cash flows] · xnpv 8% [cash flows] [dates]",
    description:
      "Returns or present value of a cash-flow column (first flow at t0), written under it.",
    accepts: { columns: 2, text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const fn = (a.alias ?? "irr").toLowerCase();
        const cf = col(snap, a, 0, "the cash-flow column");
        const dated = fn.startsWith("x");
        const dates = dated ? col(snap, a, 1, "the dates column") : undefined;
        const rate =
          percentIn(a.raw) ?? (numbersIn(a.raw).find((n) => n > 0 && n < 1) as number | undefined);
        if (fn.includes("npv") && rate === undefined)
          throw new CommandError("Give the discount rate, e.g. “npv 8% Cash flow”.");
        const r = abs(cf);
        const formula =
          fn === "irr"
            ? `=IRR(${r})`
            : fn === "xirr"
              ? `=XIRR(${r},${abs(dates as Col)})`
              : fn === "npv"
                ? `=${cf.letter}${cf.first}+NPV(${rate},${cf.letter}${cf.first + 1}:${cf.letter}${cf.last})`
                : `=XNPV(${rate},${r},${abs(dates as Col)})`;
        const at = cf.last + 2;
        return plan(
          `${fn.toUpperCase()} of ${cf.header} in ${cf.letter}${at + 1}`,
          step("write.values", {
            range: cellRef(cf.sheet, `${cf.letter}${at}`),
            values: [
              [fn.toUpperCase() + (rate !== undefined ? ` @ ${(rate * 100).toFixed(2)}%` : "")],
              [formula],
            ],
          }),
          step("format.font", { range: cellRef(cf.sheet, `${cf.letter}${at}`), bold: true }),
          step(
            "format.numberFormat",
            fn.includes("irr")
              ? {
                  range: cellRef(cf.sheet, `${cf.letter}${at + 1}`),
                  preset: "percent",
                  decimals: 2,
                }
              : {
                  range: cellRef(cf.sheet, `${cf.letter}${at + 1}`),
                  preset: "financial",
                  decimals: 0,
                },
          ),
        );
      },
    },
  },
  {
    id: "dcf",
    name: "DCF Builder",
    category: "finance",
    icon: "landmark",
    aliases: ["dcf", "build a dcf", "discounted cash flow"],
    usage: "dcf <what the model should cover>",
    description:
      "The AI lays out a discounted-cash-flow block (FCF, WACC, terminal value, EV) from your data.",
    accepts: { text: true },
    action: {
      kind: "ai",
      prompt: (_s, a) =>
        `Build a discounted cash flow on a new sheet from this workbook's data: ${a.raw || "free cash flow by year"}. Inputs (WACC, terminal growth, tax rate) in a labelled block at the top as typed values, every calculation as a live formula referencing those inputs (no hard-coded numbers in formulas), mid-year convention off, terminal value by Gordon growth, enterprise value = sum of discounted FCF + discounted TV. Format with financial number formats and bold totals.`,
    },
  },
  {
    id: "amortization",
    name: "Loan Amortisation Schedule",
    category: "finance",
    icon: "calendar-range",
    aliases: [
      "amortization schedule",
      "amortisation schedule",
      "amortization",
      "amortisation",
      "loan schedule",
    ],
    usage: "amortization 250000 6.5% 30 years monthly",
    description:
      "A new sheet with the inputs, PMT and a period-by-period schedule, all live formulas.",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const nums = numbersIn(a.raw.replace(/(-?\d+(?:\.\d+)?)\s*%/g, ""));
        const principal = nums.find((n) => n >= 100) ?? 100000;
        const rate = percentIn(a.raw) ?? 0.06;
        const years = nums.find((n) => n > 0 && n <= 50 && n !== principal) ?? 30;
        const ppy = /\b(annual|yearly)\b/i.test(a.raw) ? 1 : /quarter/i.test(a.raw) ? 4 : 12;
        const n = Math.min(Math.round(years * ppy), 1200);
        const sheet = freeSheetName(snap, "Amortisation");
        const s = (cell: string) => cellRef(sheet, cell);
        const last = 8 + n - 1;
        return plan(
          `Amortisation schedule: ${principal.toLocaleString("en-US")} at ${(rate * 100).toFixed(2)}% over ${years} years (${n} payments) on ${sheet}`,
          step("structure.addSheet", { name: sheet }),
          step("write.values", {
            range: s("A1"),
            values: [
              ["Principal", principal],
              ["Annual rate", rate],
              ["Years", years],
              ["Payments per year", ppy],
              ["Payment", "=PMT(B2/B4,B3*B4,-B1)"],
              [null, null],
              ["Period", "Opening balance", "Payment", "Interest", "Principal", "Closing balance"],
            ],
          }),
          step("write.formula", { range: s(`A8:A${last}`), formula: "=ROW()-7" }),
          step("write.formula", { range: s(`B8:B${last}`), formula: "=IF(A8=1,$B$1,F7)" }),
          step("write.formula", {
            range: s(`C8:C${last}`),
            formula: "=MIN($B$5,B8*(1+$B$2/$B$4))",
          }),
          step("write.formula", { range: s(`D8:D${last}`), formula: "=B8*$B$2/$B$4" }),
          step("write.formula", { range: s(`E8:E${last}`), formula: "=C8-D8" }),
          step("write.formula", { range: s(`F8:F${last}`), formula: "=B8-E8" }),
          step("format.font", { range: s("A7:F7"), bold: true }),
          step("format.font", { range: s("B1:B4"), color: "#0000FF" }),
          step("format.numberFormat", { range: s("B2"), preset: "percent", decimals: 2 }),
          step("format.numberFormat", { range: s("B5"), preset: "number", decimals: 2 }),
          step("format.numberFormat", { range: s(`B8:F${last}`), preset: "number", decimals: 2 }),
          step("view.freezePanes", { sheet, mode: "atCell", cell: "A8" }),
          step("format.autofit", { range: s(`A1:F${last}`) }),
        );
      },
    },
  },
  {
    id: "black-scholes",
    name: "Black-Scholes Pricer",
    category: "quant",
    icon: "sigma",
    aliases: ["black scholes", "black-scholes", "option pricer", "price an option"],
    usage: "black scholes",
    description:
      "A new sheet: inputs (S, K, T, r, σ, q) → call, put, d1, d2 and the Greeks, as live formulas.",
    action: {
      kind: "plan",
      build: (snap) => {
        const sheet = freeSheetName(snap, "Option pricer");
        const s = (cell: string) => cellRef(sheet, cell);
        return plan(
          `Black-Scholes pricer on ${sheet}`,
          step("structure.addSheet", { name: sheet }),
          step("write.values", {
            range: s("A1"),
            values: [
              ["Spot (S)", 100],
              ["Strike (K)", 100],
              ["Years to expiry (T)", 1],
              ["Risk-free rate (r)", 0.05],
              ["Volatility (σ)", 0.2],
              ["Dividend yield (q)", 0],
              [null, null],
              ["d1", "=(LN(B1/B2)+(B4-B6+B5^2/2)*B3)/(B5*SQRT(B3))"],
              ["d2", "=B8-B5*SQRT(B3)"],
              ["Call", "=B1*EXP(-B6*B3)*NORM.S.DIST(B8,TRUE)-B2*EXP(-B4*B3)*NORM.S.DIST(B9,TRUE)"],
              ["Put", "=B2*EXP(-B4*B3)*NORM.S.DIST(-B9,TRUE)-B1*EXP(-B6*B3)*NORM.S.DIST(-B8,TRUE)"],
              ["Call delta", "=EXP(-B6*B3)*NORM.S.DIST(B8,TRUE)"],
              ["Put delta", "=-EXP(-B6*B3)*NORM.S.DIST(-B8,TRUE)"],
              ["Gamma", "=EXP(-B6*B3)*NORM.S.DIST(B8,FALSE)/(B1*B5*SQRT(B3))"],
              ["Vega (per 1 vol pt)", "=B1*EXP(-B6*B3)*NORM.S.DIST(B8,FALSE)*SQRT(B3)/100"],
              [
                "Call theta (per day)",
                "=(-B1*EXP(-B6*B3)*NORM.S.DIST(B8,FALSE)*B5/(2*SQRT(B3))-B4*B2*EXP(-B4*B3)*NORM.S.DIST(B9,TRUE)+B6*B1*EXP(-B6*B3)*NORM.S.DIST(B8,TRUE))/365",
              ],
              ["Call rho (per 1%)", "=B2*B3*EXP(-B4*B3)*NORM.S.DIST(B9,TRUE)/100"],
            ],
          }),
          step("format.font", { range: s("B1:B6"), color: "#0000FF" }),
          step("format.numberFormat", { range: s("B4:B6"), preset: "percent", decimals: 2 }),
          step("format.numberFormat", { range: s("B8:B17"), preset: "number", decimals: 4 }),
          step("format.font", { range: s("A10:B11"), bold: true }),
          step("format.autofit", { range: s("A1:B17") }),
        );
      },
    },
  },

  // ---------- Quant & stats ----------
  {
    id: "returns",
    name: "Returns Column",
    category: "quant",
    icon: "trending-up",
    aliases: [
      "log returns",
      "simple returns",
      "returns",
      "pct change",
      "percent change",
      "yoy growth",
      "growth",
    ],
    usage: "returns [price column] · log returns [price column] · growth [column]",
    description:
      "Period-over-period return (or log return) of a price or value column, beside the data.",
    accepts: { columns: 1 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const c = col(snap, a, 0, "the price column");
        if (c.last - c.first < 1) throw new CommandError("Need at least two rows.");
        const log = /log/i.test(a.alias ?? "");
        const L = c.letter;
        const r0 = c.first + 1;
        return plan(
          `${log ? "Log returns" : "Returns"} of ${c.header} beside the data`,
          ...formulaColumn(
            snap,
            `${c.header} ${log ? "log return" : /growth/i.test(a.alias ?? "") ? "growth" : "return"}`,
            r0,
            c.last,
            log
              ? `=IFERROR(LN(${L}${r0}/${L}${r0 - 1}),"")`
              : `=IFERROR(${L}${r0}/${L}${r0 - 1}-1,"")`,
            { preset: "percent", decimals: 2 },
          ),
        );
      },
    },
  },
  {
    id: "rolling",
    name: "Rolling Window",
    category: "quant",
    icon: "activity",
    aliases: [
      "rolling volatility",
      "rolling vol",
      "moving average",
      "rolling average",
      "rolling sum",
      "rolling stdev",
    ],
    usage: "rolling vol 20 [returns column] daily · moving average 50 [column]",
    description:
      "Moving average, rolling sum, rolling stdev or annualised rolling volatility over N rows.",
    accepts: { columns: 1, number: true, text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const c = col(snap, a, 0);
        const n = a.number ?? 20;
        if (n < 2 || c.first + n - 1 > c.last)
          throw new CommandError(`Need more than ${n} rows for a ${n}-row window.`);
        const alias = (a.alias ?? "").toLowerCase();
        const kind = /vol/.test(alias)
          ? "vol"
          : /stdev/.test(alias)
            ? "stdev"
            : /sum/.test(alias)
              ? "sum"
              : "avg";
        const start = c.first + n - 1;
        const win = `${c.letter}${c.first}:${c.letter}${start}`;
        const ppy = periodsPerYear(a.raw);
        const formula =
          kind === "vol"
            ? `=STDEV.S(${win})*SQRT(${ppy})`
            : kind === "stdev"
              ? `=STDEV.S(${win})`
              : kind === "sum"
                ? `=SUM(${win})`
                : `=AVERAGE(${win})`;
        const label = {
          vol: `${n}-period vol (ann.)`,
          stdev: `${n}-period stdev`,
          sum: `${n}-period sum`,
          avg: `${n}-period MA`,
        }[kind];
        return plan(
          `${label} of ${c.header}`,
          ...formulaColumn(
            snap,
            `${c.header} ${label}`,
            start,
            c.last,
            formula,
            kind === "vol" ? { preset: "percent", decimals: 2 } : undefined,
          ),
        );
      },
    },
  },
  {
    id: "drawdown",
    name: "Drawdown",
    category: "quant",
    icon: "trending-down",
    aliases: ["drawdown", "max drawdown"],
    usage: "drawdown [price column]",
    description: "Drawdown from the running peak for every row, plus the maximum drawdown.",
    accepts: { columns: 1 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const c = col(snap, a, 0, "the price column");
        const n = nextColumn(snap);
        const L = c.letter;
        const range = cellRef(n.sheet, `${n.letter}${c.first}:${n.letter}${c.last}`);
        return plan(
          `Drawdown of ${c.header}, max drawdown under it`,
          step("write.values", {
            range: cellRef(n.sheet, `${n.letter}${n.headerRow}`),
            values: [[`${c.header} drawdown`]],
          }),
          step("write.formula", {
            range,
            formula: `=${L}${c.first}/MAX(${L}$${c.first}:${L}${c.first})-1`,
          }),
          step("write.values", {
            range: cellRef(n.sheet, `${n.letter}${c.last + 2}`),
            values: [["Max drawdown"], [`=MIN(${n.letter}${c.first}:${n.letter}${c.last})`]],
          }),
          step("format.numberFormat", {
            range: cellRef(n.sheet, `${n.letter}${c.first}:${n.letter}${c.last + 3}`),
            preset: "percent",
            decimals: 2,
          }),
          step("format.font", { range: cellRef(n.sheet, `${n.letter}${n.headerRow}`), bold: true }),
        );
      },
    },
  },
  {
    id: "zscore",
    name: "Z-Score",
    category: "quant",
    icon: "sigma",
    aliases: ["z score", "zscore", "standardize", "standardise"],
    usage: "z score [column]",
    description: "How many standard deviations each value is from the column mean.",
    accepts: { columns: 1 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const c = col(snap, a, 0);
        const r = abs(c);
        return plan(
          `Z-scores of ${c.header}`,
          ...formulaColumn(
            snap,
            `${c.header} z`,
            c.first,
            c.last,
            `=IFERROR(STANDARDIZE(${c.letter}${c.first},AVERAGE(${r}),STDEV.S(${r})),"")`,
            { preset: "number", decimals: 2 },
          ),
        );
      },
    },
  },
  {
    id: "period-column",
    name: "Period Column",
    category: "quant",
    icon: "calendar",
    aliases: [
      "quarter column",
      "month end",
      "eomonth",
      "year column",
      "fiscal quarter",
      "period column",
    ],
    usage:
      "quarter column [date column] · month end [date column] · fiscal quarter [date column] april",
    description:
      "Quarter, month-end, year or fiscal-quarter label for every date, beside the data.",
    accepts: { columns: 1, text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const c = col(snap, a, 0, "the date column");
        const alias = `${a.alias ?? ""} ${a.raw}`.toLowerCase();
        const D = `${c.letter}${c.first}`;
        const months = [
          "january",
          "february",
          "march",
          "april",
          "may",
          "june",
          "july",
          "august",
          "september",
          "october",
          "november",
          "december",
        ];
        const startMonth = months.findIndex((m) => alias.includes(m.slice(0, 3))) + 1 || 1;
        const [header, formula, format] = /month end|eomonth/.test(alias)
          ? ["Month end", `=IF(${D}="","",EOMONTH(${D},0))`, { preset: "date" }]
          : /year/.test(alias)
            ? ["Year", `=IF(${D}="","",YEAR(${D}))`, undefined]
            : /fiscal/.test(alias)
              ? [
                  `Fiscal quarter (FY starts ${months[startMonth - 1]?.slice(0, 3)})`,
                  `=IF(${D}="","","FY"&(YEAR(${D})+(MONTH(${D})>=${startMonth})*(${startMonth}>1))&" Q"&(INT(MOD(MONTH(${D})-${startMonth},12)/3)+1))`,
                  undefined,
                ]
              : ["Quarter", `=IF(${D}="","",YEAR(${D})&" Q"&ROUNDUP(MONTH(${D})/3,0))`, undefined];
        return plan(
          `${header} for ${c.header}`,
          ...formulaColumn(
            snap,
            header as string,
            c.first,
            c.last,
            formula as string,
            format as Record<string, unknown> | undefined,
          ),
        );
      },
    },
  },
  {
    id: "describe",
    name: "Descriptive Statistics",
    category: "quant",
    icon: "chart-bar",
    aliases: ["descriptive statistics", "describe", "risk stats", "distribution stats"],
    usage: "describe [columns] [daily|monthly]",
    description:
      "Count, mean, median, stdev, min/max, percentiles, skew, kurtosis, annualised mean/vol and Sharpe, as live formulas on a new sheet.",
    accepts: { columns: 15, text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const cs = cols(snap, a);
        const ppy = periodsPerYear(a.raw);
        const sheet = freeSheetName(snap, "Stats");
        const rows: [string, (r: string) => string][] = [
          ["Count", (r) => `=COUNT(${r})`],
          ["Mean", (r) => `=AVERAGE(${r})`],
          ["Median", (r) => `=MEDIAN(${r})`],
          ["Std dev", (r) => `=STDEV.S(${r})`],
          ["Min", (r) => `=MIN(${r})`],
          ["5th percentile", (r) => `=PERCENTILE.INC(${r},0.05)`],
          ["25th percentile", (r) => `=PERCENTILE.INC(${r},0.25)`],
          ["75th percentile", (r) => `=PERCENTILE.INC(${r},0.75)`],
          ["95th percentile", (r) => `=PERCENTILE.INC(${r},0.95)`],
          ["Max", (r) => `=MAX(${r})`],
          ["Skew", (r) => `=SKEW(${r})`],
          ["Excess kurtosis", (r) => `=KURT(${r})`],
          [`Annualised mean (×${ppy})`, (r) => `=AVERAGE(${r})*${ppy}`],
          [`Annualised vol (×√${ppy})`, (r) => `=STDEV.S(${r})*SQRT(${ppy})`],
          ["Sharpe (rf = 0)", (r) => `=IFERROR(AVERAGE(${r})/STDEV.S(${r})*SQRT(${ppy}),"")`],
        ];
        const values: unknown[][] = [["Statistic", ...cs.map((c) => c.header)]];
        for (const [label, f] of rows) values.push([label, ...cs.map((c) => f(abs(c, true)))]);
        const lastCol = numToCol(cs.length + 1);
        return plan(
          `Descriptive statistics for ${cs.map((c) => c.header).join(", ")} on ${sheet}`,
          step("structure.addSheet", { name: sheet }),
          step("write.values", { range: cellRef(sheet, "A1"), values }),
          step("format.font", { range: cellRef(sheet, `A1:${lastCol}1`), bold: true }),
          step("format.numberFormat", {
            range: cellRef(sheet, `B3:${lastCol}${rows.length + 1}`),
            preset: "number",
            decimals: 4,
          }),
          step("format.autofit", { range: cellRef(sheet, `A1:${lastCol}${rows.length + 1}`) }),
        );
      },
    },
  },
  {
    id: "correlation",
    name: "Correlation / Covariance Matrix",
    category: "quant",
    icon: "grid-3x3",
    aliases: ["correlation matrix", "correlation", "covariance matrix", "covariance", "corr"],
    usage: "correlation [columns] · covariance [columns]",
    description:
      "Pairwise CORREL (or COVARIANCE.S) of the numeric columns on a new sheet, colour-scaled.",
    accepts: { columns: 15 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const cs = cols(snap, a);
        if (cs.length < 2) throw new CommandError("Pick at least two numeric columns.");
        const cov = /cov/i.test(a.alias ?? "");
        const sheet = freeSheetName(snap, cov ? "Covariance" : "Correlation");
        const values: unknown[][] = [["", ...cs.map((c) => c.header)]];
        for (const r of cs)
          values.push([
            r.header,
            ...cs.map(
              (c) => `=${cov ? "COVARIANCE.S" : "CORREL"}(${abs(r, true)},${abs(c, true)})`,
            ),
          ]);
        const last = numToCol(cs.length + 1);
        const body = cellRef(sheet, `B2:${last}${cs.length + 1}`);
        return plan(
          `${cov ? "Covariance" : "Correlation"} matrix of ${cs.length} columns on ${sheet}`,
          step("structure.addSheet", { name: sheet }),
          step("write.values", { range: cellRef(sheet, "A1"), values }),
          step("format.font", { range: cellRef(sheet, `A1:${last}1`), bold: true }),
          step("format.font", { range: cellRef(sheet, `A1:A${cs.length + 1}`), bold: true }),
          step("format.numberFormat", { range: body, preset: "number", decimals: cov ? 6 : 2 }),
          ...(cov ? [] : [step("format.conditional", { range: body, rule: "colorScale" })]),
          step("format.autofit", { range: cellRef(sheet, `A1:${last}${cs.length + 1}`) }),
        );
      },
    },
  },
  {
    id: "regression",
    name: "Regression (y on x)",
    category: "quant",
    icon: "chart-scatter",
    aliases: ["regression", "regress", "linear regression", "beta of", "beta"],
    usage: "regression <y column> <x column>",
    description:
      "Slope (beta), intercept (alpha), R², standard error, correlation and t-stat, as live formulas.",
    accepts: { columns: 2 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const y = col(snap, a, 0, "the y column");
        const x = col(snap, a, 1, "the x column");
        const sheet = freeSheetName(snap, "Regression");
        const Y = abs(y, true);
        const X = abs(x, true);
        return plan(
          `Regress ${y.header} on ${x.header} on ${sheet}`,
          step("structure.addSheet", { name: sheet }),
          step("write.values", {
            range: cellRef(sheet, "A1"),
            values: [
              [`${y.header} on ${x.header}`, null],
              ["Observations", `=COUNT(${Y})`],
              ["Slope (beta)", `=SLOPE(${Y},${X})`],
              ["Intercept (alpha)", `=INTERCEPT(${Y},${X})`],
              ["R squared", `=RSQ(${Y},${X})`],
              ["Correlation", `=CORREL(${Y},${X})`],
              ["Std error of estimate", `=STEYX(${Y},${X})`],
              ["Std error of slope", `=B7/SQRT(DEVSQ(${X}))`],
              ["t-stat (slope)", "=B3/B8"],
              ["p-value (two-tailed)", "=T.DIST.2T(ABS(B9),B2-2)"],
            ],
          }),
          step("format.font", { range: cellRef(sheet, "A1"), bold: true }),
          step("format.numberFormat", {
            range: cellRef(sheet, "B3:B10"),
            preset: "number",
            decimals: 4,
          }),
          step("format.autofit", { range: cellRef(sheet, "A1:B10") }),
        );
      },
    },
  },
  {
    id: "histogram",
    name: "Histogram",
    category: "quant",
    icon: "chart-column",
    aliases: ["histogram", "distribution", "frequency"],
    usage: "histogram [column] [bins]",
    description: "Equal-width bins with live COUNTIFS counts and a chart, on a new sheet.",
    accepts: { columns: 1, number: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const c = col(snap, a, 0);
        const bins = Math.min(Math.max(a.number ?? 20, 2), 100);
        const sheet = freeSheetName(snap, `${c.header} histogram`.slice(0, 28));
        const R = abs(c, true);
        const values: unknown[][] = [
          ["Min", `=MIN(${R})`],
          ["Max", `=MAX(${R})`],
          ["Bins", bins],
          ["Width", "=(B2-B1)/B3"],
          [null, null, null],
          ["From", "To", "Count"],
        ];
        for (let i = 0; i < bins; i++) {
          const r = 7 + i;
          values.push([
            i === 0 ? "=$B$1" : `=B${r - 1}`,
            `=A${r}+$B$4`,
            i === bins - 1
              ? `=COUNTIFS(${R},">="&A${r},${R},"<="&B${r})`
              : `=COUNTIFS(${R},">="&A${r},${R},"<"&B${r})`,
          ]);
        }
        const last = 6 + bins;
        return plan(
          `Histogram of ${c.header} (${bins} bins) on ${sheet}`,
          step("structure.addSheet", { name: sheet }),
          step("write.values", { range: cellRef(sheet, "A1"), values }),
          step("format.font", { range: cellRef(sheet, "A6:C6"), bold: true }),
          step("format.numberFormat", {
            range: cellRef(sheet, `A7:B${last}`),
            preset: "number",
            decimals: 4,
          }),
          step("analysis.chart", {
            range: cellRef(sheet, `B6:C${last}`),
            type: "column",
            title: `${c.header} distribution`,
          }),
        );
      },
    },
  },
  {
    id: "monte-carlo",
    name: "Monte Carlo Simulation",
    category: "quant",
    icon: "dices",
    aliases: ["monte carlo", "simulate"],
    usage: "monte carlo <what to simulate>",
    description:
      "The AI builds a simulation sheet with RAND()-driven draws and summary statistics.",
    accepts: { text: true },
    action: {
      kind: "ai",
      prompt: (_s, a) =>
        `Build a Monte Carlo simulation on a new sheet: ${a.raw || "simulate the selected model's output"}. Inputs as typed values at the top; one row per trial (1,000 rows unless asked) using RAND() with NORM.INV/LOGNORM.INV for draws; summary block with mean, stdev, 5th/50th/95th percentiles of the result. Use only functions this Excel version has.`,
    },
  },
];
