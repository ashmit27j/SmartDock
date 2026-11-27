/**
 * Starter toolbar packs (§7.7 step 4): General · Finance · Data Cleaning · Sales Ops. They are
 * ordinary packs, so they go through the same validation and import as a downloaded one.
 */
import { type Library, LibrarySchema, PACK_FORMAT, type Pack, PackSchema } from "./schema";

const raw: Omit<Pack, "format" | "version">[] = [
  {
    name: "General",
    description: "Everyday one-click tools.",
    toolbars: [
      {
        id: "general",
        name: "General",
        buttons: [
          "tool:dedupe",
          "tool:freeze",
          "tool:table",
          "tool:trim",
          "tool:autofit",
          "tool:health",
        ],
        match: [],
      },
    ],
    recipes: [],
  },
  {
    name: "Finance",
    description: "Number formats, totals and month-end tidy-up.",
    toolbars: [
      {
        id: "finance",
        name: "Finance",
        buttons: [
          "tool:currency",
          "tool:percent",
          "add-totals",
          "month-end-tidy",
          "tool:to-values",
          "tool:fix-errors",
        ],
        match: ["*budget*", "*forecast*", "*p&l*", "*finance*"],
      },
    ],
    recipes: [
      {
        id: "add-totals",
        name: "Add totals row",
        icon: "sigma",
        aliases: ["totals"],
        voiceAliases: ["add totals", "add a totals row"],
        params: [],
        version: 1,
        type: "ai",
        body: {
          prompt:
            "Add a Total row directly under the data: SUM for every numeric column, the word Total in the first column, bold.",
        },
      },
      {
        id: "month-end-tidy",
        name: "Month-end tidy",
        icon: "calendar-check",
        aliases: ["tidy"],
        voiceAliases: ["month end tidy", "tidy up"],
        params: [],
        version: 1,
        type: "chain",
        body: {
          steps: ["tool:trim", "tool:text-to-number", "tool:format-report"],
          stopOnError: true,
        },
      },
    ],
  },
  {
    name: "Data Cleaning",
    description: "Fix what CSV exports and copy-paste break.",
    toolbars: [
      {
        id: "cleaning",
        name: "Cleaning",
        buttons: [
          "tool:trim",
          "tool:text-to-number",
          "tool:normalise-dates",
          "tool:leading-zeros",
          "tool:dedupe",
          "tool:remove-blank-rows",
          "clean-everything",
        ],
        match: ["*.csv", "*export*"],
      },
    ],
    recipes: [
      {
        id: "clean-everything",
        name: "Clean everything",
        icon: "sparkles",
        aliases: ["clean all"],
        voiceAliases: ["clean everything", "clean it all"],
        params: [],
        version: 1,
        type: "chain",
        body: {
          steps: ["tool:trim", "tool:text-to-number", "tool:remove-blank-rows"],
          stopOnError: true,
        },
      },
    ],
  },
  {
    name: "Sales Ops",
    description: "Pivots, top performers and quick charts.",
    toolbars: [
      {
        id: "sales",
        name: "Sales Ops",
        buttons: [
          "sales-by",
          "tool:top-n",
          "highlight-above",
          "tool:chart",
          "tool:summary",
          "tool:highlight-duplicates",
        ],
        match: ["*sales*", "*pipeline*", "*crm*"],
      },
    ],
    recipes: [
      {
        id: "sales-by",
        name: "Total by group",
        icon: "table-properties",
        aliases: ["total by"],
        voiceAliases: [],
        params: [
          { name: "value", label: "Value column", source: "ask" },
          { name: "group", label: "Group by", source: "ask" },
        ],
        version: 1,
        type: "ai",
        body: { prompt: "Create a PivotTable of the total {value} by {group} on a new sheet." },
      },
      {
        id: "highlight-above",
        name: "Highlight above…",
        icon: "highlighter",
        aliases: ["above"],
        voiceAliases: [],
        params: [
          { name: "column", label: "Column", source: "ask" },
          { name: "threshold", label: "Threshold", source: "ask" },
        ],
        version: 1,
        type: "ai",
        body: { prompt: "Highlight values in {column} above {threshold} with a light green fill." },
      },
    ],
  },
];

export const STARTER_PACKS: Pack[] = raw.map((p) =>
  PackSchema.parse({ format: PACK_FORMAT, version: 1, ...p }),
);

export function starterPack(name: string): Pack | undefined {
  return STARTER_PACKS.find((p) => p.name.toLowerCase() === name.toLowerCase());
}

/** First-run library: the General toolbar. */
export function defaultLibrary(): Library {
  const general = STARTER_PACKS[0] as Pack;
  return LibrarySchema.parse({
    version: 1,
    recipes: general.recipes,
    toolbars: general.toolbars,
    active: general.toolbars[0]?.id,
  });
}

/** Load a stored library, falling back to the default when it's missing or damaged. */
export function migrateLibrary(raw: unknown): Library {
  const r = LibrarySchema.safeParse(raw);
  if (!r.success) return defaultLibrary();
  const lib = r.data;
  if (!lib.toolbars.some((t) => t.id === lib.active)) lib.active = lib.toolbars[0]?.id ?? "";
  return lib;
}
