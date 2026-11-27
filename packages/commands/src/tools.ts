/**
 * Built-in Tool Library (§7.4). A built-in tool turns the current selection into a short,
 * deterministic plan of bridge operations: no model call, instant and free. Tools that need
 * judgement (explain a formula, build a lookup, pivot from a sentence) hand a focused prompt to
 * the AI instead.
 */
import type { Snapshot } from "@smartdock/agent";
import { FINANCE_TOOLS } from "./finance";
import {
  besideData,
  CommandError,
  columnTarget,
  dataBox,
  headerRowRef,
  selectionBox,
  selectionOrData,
} from "./target";

export type ToolCategory =
  | "clean"
  | "structure"
  | "formulas"
  | "analyse"
  | "format"
  | "workbook"
  | "finance"
  | "quant"
  | "automation";

export const CATEGORY_LABEL: Record<ToolCategory, string> = {
  clean: "Clean",
  structure: "Structure",
  formulas: "Formulas",
  analyse: "Analyse",
  format: "Format",
  workbook: "Workbook",
  finance: "Finance & models",
  quant: "Quant & stats",
  automation: "Automation",
};

/** Words after the command, parsed against the sheet's headers. */
export interface ToolArgs {
  /** Column letters named in the command ("by email" → "C"). */
  columns: string[];
  order?: "asc" | "desc";
  number?: number;
  /** Everything after the command, as typed. */
  raw: string;
  /** The command word that was used ("top" vs "bottom"). */
  alias?: string;
}

export interface PlanDraft {
  summary: string;
  steps: { op: string; args: Record<string, unknown>; why?: string }[];
}

export type ToolAction =
  /** Deterministic plan from the snapshot. */
  | { kind: "plan"; build: (snap: Snapshot, args: ToolArgs) => PlanDraft }
  /** A focused request for the AI planner. */
  | { kind: "ai"; prompt: (snap: Snapshot, args: ToolArgs) => string }
  /** A text answer from the explainer model (no workbook change). */
  | { kind: "explain" }
  | { kind: "checkpoint" }
  | { kind: "macroWriter" }
  | { kind: "runMacro" }
  /** Refresh all data on a timer, or stop it ("refresh every 15", "stop refreshing"). */
  | { kind: "scheduleRefresh" }
  /** Start/stop recording the tools and requests you run into a chain button. */
  | { kind: "record" };

export interface ArgSlots {
  /** How many columns may be named. */
  columns?: number;
  order?: boolean;
  number?: boolean;
  /** Free text is allowed after the command (otherwise unknown words fall through to the AI). */
  text?: boolean;
}

export interface BuiltinTool {
  id: string;
  name: string;
  category: ToolCategory;
  /** Lucide icon name (kebab-case). */
  icon: string;
  /** Command words, most specific first: typing or saying one runs the tool. */
  aliases: string[];
  usage: string;
  description: string;
  accepts?: ArgSlots;
  action: ToolAction;
}

const step = (op: string, args: Record<string, unknown>, why?: string) => ({ op, args, why });
const plan = (summary: string, ...steps: PlanDraft["steps"]): PlanDraft => ({ summary, steps });

function needColumn(args: ToolArgs, snap: Snapshot, withHeader = false): string {
  return columnTarget(snap, args.columns, withHeader);
}

function needText(args: ToolArgs, what: string): string {
  const t = args.raw.trim();
  if (!t) throw new CommandError(`Say ${what}.`);
  return t;
}

const sheetOf = (snap: Snapshot) => {
  if (!snap.preview?.sheet) throw new CommandError("Open a sheet with data first.");
  return snap.preview.sheet;
};

function numberFormatTool(
  id: string,
  name: string,
  preset: string,
  aliases: string[],
  icon: string,
): BuiltinTool {
  return {
    id,
    name,
    category: "format",
    icon,
    aliases,
    usage: `${aliases[0]} [column]`,
    description: `${name} number format on the selection or a named column.`,
    accepts: { columns: 4 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = needColumn(a, snap);
        return plan(`${name} format on ${range}`, step("format.numberFormat", { range, preset }));
      },
    },
  };
}

function caseTool(mode: "upper" | "lower" | "proper" | "sentence", aliases: string[]): BuiltinTool {
  const name = `${mode[0]?.toUpperCase()}${mode.slice(1)} case`;
  return {
    id: `case-${mode}`,
    name,
    category: "clean",
    icon: mode === "upper" ? "case-upper" : mode === "lower" ? "case-lower" : "case-sensitive",
    aliases,
    usage: `${aliases[0]} [column]`,
    description: `Change text to ${mode} case.`,
    accepts: { columns: 4 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = needColumn(a, snap);
        return plan(`${name} in ${range}`, step("clean.case", { range, mode }));
      },
    },
  };
}

