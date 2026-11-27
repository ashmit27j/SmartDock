/**
 * Router (§5 small-model strategy): pick the tool group(s) a request needs so the planner sees a
 * handful of operations instead of the whole catalogue. Keywords first (instant, free); a quick
 * call to the fast "composer" model only when the words don't say; otherwise every op.
 */
import type { TaskSpec } from "./composer";
import type { Llm } from "./llm";
import { OPS, type OpSpec } from "./ops";

export type ToolGroup = "format" | "write" | "structure" | "data";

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
    ],
  },
  write: {
    label: "writing values and formulas, totals, calculated columns",
    ops: ["write.values", "write.formula", "write.fillDown", "structure.insertColumns"],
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
    ],
  },
  data: {
    label: "sorting, filtering, removing duplicates, cleaning text",
    ops: ["data.sort", "data.autoFilter", "clean.trim", "clean.dedupe", "table.create"],
  },
};

const KEYWORDS: Record<ToolGroup, RegExp> = {
  format:
    /\b(bold|italic|underline|font|colou?r|fill|highlight|shade|format(ted|ting)?|currency|dollars?|euros?|percent(age)?|decimals?|thousands? separator|align|cent(er|re)|wrap|autofit|widths?|conditional|red|green|yellow|blue|orange|grey|gray|bigger|larger|smaller|size)\b/i,
  write:
    /\b(formulas?|sum|totals?|average|count(if)?|calculate|compute|fill ?down|write|enter|put|xlookup|vlookup|concat(enate)?|multiply|divide|subtract|add up|values?|label|header text|set .* to)\b/i,
  structure:
    /\b(insert|add (a |an )?(new )?(column|row|sheet|tab)|delete|remove (the )?(empty |blank )?rows?|rename|sheets?|tabs?|freeze|unfreeze|pane|tables?|new column)\b/i,
  data: /\b(sort|order by|ascending|descending|a-z|z-a|filters?|dedupe|de-dup|duplicates?|unique|trim|clean|spaces|whitespace|tidy)\b/i,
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
