/**
 * Router (§5 small-model strategy): pick the tool group(s) a request needs so the planner sees a
 * handful of operations instead of the whole catalogue. Keywords first (instant, free); a quick
 * call to the fast "composer" model only when the words don't say; otherwise every op.
 */
import type { TaskSpec } from "./composer";
import type { Llm } from "./llm";
import { OPS, type OpSpec } from "./ops";

export type ToolGroup =
  | "format"
  | "write"
  | "structure"
  | "data"
  | "analysis"
  | "workbook"
  | "model";

export const GROUPS: Record<ToolGroup, { label: string; ops: readonly string[] }> = {
  format: {
    label:
      "formatting: fonts, fills, number formats, alignment, column widths, conditional formats",
    ops: [
      "format.font",
      "format.fill",
      "format.numberFormat",
      "format.alignment",
      "format.autofit",
      "format.conditional",
      "format.dataBars",
      "format.validation",
    ],
  },
  write: {
    label: "writing values and formulas, totals, calculated columns",
    ops: [
      "write.values",
      "write.formula",
      "write.fillDown",
      "structure.insertColumns",
      "formula.toValues",
    ],
  },
  structure: {
    label: "inserting/deleting rows and columns, sheets, freezing panes, tables",
    ops: [
      "structure.insertColumns",
      "structure.insertRows",
      "structure.deleteRows",
      "structure.addSheet",
      "structure.renameSheet",
      "view.freezePanes",
      "table.create",
      "structure.transpose",
      "structure.appendSheets",
    ],
  },
  data: {
    label:
      "sorting, filtering, removing duplicates, cleaning text, numbers stored as text, dates, leading zeros, splitting/joining columns, case, blank rows, find & replace, merged cells",
    ops: [
      "data.sort",
      "data.autoFilter",
      "clean.trim",
      "clean.dedupe",
      "table.create",
      "clean.textToNumber",
      "clean.normaliseDates",
      "clean.fixLeadingZeros",
      "clean.unmergeFill",
      "clean.split",
      "clean.join",
      "clean.case",
      "clean.removeBlankRows",
      "clean.findReplace",
    ],
  },
  analysis: {
    label: "summaries and statistics, pivot tables, charts, comparing sheets, top/bottom N",
    ops: [
      "analysis.summary",
      "analysis.compare",
      "analysis.pivot",
      "analysis.chart",
      "format.conditional",
      "format.dataBars",
    ],
  },
  workbook: {
    label:
      "health check, performance, external links, hidden sheets/rows, protection, CSV import, combining files, exporting to CSV/PDF",
    ops: [
      "audit.health",
      "workbook.unhide",
      "workbook.protectSheet",
      "data.importCsv",
      "data.combineCsv",
      "structure.appendSheets",
      "export.csv",
      "export.pdf",
      "workbook.refreshAll",
      "workbook.contents",
    ],
  },
  model: {
    label:
      "financial modelling: sensitivity/data tables, goal seek, model audit, tracing precedents, colour-coding inputs, IFERROR/ROUND wrapping, $ anchoring, scaling to thousands/millions, flipping signs, named ranges, unpivot",
    ops: [
      "analysis.dataTable",
      "analysis.goalSeek",
      "audit.model",
      "audit.trace",
      "format.colorCode",
      "formula.wrap",
      "formula.anchor",
      "write.scale",
      "names.fromHeaders",
      "structure.unpivot",
      "write.values",
      "write.formula",
      "format.numberFormat",
    ],
  },
};