const DELIMS: Record<string, string> = {
  comma: ",",
  commas: ",",
  space: "space",
  spaces: "space",
  tab: "tab",
  semicolon: ";",
  dash: "-",
  hyphen: "-",
  slash: "/",
  pipe: "|",
  "new line": "newline",
  newline: "newline",
};

function delimiterFrom(raw: string, fallback: string): string {
  const t = raw
    .replace(/^(by|on|at|with|using)\s+/i, "")
    .trim()
    .toLowerCase();
  if (!t) return fallback;
  if (DELIMS[t]) return DELIMS[t];
  const quoted = /^["'“](.+)["'”]$/.exec(raw.trim().replace(/^(by|on|at|with|using)\s+/i, ""));
  if (quoted?.[1]) return quoted[1];
  if (t.length <= 3) return t;
  throw new CommandError(`Unknown separator “${raw.trim()}”. Try comma, space, tab, dash or "x".`);
}

export const BUILTIN_TOOLS: BuiltinTool[] = [
  // ---------- Clean ----------
  {
    id: "trim",
    name: "Trim & Clean",
    category: "clean",
    icon: "eraser",
    aliases: ["trim and clean", "trim spaces", "trim", "clean spaces", "clean text"],
    usage: "trim [column]",
    description: "Remove extra spaces, non-breaking spaces and invisible characters.",
    accepts: { columns: 4 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = a.columns.length ? needColumn(a, snap) : selectionOrData(snap);
        return plan(`Trim and clean text in ${range}`, step("clean.trim", { range }));
      },
    },
  },
  {
    id: "text-to-number",
    name: "Text → Number",
    category: "clean",
    icon: "hash",
    aliases: [
      "text to numbers",
      "text to number",
      "convert to numbers",
      "convert to number",
      "fix numbers",
    ],
    usage: "text to number [column]",
    description: "Turn numbers stored as text into real numbers. IDs with leading zeros stay text.",
    accepts: { columns: 4 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = a.columns.length ? needColumn(a, snap) : selectionOrData(snap);
        return plan(`Convert text to numbers in ${range}`, step("clean.textToNumber", { range }));
      },
    },
  },
  {
    id: "normalise-dates",
    name: "Normalise Dates",
    category: "clean",
    icon: "calendar-check",
    aliases: ["normalise dates", "normalize dates", "fix dates", "convert dates", "text to dates"],
    usage: "fix dates [column] [dmy|mdy|ymd]",
    description: "Turn text dates (13/02/2024, Feb 3 2024, 20240203) into real dates.",
    accepts: { columns: 4, text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = needColumn(a, snap);
        const order = /\b(dmy|mdy|ymd)\b/i.exec(a.raw)?.[1]?.toLowerCase();
        return plan(
          `Turn text dates into real dates in ${range}`,
          step("clean.normaliseDates", { range, ...(order ? { order } : {}) }),
        );
      },
    },
  },
  {
    id: "leading-zeros",
    name: "Fix Leading Zeros",
    category: "clean",
    icon: "binary",
    aliases: ["fix leading zeros", "leading zeros", "restore zeros", "pad zeros"],
    usage: "leading zeros [column] [digits]",
    description: "Put back the zeros Excel stripped from IDs and zip codes.",
    accepts: { columns: 4, number: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = needColumn(a, snap);
        return plan(
          `Restore leading zeros in ${range}`,
          step("clean.fixLeadingZeros", { range, ...(a.number ? { width: a.number } : {}) }),
        );
      },
    },
  },
  {
    id: "dedupe",
    name: "Remove Duplicates",
    category: "clean",
    icon: "copy-minus",
    aliases: ["remove duplicates", "delete duplicates", "dedupe", "de-dupe", "deduplicate"],
    usage: "dedupe [by column]",
    description: "Remove duplicate rows (by key columns), keeping the first.",
    accepts: { columns: 4 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = selectionOrData(snap);
        return plan(
          `Remove duplicate rows in ${range}`,
          step("clean.dedupe", { range, ...(a.columns.length ? { keys: a.columns } : {}) }),
        );
      },
    },
  },
  {
    id: "unmerge-fill",
    name: "Unmerge & Fill Down",
    category: "clean",
    icon: "table-cells-split",
    aliases: ["unmerge and fill", "unmerge & fill", "unmerge"],
    usage: "unmerge",
    description: "Unmerge cells and repeat the value in every cell, so sorting and filters work.",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = selectionOrData(snap);
        return plan(`Unmerge and fill ${range}`, step("clean.unmergeFill", { range }));
      },
    },
  },
  {
    id: "split",
    name: "Split Column",
    category: "clean",
    icon: "split",
    aliases: ["split column", "split"],
    usage: 'split [column] [by comma|space|tab|"x"]',
    description: "Split one column into several at a separator.",
    accepts: { columns: 1, text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = needColumn(a, snap, true);
        const delimiter = delimiterFrom(stripColumnWords(a.raw, snap), ",");
        return plan(`Split ${range} at "${delimiter}"`, step("clean.split", { range, delimiter }));
      },
    },
  },
  {
    id: "join",
    name: "Join Columns",
    category: "clean",
    icon: "merge",
    aliases: ["join columns", "combine columns", "join"],
    usage: 'join [columns] [with space|comma|"x"]',
    description: "Join the selected columns into one new column.",
    accepts: { columns: 6, text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = a.columns.length ? needColumn(a, snap, true) : selectionOrData(snap);
        const sep = delimiterFrom(stripColumnWords(a.raw, snap), " ");
        const separator = sep === "space" ? " " : sep === "tab" ? "\t" : sep;
        return plan(`Join ${range} into a new column`, step("clean.join", { range, separator }));
      },
    },
  },
  caseTool("upper", ["upper case", "uppercase", "caps"]),
  caseTool("lower", ["lower case", "lowercase"]),
  caseTool("proper", ["proper case", "title case", "capitalise", "capitalize"]),
  caseTool("sentence", ["sentence case"]),
  {
    id: "remove-blank-rows",
    name: "Remove Blank Rows",
    category: "clean",
    icon: "rows-3",
    aliases: ["remove blank rows", "delete blank rows", "remove empty rows", "delete empty rows"],
    usage: "remove blank rows",
    description: "Remove rows that are empty across the data.",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = selectionOrData(snap);
        return plan(`Remove blank rows in ${range}`, step("clean.removeBlankRows", { range }));
      },
    },
  },
  {
    id: "find-replace",
    name: "Find & Replace",
    category: "clean",
    icon: "replace",
    aliases: ["find and replace", "replace"],
    usage: 'replace "old" with "new" [regex]',
    description: "Replace text (or a regular expression) in the selection.",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const m = /^\s*["'“]?(.+?)["'”]?\s+with\s+["'“]?(.*?)["'”]?(\s+regex)?\s*$/i.exec(a.raw);
        if (!m?.[1]) throw new CommandError('Say what to replace, e.g. replace "N/A" with "".');
        const range = selectionOrData(snap);
        return plan(
          `Replace "${m[1]}" with "${m[2] ?? ""}" in ${range}`,
          step("clean.findReplace", {
            range,
            find: m[1],
            replace: m[2] ?? "",
            ...(m[3] ? { regex: true } : {}),
          }),
        );
      },
    },
  },

  // ---------- Structure ----------
  {
    id: "table",
    name: "Convert to Table",
    category: "structure",
    icon: "table-2",
    aliases: ["convert to table", "make table", "make a table", "format as table", "table"],
    usage: "table",
    description: "Turn the data into an Excel table (banded rows, filters, structured references).",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = selectionOrData(snap);
        return plan(`Convert ${range} to a table`, step("table.create", { range }));
      },
    },
  },
  {
    id: "freeze",
    name: "Freeze Headers",
    category: "structure",
    icon: "snowflake",
    aliases: ["freeze headers", "freeze header", "freeze top row", "freeze first row", "freeze"],
    usage: "freeze",
    description: "Keep the header row visible while scrolling.",
    action: {
      kind: "plan",
      build: (snap) => {
        const d = dataBox(snap);
        return plan(
          "Freeze the header row",
          step("view.freezePanes", { sheet: d.sheet, mode: "topRow", rows: d.r1 }),
        );
      },
    },
  },
  {
    id: "unfreeze",
    name: "Unfreeze Panes",
    category: "structure",
    icon: "sun-snow",
    aliases: ["unfreeze panes", "unfreeze"],
    usage: "unfreeze",
    description: "Remove frozen panes.",
    action: {
      kind: "plan",
      build: (snap) =>
        plan("Unfreeze panes", step("view.freezePanes", { sheet: sheetOf(snap), mode: "none" })),
    },
  },
  {
    id: "filters",
    name: "Add Filters",
    category: "structure",
    icon: "funnel",
    aliases: ["add filters", "add filter", "filters", "filter buttons", "autofilter"],
    usage: "filters",
    description: "Filter buttons on the header row.",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = selectionOrData(snap);
        return plan(`Add filters to ${range}`, step("data.autoFilter", { range }));
      },
    },
  },
  {
    id: "sort",
    name: "Sort",
    category: "structure",
    icon: "arrow-down-wide-narrow",
    aliases: ["sort by", "sort", "order by"],
    usage: "sort by column [asc|desc]",
    description: "Sort the data by one to three columns.",
    accepts: { columns: 3, order: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        if (!a.columns.length)
          throw new CommandError("Say which column, e.g. “sort by date desc”.");
        const range = selectionOrData(snap);
        const keys = a.columns.map((column) => ({ column, order: a.order ?? "asc" }));
        return plan(`Sort ${range}`, step("data.sort", { range, keys }));
      },
    },
  },
  {
    id: "insert-formula-column",
    name: "Insert Column with Formula",
    category: "structure",
    icon: "square-function",
    aliases: ["add column", "insert column with formula", "new column"],
    usage: "add column <what it should calculate>",
    description: "Describe a calculated column; the AI writes the formula.",
    accepts: { text: true, columns: 6 },
    action: {
      kind: "ai",
      prompt: (_s, a) =>
        `Insert a new column after the data with a header and a formula filled down for every row: ${needText(a, "what the column should calculate")}`,
    },
  },
  {
    id: "transpose",
    name: "Transpose",
    category: "structure",
    icon: "arrow-left-right",
    aliases: ["transpose"],
    usage: "transpose",
    description: "Copy the selection with rows and columns swapped (as values), beside the data.",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = selectionOrData(snap);
        const destination = besideData(snap);
        return plan(
          `Transpose ${range} to ${destination}`,
          step("structure.transpose", { range, destination }),
        );
      },
    },
  },
  {
    id: "append-sheets",
    name: "Append Sheets",
    category: "structure",
    icon: "layers",
    aliases: ["append sheets", "stack sheets", "combine sheets"],
    usage: "append sheets [Sheet1, Sheet2…]",
    description: "Stack sheets with the same headers into one new sheet.",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const all = (snap.sheets ?? []).map((s) => s.name);
        const named = a.raw
          .split(/,|\band\b/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((n) => all.find((s) => s.toLowerCase() === n.toLowerCase()));
        const sheets = named.length ? named : all;
        if (sheets.some((s) => !s)) throw new CommandError("One of those sheets doesn't exist.");
        if (sheets.length < 2) throw new CommandError("Append needs at least two sheets.");
        return plan(
          `Append ${sheets.join(", ")}`,
          step("structure.appendSheets", { sheets, name: "Appended" }),
        );
      },
    },
  },
  {
    id: "combine-files",
    name: "Combine Files from Folder",
    category: "structure",
    icon: "folder-input",
    aliases: ["combine files", "combine csv files", "combine folder"],
    usage: "combine files <folder path>",
    description: "Stack every CSV in a folder into one sheet, with a Source column.",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (_s, a) => {
        const folder = needText(a, "the folder, e.g. combine files C:\\Reports\\2026");
        return plan(`Combine CSV files in ${folder}`, step("data.combineCsv", { folder }));
      },
    },
  },
  {
    id: "safe-import",
    name: "Safe Import CSV",
    category: "structure",
    icon: "file-down",
    aliases: ["safe import", "import csv", "import"],
    usage: "import <file.csv>",
    description:
      "Import a CSV without losing leading zeros, long IDs or text that looks like dates.",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (_s, a) => {
        const path = needText(a, "the file, e.g. import C:\\Data\\customers.csv").replace(
          /^"|"$/g,
          "",
        );
        return plan(`Import ${path}`, step("data.importCsv", { path }));
      },
    },
  },
  {
    id: "compare-sheets",
    name: "Compare Two Sheets",
    category: "structure",
    icon: "git-compare",
    aliases: ["compare sheets", "compare"],
    usage: "compare Sheet1 Sheet2 [by column]",
    description: "List the differences between two sheets, matching rows by a key column if given.",
    accepts: { text: true, columns: 1 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const sheets = snap.sheets ?? [];
        const lower = a.raw.toLowerCase();
        const named = sheets
          .filter((s) => lower.includes(s.name.toLowerCase()))
          .sort(
            (x, y) => lower.indexOf(x.name.toLowerCase()) - lower.indexOf(y.name.toLowerCase()),
          );
        const pair = named.length >= 2 ? named : sheets.slice(0, 2);
        const [x, y] = pair;
        if (!x || !y) throw new CommandError("Compare needs two sheets.");
        const ref = (s: { name: string; usedRange: string }) =>
          `${/^[A-Za-z_][A-Za-z0-9_.]*$/.test(s.name) ? s.name : `'${s.name.replace(/'/g, "''")}'`}!${s.usedRange}`;
        const keyWord = /\bby\s+(.+)$/i.exec(a.raw)?.[1]?.trim();
        return plan(
          `Compare ${x.name} with ${y.name}`,
          step("analysis.compare", {
            range: ref(x),
            other: ref(y),
            ...(keyWord ? { key: keyWord } : {}),
          }),
        );
      },
    },
  },

  // ---------- Formulas ----------
  {
    id: "explain",
    name: "Explain Formula",
    category: "formulas",
    icon: "message-circle-question-mark",
    aliases: ["explain formula", "explain this formula", "explain"],
    usage: "explain",
    description: "Explain the selected formula in plain words.",
    action: { kind: "explain" },
  },
  {
    id: "fix-errors",
    name: "Fix #Errors",
    category: "formulas",
    icon: "bug",
    aliases: ["fix errors", "fix #errors", "fix error cells"],
    usage: "fix errors",
    description: "Find error cells (#N/A, #DIV/0!…) in the selection and fix their formulas.",
    action: {
      kind: "ai",
      prompt: (snap) =>
        `Fix the formulas that show errors (#N/A, #DIV/0!, #VALUE!, #REF!, #NAME?) in ${selectionOrData(snap)}. Keep the formulas live; wrap with IFERROR only when the error is expected (e.g. a missing lookup).`,
    },
  },
  {
    id: "formula-builder",
    name: "Formula Builder",
    category: "formulas",
    icon: "sigma",
    aliases: ["formula builder", "build formula", "formula"],
    usage: "formula <what to calculate, where>",
    description: "Describe a calculation; the AI writes the formula.",
    accepts: { text: true, columns: 6 },
    action: {
      kind: "ai",
      prompt: (snap, a) => {
        const sel = selectionBox(snap);
        return `Write a formula${sel ? ` in ${snap.selection}` : ""}: ${needText(a, "what to calculate")}`;
      },
    },
  },
  {
    id: "lookup",
    name: "Lookup Builder",
    category: "formulas",
    icon: "search",
    aliases: ["lookup builder", "xlookup", "lookup"],
    usage: "lookup <value> from <sheet> by <key>",
    description: "Pull values from another table with XLOOKUP.",
    accepts: { text: true, columns: 6 },
    action: {
      kind: "ai",
      prompt: (_s, a) =>
        `Add a column that looks up values with XLOOKUP (use INDEX/MATCH if this Excel has no XLOOKUP): ${needText(a, "what to look up and from where")}`,
    },
  },
  {
    id: "to-values",
    name: "Convert to Values",
    category: "formulas",
    icon: "file-digit",
    aliases: ["convert to values", "paste as values", "formulas to values", "to values"],
    usage: "to values",
    description: "Replace the selected formulas with their results.",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = selectionOrData(snap);
        return plan(`Convert formulas to values in ${range}`, step("formula.toValues", { range }));
      },
    },
  },
  {
    id: "rewrite-let",
    name: "Rewrite with LET",
    category: "formulas",
    icon: "braces",
    aliases: ["rewrite with let", "use let"],
    usage: "rewrite with let",
    description: "Rewrite long formulas in the selection with LET so they're readable.",
    action: {
      kind: "ai",
      prompt: (snap) =>
        `Rewrite the formulas in ${selectionOrData(snap)} using LET with clear variable names; results must not change. If this Excel version has no LET, ask instead.`,
    },
  },

  // ---------- Analyse ----------
  {
    id: "summary",
    name: "Quick Summary",
    category: "analyse",
    icon: "clipboard-list",
    aliases: ["quick summary", "summary", "summarise", "summarize", "stats"],
    usage: "summary",
    description: "Count, blanks, distinct, sum, average, min and max per column.",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = selectionOrData(snap);
        return plan(`Summarise ${range}`, step("analysis.summary", { range }));
      },
    },
  },
  {
    id: "pivot",
    name: "Pivot from Sentence",
    category: "analyse",
    icon: "table-properties",
    aliases: ["pivot table", "pivot"],
    usage: "pivot <e.g. total amount by region and month>",
    description: "Describe the pivot you want; the AI builds it on a new sheet.",
    accepts: { text: true, columns: 6 },
    action: {
      kind: "ai",
      prompt: (snap, a) =>
        `Create a PivotTable from ${selectionOrData(snap)}: ${needText(a, "what to pivot, e.g. pivot total amount by region")}`,
    },
  },
  {
    id: "chart",
    name: "Chart from Sentence",
    category: "analyse",
    icon: "chart-column",
    aliases: ["chart", "graph", "plot"],
    usage: "chart [column|bar|line|pie] [what to show]",
    description: "Chart the selection, or describe the chart you want.",
    accepts: { text: true, columns: 6 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const type = /\b(column|bar|line|pie|scatter|area|stacked)\b/i
          .exec(a.raw)?.[1]
          ?.toLowerCase();
        const range = selectionOrData(snap);
        return plan(
          `${type ?? "Column"} chart of ${range}`,
          step("analysis.chart", { range, ...(type ? { type } : {}) }),
        );
      },
    },
  },
  {
    id: "top-n",
    name: "Top / Bottom N",
    category: "analyse",
    icon: "trophy",
    aliases: ["top", "bottom"],
    usage: "top 10 [column] · bottom 5 [column]",
    description: "Highlight the highest (or lowest) values in a column.",
    accepts: { columns: 1, number: true, text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = needColumn(a, snap);
        const rule = a.alias === "bottom" || /^\s*bottom/i.test(a.raw) ? "bottom" : "top";
        const rank = a.number ?? 10;
        const percent = /%|percent/i.test(a.raw);
        return plan(
          `Highlight the ${rule} ${rank}${percent ? "%" : ""} in ${range}`,
          step("format.conditional", {
            range,
            rule,
            rank,
            ...(percent ? { percent } : {}),
            fill: rule === "top" ? "#C6EFCE" : "#FFC7CE",
          }),
        );
      },
    },
  },
  {
    id: "group-subtotal",
    name: "Group & Subtotal",
    category: "analyse",
    icon: "list-tree",
    aliases: ["subtotal", "group and subtotal"],
    usage: "subtotal <value> by <column>",
    description: "Totals per group, as a pivot on a new sheet.",
    accepts: { text: true, columns: 6 },
    action: {
      kind: "ai",
      prompt: (snap, a) =>
        `Create a PivotTable from ${selectionOrData(snap)} with subtotals: ${needText(a, "what to total and by which column")}`,
    },
  },

  // ---------- Format ----------
  {
    id: "format-report",
    name: "Format as Report",
    category: "format",
    icon: "file-chart-column",
    aliases: ["format as report", "make it look nice", "report format"],
    usage: "format as report",
    description: "Bold, shaded header row, frozen and filtered, columns autofit.",
    action: {
      kind: "plan",
      build: (snap) => {
        const d = dataBox(snap);
        const header = headerRowRef(snap);
        return plan(
          "Format the data as a report",
          step("format.font", { range: header, bold: true }),
          step("format.fill", { range: header, color: "#E7F4EC" }),
          step("view.freezePanes", { sheet: d.sheet, mode: "topRow", rows: d.r1 }),
          step("data.autoFilter", { range: selectionOrData(snap) }),
          step("format.autofit", { range: selectionOrData(snap) }),
        );
      },
    },
  },
  {
    id: "bold-headers",
    name: "Bold Headers",
    category: "format",
    icon: "type",
    aliases: ["bold headers", "bold header", "bold header row"],
    usage: "bold headers",
    description: "Bold the header row.",
    action: {
      kind: "plan",
      build: (snap) =>
        plan("Bold the header row", step("format.font", { range: headerRowRef(snap), bold: true })),
    },
  },
  numberFormatTool(
    "currency",
    "Currency",
    "currency",
    ["format currency", "currency", "money"],
    "dollar-sign",
  ),
  numberFormatTool(
    "percent",
    "Percent",
    "percent",
    ["format percent", "percent", "percentage"],
    "percent",
  ),
  numberFormatTool("date-format", "Date", "date", ["format date", "date format"], "calendar"),
  numberFormatTool(
    "number-format",
    "Number",
    "number",
    ["format number", "thousands separator"],
    "binary",
  ),
  {
    id: "highlight-duplicates",
    name: "Highlight Duplicates",
    category: "format",
    icon: "highlighter",
    aliases: ["highlight duplicates", "show duplicates", "find duplicates"],
    usage: "highlight duplicates [column]",
    description: "Colour repeated values.",
    accepts: { columns: 1 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = needColumn(a, snap);
        return plan(
          `Highlight duplicates in ${range}`,
          step("format.conditional", { range, rule: "duplicates", fill: "#FFC7CE" }),
        );
      },
    },
  },
  {
    id: "highlight",
    name: "Conditional Highlight",
    category: "format",
    icon: "paintbrush",
    aliases: ["highlight"],
    usage: "highlight <rule, e.g. amounts over 1000 in red>",
    description: "Describe what to highlight; the AI writes the rule.",
    accepts: { text: true, columns: 6, number: true },
    action: {
      kind: "ai",
      prompt: (_s, a) => `Highlight ${needText(a, "what to highlight")}`,
    },
  },
  {
    id: "data-bars",
    name: "Data Bars",
    category: "format",
    icon: "chart-bar",
    aliases: ["data bars", "databars", "bars"],
    usage: "data bars [column]",
    description: "In-cell bars sized by value.",
    accepts: { columns: 1 },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const range = needColumn(a, snap);
        return plan(`Data bars on ${range}`, step("format.dataBars", { range }));
      },
    },
  },
  {
    id: "dropdown",
    name: "Data Validation Dropdown",
    category: "format",
    icon: "list-check",
    aliases: ["dropdown", "drop down", "drop-down", "validation list"],
    usage: "dropdown Open, Paid, Late",
    description: "A dropdown list on the selected cells.",
    accepts: { text: true },
    action: {
      kind: "plan",
      build: (snap, a) => {
        const list = needText(a, "the choices, e.g. dropdown Open, Paid, Late")
          .split(/,|;|\bor\b/)
          .map((s) => s.trim())
          .filter(Boolean);
        const sel = selectionBox(snap);
        if (!sel) throw new CommandError("Select the cells that should get the dropdown.");
        const range = snap.selection as string;
        return plan(`Dropdown on ${range}`, step("format.validation", { range, list }));
      },
    },
  },
  {
    id: "autofit",
    name: "Autofit",
    category: "format",
    icon: "move-horizontal",
    aliases: ["autofit columns", "autofit", "auto fit", "fit columns"],
    usage: "autofit",
    description: "Fit column widths to their contents.",
    action: {
      kind: "plan",
      build: (snap) => {
        const range = selectionOrData(snap);
        return plan(`Autofit ${range}`, step("format.autofit", { range }));
      },
    },
  },
  {
    id: "banded-rows",
    name: "Banded Rows",
    category: "format",
    icon: "rows-4",
    aliases: ["banded rows", "zebra stripes", "stripes"],
    usage: "banded rows",
    description: "Shade every other row (without converting to a table).",
    action: {
      kind: "plan",
      build: (snap) => {
        const body = selectionOrData(snap);
        return plan(
          "Shade every other row",
          step("format.conditional", {
            range: body,
            rule: "expression",
            formula: "=MOD(ROW(),2)=0",
            fill: "#F2F2F2",
          }),
        );
      },
    },
  },

  // ---------- Workbook ----------
  {
    id: "health",
    name: "Health Check",
    category: "workbook",
    icon: "heart-pulse",
    aliases: ["health check", "check workbook", "health"],
    usage: "health check",
    description:
      "Errors, numbers stored as text, merged cells, hidden sheets, broken names, links.",
    action: {
      kind: "plan",
      build: () => plan("Check the workbook's health", step("audit.health", { focus: "all" })),
    },
  },
  {
    id: "performance",
    name: "Performance Doctor",
    category: "workbook",
    icon: "gauge",
    aliases: ["performance doctor", "performance", "why is it slow", "speed up"],
    usage: "performance",
    description: "Find what slows the workbook: volatile formulas, bloated ranges, rule pile-ups.",
    action: {
      kind: "plan",
      build: () =>
        plan("Look for what slows this workbook", step("audit.health", { focus: "performance" })),
    },
  },
  {
    id: "links",
    name: "List External Links",
    category: "workbook",
    icon: "link",
    aliases: ["external links", "list links", "links"],
    usage: "links",
    description: "Every other workbook this one pulls data from.",
    action: {
      kind: "plan",
      build: () => plan("List external links", step("audit.health", { focus: "links" })),
    },
  },
  {
    id: "unhide",
    name: "Unhide All",
    category: "workbook",
    icon: "eye",
    aliases: ["unhide all", "unhide everything", "unhide", "show hidden"],
    usage: "unhide all",
    description: "Show hidden sheets, rows and columns.",
    action: {
      kind: "plan",
      build: () => plan("Unhide all sheets, rows and columns", step("workbook.unhide", {})),
    },
  },
  {
    id: "protect",
    name: "Protect Sheet",
    category: "workbook",
    icon: "lock",
    aliases: ["protect sheet", "protect", "lock sheet"],
    usage: "protect",
    description: "Protect the active sheet (no password; sorting and filtering still allowed).",
    action: {
      kind: "plan",
      build: (snap) =>
        plan(
          "Protect the sheet",
          step("workbook.protectSheet", { sheet: sheetOf(snap), protect: true }),
        ),
    },
  },
  {
    id: "unprotect",
    name: "Unprotect Sheet",
    category: "workbook",
    icon: "lock-open",
    aliases: ["unprotect sheet", "unprotect", "unlock sheet"],
    usage: "unprotect",
    description: "Remove protection from the active sheet.",
    action: {
      kind: "plan",
      build: (snap) =>
        plan(
          "Unprotect the sheet",
          step("workbook.protectSheet", { sheet: sheetOf(snap), protect: false }),
        ),
    },
  },
  {
    id: "checkpoint",
    name: "Save Checkpoint",
    category: "workbook",
    icon: "save",
    aliases: ["save checkpoint", "checkpoint", "backup"],
    usage: "checkpoint",
    description: "Save a full safety copy of the workbook (the open file is unchanged).",
    action: { kind: "checkpoint" },
  },
  {
    id: "export-csv",
    name: "Export to CSV",
    category: "workbook",
    icon: "file-spreadsheet",
    aliases: ["export csv", "export to csv", "save as csv"],
    usage: "export csv",
    description: "Save the sheet as UTF-8 CSV in Documents\\Smart Dock\\Exports.",
    action: {
      kind: "plan",
      build: (snap) =>
        plan("Export the sheet to CSV", step("export.csv", { sheet: sheetOf(snap) })),
    },
  },
  {
    id: "export-pdf",
    name: "Export to PDF",
    category: "workbook",
    icon: "file-text",
    aliases: ["export pdf", "export to pdf", "save as pdf", "pdf"],
    usage: "export pdf",
    description: "Save the sheet as PDF in Documents\\Smart Dock\\Exports.",
    action: {
      kind: "plan",
      build: (snap) =>
        plan("Export the sheet to PDF", step("export.pdf", { sheet: sheetOf(snap) })),
    },
  },

  ...FINANCE_TOOLS,

  // ---------- Automation ----------
  {
    id: "record-steps",
    name: "Record Steps → Button",
    category: "automation",
    icon: "circle-dot",
    aliases: ["start recording", "record steps", "stop recording"],
    usage: "start recording … stop recording [as <name>]",
    accepts: { text: true },
    description:
      "Run tools and requests as usual; when you stop, they become one chain button you can replay.",
    action: { kind: "record" },
  },
  {
    id: "macro-writer",
    name: "Macro Writer",
    category: "automation",
    icon: "file-code",
    aliases: ["macro writer", "write a macro", "write macro"],
    usage: "write macro <what it should do>",
    description: "Describe a macro; the AI writes the VBA and you review it before it runs.",
    accepts: { text: true },
    action: { kind: "macroWriter" },
  },
  {
    id: "run-macro",
    name: "Run Macro",
    category: "automation",
    icon: "play",
    aliases: ["run macro", "macros"],
    usage: "run macro",
    description: "Pick a macro from your open workbooks or Personal.xlsb and run it.",
    accepts: { text: true },
    action: { kind: "runMacro" },
  },
];

export const TOOL_BY_ID: ReadonlyMap<string, BuiltinTool> = new Map(
  BUILTIN_TOOLS.map((t) => [t.id, t]),
);

/** Drop column phrases from free text so "split Name by space" reads "by space". */
function stripColumnWords(raw: string, snap: Snapshot): string {
  let out = raw;
  for (const c of snap.preview?.columns ?? []) {
    const h = c.header === null || c.header === undefined ? "" : String(c.header);
    if (h)
      out = out.replace(new RegExp(`\\b${h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"), "");
  }
  return out
    .replace(/\b(the|column|col)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}
