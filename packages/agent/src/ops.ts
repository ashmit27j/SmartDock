import { z } from "zod";

/** How much a step can change: drives the risk badge and whether a confirm is required. */
export type Risk = "safe" | "modifies" | "destructive";

export interface OpSpec<S extends z.ZodType = z.ZodType> {
  op: string;
  risk: Risk;
  /** One-line signature + guidance shown to the model. */
  doc: string;
  args: S;
  /** Plan-card label, e.g. "Bold Sheet1!1:1". */
  label: (args: z.infer<S>) => string;
}

const range = z
  .string()
  .min(1)
  .describe("A1 range with sheet, e.g. Sheet1!A1:F200, Sheet1!1:1, Sheet1!C:C, or a table name");
const color = z.string().regex(/^#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/, "use #RRGGBB");
const column = z.string().min(1).describe('column letter ("C") or header name ("Email")');

function spec<S extends z.ZodType>(s: OpSpec<S>): OpSpec<S> {
  return s;
}

export const OPS = [
  spec({
    op: "format.font",
    risk: "safe",
    doc: 'format.font {range, bold?, italic?, underline?, color?:"#RRGGBB", size?}',
    args: z.object({
      range,
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      underline: z.boolean().optional(),
      color: color.optional(),
      size: z.number().min(1).max(409).optional(),
    }),
    label: (a) =>
      `${
        [
          a.bold && "Bold",
          a.italic && "Italic",
          a.underline && "Underline",
          a.color && `Font ${a.color}`,
          a.size && `${a.size}pt`,
        ]
          .filter(Boolean)
          .join(", ") || "Font"
      } ${a.range}`,
  }),
  spec({
    op: "format.fill",
    risk: "safe",
    doc: 'format.fill {range, color:"#RRGGBB"|"none"}',
    args: z.object({ range, color: z.union([color, z.literal("none")]) }),
    label: (a) => (a.color === "none" ? `Remove fill ${a.range}` : `Fill ${a.range} ${a.color}`),
  }),
  spec({
    op: "format.numberFormat",
    risk: "safe",
    doc: 'format.numberFormat {range, preset:"currency"|"accounting"|"number"|"integer"|"percent"|"date"|"datetime"|"text"|"general", decimals?, symbol?} or {range, format:"<Excel format code>"}',
    args: z
      .object({
        range,
        preset: z
          .enum([
            "currency",
            "accounting",
            "number",
            "integer",
            "percent",
            "date",
            "datetime",
            "text",
            "general",
          ])
          .optional(),
        format: z.string().optional(),
        decimals: z.number().int().min(0).max(10).optional(),
        symbol: z.string().max(4).optional(),
      })
      .refine((a) => a.preset || a.format, "give preset or format"),
    label: (a) => `Number format ${a.preset ?? a.format} on ${a.range}`,
  }),
  spec({
    op: "format.alignment",
    risk: "safe",
    doc: 'format.alignment {range, horizontal?:"left"|"center"|"right"|"general", wrap?}',
    args: z.object({
      range,
      horizontal: z.enum(["left", "center", "right", "general"]).optional(),
      wrap: z.boolean().optional(),
    }),
    label: (a) =>
      `Align ${a.horizontal ?? ""}${a.wrap === undefined ? "" : a.wrap ? " + wrap" : " no wrap"} ${a.range}`.replace(
        "  ",
        " ",
      ),
  }),
  spec({
    op: "format.autofit",
    risk: "safe",
    doc: "format.autofit {range?} — autofit column widths (whole used range if omitted)",
    args: z.object({ range: range.optional(), sheet: z.string().optional() }),
    label: (a) => `Autofit columns ${a.range ?? "(used range)"}`,
  }),
  spec({
    op: "format.conditional",
    risk: "safe",
    doc:
      'format.conditional {range, rule:"expression", formula:"=<formula relative to the FIRST cell of range>", fill?, fontColor?, bold?} | ' +
      '{range, rule:"cellValue", operator:"gt"|"ge"|"lt"|"le"|"eq"|"ne"|"between"|"notBetween", value, value2?, fill?} | ' +
      '{range, rule:"duplicates"|"unique"|"blanks", fill?} | {range, rule:"textContains", text, fill?}. ' +
      "To highlight whole rows use the full row range (e.g. A2:H500) and lock columns with $ (=$D2<TODAY()).",
    args: z.object({
      range,
      rule: z.enum(["expression", "cellValue", "duplicates", "unique", "textContains", "blanks"]),
      formula: z.string().optional(),
      operator: z.enum(["gt", "ge", "lt", "le", "eq", "ne", "between", "notBetween"]).optional(),
      value: z.union([z.string(), z.number()]).optional(),
      value2: z.union([z.string(), z.number()]).optional(),
      text: z.string().optional(),
      fill: color.optional(),
      fontColor: color.optional(),
      bold: z.boolean().optional(),
    }),
    label: (a) =>
      `Highlight ${a.range} when ${
        a.rule === "expression"
          ? a.formula
          : a.rule === "cellValue"
            ? `${a.operator} ${a.value}${a.value2 !== undefined ? `…${a.value2}` : ""}`
            : a.rule === "textContains"
              ? `contains "${a.text}"`
              : a.rule
      }`,
  }),
  spec({
    op: "write.values",
    risk: "modifies",
    doc: "write.values {range:<top-left cell>, values:[[row1...],[row2...]]} — entered as if typed",
    args: z.object({
      range,
      values: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))).min(1),
    }),
    label: (a) => `Write ${a.values.length}×${a.values[0]?.length ?? 0} values at ${a.range}`,
  }),
  spec({
    op: "write.formula",
    risk: "modifies",
    doc: 'write.formula {range, formula:"=..."} — same formula in every cell; relative refs adjust per row like fill-down. English function names, comma separators.',
    args: z.object({ range, formula: z.string().min(1) }),
    label: (a) => `Formula ${a.formula} in ${a.range}`,
  }),
  spec({
    op: "write.fillDown",
    risk: "modifies",
    doc: "write.fillDown {range} — copy the first row of range down",
    args: z.object({ range }),
    label: (a) => `Fill down ${a.range}`,
  }),
  spec({
    op: "structure.insertColumns",
    risk: "modifies",
    doc: 'structure.insertColumns {sheet, before:"F", count?, headers?:["Name"], headerRow?}',
    args: z.object({
      sheet: z.string().optional(),
      before: z.string().regex(/^[A-Za-z]{1,3}$/),
      count: z.number().int().min(1).max(100).optional(),
      headers: z.array(z.string()).optional(),
      headerRow: z.number().int().min(1).optional(),
    }),
    label: (a) =>
      `Insert ${a.count ?? 1} column(s) before ${a.before}${a.headers ? ` (${a.headers.join(", ")})` : ""}`,
  }),
  spec({
    op: "structure.insertRows",
    risk: "modifies",
    doc: "structure.insertRows {sheet, before:<row number>, count?}",
    args: z.object({
      sheet: z.string().optional(),
      before: z.number().int().min(1),
      count: z.number().int().min(1).optional(),
    }),
    label: (a) => `Insert ${a.count ?? 1} row(s) before row ${a.before}`,
  }),
  spec({
    op: "structure.deleteRows",
    risk: "destructive",
    doc: 'structure.deleteRows {range:"Sheet1!5:9"} — deletes entire rows',
    args: z.object({ range }),
    label: (a) => `Delete rows ${a.range}`,
  }),
  spec({
    op: "structure.addSheet",
    risk: "modifies",
    doc: "structure.addSheet {name}",
    args: z.object({ name: z.string().min(1).max(31) }),
    label: (a) => `Add sheet "${a.name}"`,
  }),
  spec({
    op: "structure.renameSheet",
    risk: "modifies",
    doc: "structure.renameSheet {sheet, newName}",
    args: z.object({ sheet: z.string().min(1), newName: z.string().min(1).max(31) }),
    label: (a) => `Rename sheet "${a.sheet}" → "${a.newName}"`,
  }),
  spec({
    op: "view.freezePanes",
    risk: "safe",
    doc: 'view.freezePanes {sheet, mode:"topRow"|"firstColumn"|"atCell"|"none", rows?, cell?} — "freeze headers/row 1" = topRow',
    args: z.object({
      sheet: z.string().optional(),
      mode: z.enum(["topRow", "firstColumn", "atCell", "none"]),
      rows: z.number().int().min(1).optional(),
      columns: z.number().int().min(1).optional(),
      cell: z.string().optional(),
    }),
    label: (a) =>
      a.mode === "none"
        ? "Unfreeze panes"
        : `Freeze ${a.mode === "atCell" ? `at ${a.cell}` : a.mode === "topRow" ? `top ${a.rows ?? 1} row(s)` : "first column"}`,
  }),
  spec({
    op: "table.create",
    risk: "safe",
    doc: 'table.create {range, name?, hasHeaders?=true, style?="TableStyleMedium2"}',
    args: z.object({
      range,
      name: z
        .string()
        .regex(/^[A-Za-z_][A-Za-z0-9_.]*$/)
        .optional(),
      hasHeaders: z.boolean().optional(),
      style: z.string().optional(),
    }),
    label: (a) => `Convert ${a.range} to a table${a.name ? ` "${a.name}"` : ""}`,
  }),
  spec({
    op: "data.sort",
    risk: "modifies",
    doc: 'data.sort {range, keys:[{column, order:"asc"|"desc"}], hasHeaders?=true} — up to 3 keys',
    args: z.object({
      range,
      keys: z
        .array(z.object({ column, order: z.enum(["asc", "desc"]).optional() }))
        .min(1)
        .max(3),
      hasHeaders: z.boolean().optional(),
    }),
    label: (a) =>
      `Sort ${a.range} by ${a.keys.map((k) => `${k.column} ${k.order ?? "asc"}`).join(", ")}`,
  }),
  spec({
    op: "data.autoFilter",
    risk: "safe",
    doc: "data.autoFilter {range, on?=true} — filter buttons on the header row",
    args: z.object({ range, on: z.boolean().optional() }),
    label: (a) => `${a.on === false ? "Remove" : "Add"} filters on ${a.range}`,
  }),
  spec({
    op: "clean.trim",
    risk: "modifies",
    doc: "clean.trim {range} — trim spaces, non-breaking spaces and non-printing characters in text cells",
    args: z.object({ range }),
    label: (a) => `Trim & clean text in ${a.range}`,
  }),
  spec({
    op: "clean.dedupe",
    risk: "destructive",
    doc: "clean.dedupe {range, keys?:[column...], hasHeaders?=true} — remove duplicate rows, keeping the first",
    args: z.object({ range, keys: z.array(column).optional(), hasHeaders: z.boolean().optional() }),
    label: (a) =>
      `Remove duplicate rows in ${a.range}${a.keys?.length ? ` by ${a.keys.join(", ")}` : ""}`,
  }),
] as const;

export type OpName = (typeof OPS)[number]["op"];

export const OP_BY_NAME: ReadonlyMap<string, OpSpec> = new Map(
  OPS.map((o) => [o.op, o as unknown as OpSpec]),
);

export function opCatalogue(): string {
  return OPS.map((o) => `- ${o.doc}`).join("\n");
}