const KEYWORDS: Record<ToolGroup, RegExp> = {
  format:
    /\b(bold|italic|underline|font|colou?r|fill|highlight|shade|format(ted|ting)?|currency|dollars?|euros?|percent(age)?|decimals?|thousands? separator|align|cent(er|re)|wrap|autofit|widths?|conditional|red|green|yellow|blue|orange|grey|gray|bigger|larger|smaller|size|show (as|in)|dates?)\b/i,
  write:
    /\b(formulas?|sum|totals?|average|count(if)?|calculate|compute|fill ?down|write|enter|put|xlookup|vlookup|concat(enate)?|multiply|divide|subtract|add up|values?|label|header text|set .* to)\b/i,
  structure:
    /\b(insert|add (a |an )?(new )?(column|row|sheet|tab)|delete|remove (the )?(empty |blank )?rows?|rename|sheets?|tabs?|freeze|unfreeze|pane|tables?|new column)\b/i,
  data: /\b(sort|order by|ascending|descending|a-z|z-a|filters?|dedupe|de-dup|duplicates?|unique|trim|clean|spaces|whitespace|tidy|stored as text|text to numbers?|convert to numbers?|(text|fix|normali[sz]e|convert|clean)( the)? dates|dates? (stored )?as text|leading zeros?|zip codes?|unmerge|merged|split|separate|join|combine columns|upper ?case|lower ?case|proper case|title case|capitali[sz]e|blank rows|empty rows|replace)\b/i,
  analysis:
    /\b(summar(y|ise|ize)|stats|statistics|pivot|chart|graph|plot|compare|differences?|diff|data bars?|top \d+|bottom \d+|top ten|biggest|largest|smallest)\b/i,
  workbook:
    /\b(health|check (the|my) (workbook|file)|performance|slow|external links?|unhide|hidden|protect|unprotect|import|csv|combine (files|csvs?)|folder|append sheets|stack sheets|export|pdf|refresh|contents|index sheet)\b/i,
  model:
    /\b(sensitivity|data table|what[- ]if|goal ?seek|break[- ]?even|audit|hard[- ]?cod(e|ed|es)|inconsistent|circular|precedents?|dependents?|trace|colou?r[- ]code|inputs? (in )?blue|iferror|ifna|round(ing)?|anchor|absolute|relative refs?|in (thousands|millions|billions)|flip (the )?signs?|negate|named ranges?|names from|unpivot|wide to long|melt|npv|irr|xirr|xnpv|wacc|dcf|cagr|returns|volatility|sharpe|drawdown|correlation|covariance|regression|beta|amorti[sz]ation|loan|black[- ]scholes|option price)\b/i,
};

export interface Route {
  groups: ToolGroup[];
  ops: OpSpec[];
  via: "keywords" | "model" | "all";
}

const ALL_GROUPS = Object.keys(GROUPS) as ToolGroup[];

export function opsFor(groups: readonly ToolGroup[]): OpSpec[] {
  if (!groups.length) return [...OPS] as unknown as OpSpec[];
  const names = new Set(groups.flatMap((g) => GROUPS[g].ops));
  return (OPS as unknown as OpSpec[]).filter((o) => names.has(o.op));
}

export function routeByKeywords(text: string): ToolGroup[] {
  return ALL_GROUPS.filter((g) => KEYWORDS[g].test(text));
}

/** Parse "format, data" (or JSON-ish noise) into known group names. */
export function parseGroups(reply: string): ToolGroup[] {
  const t = reply.replace(/<think>[\s\S]*?<\/think>/gi, "").toLowerCase();
  return ALL_GROUPS.filter((g) => new RegExp(`\\b${g}\\b`).test(t));
}

export async function route(
  request: string,
  opts: { spec?: TaskSpec; router?: Llm; onUsage?: (llm: Llm, r: unknown) => void } = {},
): Promise<Route> {
  const text = opts.spec?.goal ?? request;
  const groups = routeByKeywords(text);
  if (groups.length) return { groups, ops: opsFor(groups), via: "keywords" };
  if (opts.router) {
    try {
      const reply = await opts.router.generate({
        instructions:
          "Classify a Microsoft Excel request into one or more operation groups. " +
          `Groups:\n${ALL_GROUPS.map((g) => `- ${g}: ${GROUPS[g].label}`).join("\n")}\n` +
          "Reply with the group names only, comma-separated. Reply 'all' if unsure.",
        prompt: text,
      });
      opts.onUsage?.(opts.router, reply);
      const picked = parseGroups(reply.text);
      if (picked.length) return { groups: picked, ops: opsFor(picked), via: "model" };
    } catch {
      // Routing is an optimisation; fall through to the full catalogue.
    }
  }
  return { groups: [], ops: opsFor([]), via: "all" };
}
