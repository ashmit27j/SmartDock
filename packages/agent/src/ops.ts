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
    doc: 'format.numberFormat {range, preset:"currency"|"accounting"|"number"|"integer"|"percent"|"date"|"datetime"|"text"|"general"|"financial"|"thousands"|"millions"|"billions"|"multiple"|"bps"|"scientific", decimals?, symbol?} or {range, format:"<Excel format code>"} — financial = (negatives), thousands/millions/billions show scaled values without changing them, multiple = 8.5x',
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
            "financial",
            "thousands",
            "millions",
            "billions",
            "multiple",
            "bps",
            "scientific",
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
      '{range, rule:"duplicates"|"unique"|"blanks", fill?} | {range, rule:"textContains", text, fill?} | ' +
      '{range, rule:"top"|"bottom", rank?=10, percent?, fill?} | {range, rule:"colorScale"} (red-white-green heat map). ' +
      "To highlight whole rows use the full row range (e.g. A2:H500) and lock columns with $ (=$D2<TODAY()).",
    args: z.object({
      range,
      rule: z.enum([
        "expression",
        "cellValue",
        "duplicates",
        "unique",
        "textContains",
        "blanks",
        "top",
        "bottom",
        "colorScale",
      ]),
      rank: z.number().int().min(1).max(1000).optional(),
      percent: z.boolean().optional(),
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
              : a.rule === "top" || a.rule === "bottom"
                ? `in the ${a.rule} ${a.rank ?? 10}${a.percent ? "%" : ""}`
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
  // ---------- Phase 5 tool pack ----------
  spec({
    op: "clean.textToNumber",
    risk: "modifies",
    doc: 'clean.textToNumber {range, keepLeadingZeros?=true} — numbers stored as text ("1,234", "$12", "(5)", "7%") become real numbers; IDs with leading zeros and >15 digits stay text',
    args: z.object({ range, keepLeadingZeros: z.boolean().optional() }),
    label: (a) => `Convert text to numbers in ${a.range}`,
  }),
  spec({
    op: "clean.normaliseDates",
    risk: "modifies",
    doc: 'clean.normaliseDates {range, order?:"auto"|"dmy"|"mdy"|"ymd", format?="yyyy-mm-dd"} — text dates become real dates',
    args: z.object({
      range,
      order: z.enum(["auto", "dmy", "mdy", "ymd"]).optional(),
      format: z.string().optional(),
    }),
    label: (a) =>
      `Turn text dates into real dates in ${a.range}${a.order && a.order !== "auto" ? ` (${a.order.toUpperCase()})` : ""}`,
  }),
  spec({
    op: "clean.fixLeadingZeros",
    risk: "modifies",
    doc: "clean.fixLeadingZeros {range, width?} — restore leading zeros on IDs/zip codes (pads to width, keeps them as text)",
    args: z.object({ range, width: z.number().int().min(1).max(30).optional() }),
    label: (a) => `Restore leading zeros in ${a.range}${a.width ? ` (${a.width} digits)` : ""}`,
  }),
  spec({
    op: "clean.unmergeFill",
    risk: "modifies",
    doc: "clean.unmergeFill {range} — unmerge cells and fill every cell with the merged value",
    args: z.object({ range }),
    label: (a) => `Unmerge and fill ${a.range}`,
  }),
  spec({
    op: "clean.split",
    risk: "modifies",
    doc: 'clean.split {range:<one column>, delimiter?:","|"space"|"tab"|";"|"<text>", maxParts?, hasHeaders?=true} — split into new columns inserted to the right',
    args: z.object({
      range,
      delimiter: z.string().min(1).optional(),
      maxParts: z.number().int().min(2).max(50).optional(),
      hasHeaders: z.boolean().optional(),
    }),
    label: (a) => `Split ${a.range} by "${a.delimiter ?? ","}"`,
  }),
  spec({
    op: "clean.join",
    risk: "modifies",
    doc: 'clean.join {range:<columns to join>, separator?=" ", header?, hasHeaders?=true} — joined text goes in a new column inserted to the right',
    args: z.object({
      range,
      separator: z.string().optional(),
      header: z.string().optional(),
      hasHeaders: z.boolean().optional(),
    }),
    label: (a) => `Join ${a.range} with "${a.separator ?? " "}" into a new column`,
  }),
  spec({
    op: "clean.case",
    risk: "modifies",
    doc: 'clean.case {range, mode:"upper"|"lower"|"proper"|"sentence"}',
    args: z.object({ range, mode: z.enum(["upper", "lower", "proper", "sentence"]) }),
    label: (a) => `${a.mode[0]?.toUpperCase()}${a.mode.slice(1)} case in ${a.range}`,
  }),
  spec({
    op: "clean.removeBlankRows",
    risk: "destructive",
    doc: "clean.removeBlankRows {range} — remove rows that are blank across the whole range (cells below move up)",
    args: z.object({ range }),
    label: (a) => `Remove blank rows in ${a.range}`,
  }),
  spec({
    op: "clean.findReplace",
    risk: "modifies",
    doc: "clean.findReplace {range, find, replace?, regex?, matchCase?, wholeCell?} — in text cells only",
    args: z.object({
      range,
      find: z.string().min(1),
      replace: z.string().optional(),
      regex: z.boolean().optional(),
      matchCase: z.boolean().optional(),
      wholeCell: z.boolean().optional(),
    }),
    label: (a) => `Replace "${a.find}" with "${a.replace ?? ""}" in ${a.range}`,
  }),
  spec({
    op: "formula.toValues",
    risk: "modifies",
    doc: "formula.toValues {range} — replace formulas with their current values",
    args: z.object({ range }),
    label: (a) => `Convert formulas to values in ${a.range}`,
  }),
  spec({
    op: "structure.transpose",
    risk: "modifies",
    doc: "structure.transpose {range, destination:<top-left cell, e.g. Sheet2!A1>} — rows ↔ columns, as values",
    args: z.object({ range, destination: range }),
    label: (a) => `Transpose ${a.range} to ${a.destination}`,
  }),
  spec({
    op: "analysis.summary",
    risk: "safe",
    doc: "analysis.summary {range, hasHeaders?=true} — read-only stats per column (count, blanks, distinct, sum, average, min, max)",
    args: z.object({ range, hasHeaders: z.boolean().optional() }),
    label: (a) => `Summarise ${a.range}`,
  }),
  spec({
    op: "analysis.compare",
    risk: "safe",
    doc: "analysis.compare {range, other, key?:<column>, hasHeaders?=true} — read-only list of differences between two ranges/sheets; with key, rows are matched by that column",
    args: z.object({
      range,
      other: range,
      key: column.optional(),
      hasHeaders: z.boolean().optional(),
    }),
    label: (a) => `Compare ${a.range} with ${a.other}${a.key ? ` by ${a.key}` : ""}`,
  }),
  spec({
    op: "audit.health",
    risk: "safe",
    doc: 'audit.health {focus?:"all"|"performance"|"links"} — read-only workbook check: errors, numbers stored as text, merged cells, hidden sheets, external links, volatile formulas, bloated used ranges',
    args: z.object({ focus: z.enum(["all", "performance", "links"]).optional() }),
    label: (a) =>
      a.focus === "performance"
        ? "Performance check"
        : a.focus === "links"
          ? "List external links"
          : "Workbook health check",
  }),
  spec({
    op: "analysis.pivot",
    risk: "modifies",
    doc: 'analysis.pivot {range:<data with headers>, rows?:[column], columns?:[column], values:[{column, fn:"sum"|"count"|"average"|"max"|"min"}], sheet?} — PivotTable on a new sheet',
    args: z.object({
      range,
      rows: z.array(column).optional(),
      columns: z.array(column).optional(),
      values: z
        .array(
          z.object({ column, fn: z.enum(["sum", "count", "average", "max", "min"]).optional() }),
        )
        .min(1),
      sheet: z.string().min(1).max(31).optional(),
    }),
    label: (a) =>
      `Pivot: ${a.values.map((v) => `${v.fn ?? "sum"} of ${v.column}`).join(", ")}${a.rows?.length ? ` by ${a.rows.join(", ")}` : ""}${a.columns?.length ? ` across ${a.columns.join(", ")}` : ""}`,
  }),
  spec({
    op: "analysis.chart",
    risk: "safe",
    doc: 'analysis.chart {range:<labels + series, headers in row 1>, type?:"column"|"bar"|"line"|"pie"|"scatter"|"area"|"stacked", title?} — chart placed beside the data',
    args: z.object({
      range,
      type: z.enum(["column", "bar", "line", "pie", "scatter", "area", "stacked"]).optional(),
      title: z.string().optional(),
    }),
    label: (a) => `${a.type ?? "Column"} chart of ${a.range}${a.title ? ` "${a.title}"` : ""}`,
  }),
  spec({
    op: "format.dataBars",
    risk: "safe",
    doc: 'format.dataBars {range, color?:"#RRGGBB"}',
    args: z.object({ range, color: color.optional() }),
    label: (a) => `Data bars on ${a.range}`,
  }),
  spec({
    op: "format.validation",
    risk: "safe",
    doc: 'format.validation {range, list?:["Open","Paid"], source?:"=Lists!A1:A5", allowBlank?=true} — dropdown list',
    args: z
      .object({
        range,
        list: z.array(z.string()).min(1).optional(),
        source: z.string().optional(),
        allowBlank: z.boolean().optional(),
      })
      .refine((a) => a.list || a.source, "give list or source"),
    label: (a) =>
      `Dropdown on ${a.range}: ${a.list ? a.list.slice(0, 4).join(", ") + (a.list.length > 4 ? "…" : "") : a.source}`,
  }),
  spec({
    op: "data.importCsv",
    risk: "modifies",
    doc: "data.importCsv {path, sheet?, delimiter?, hasHeaders?=true} — Safe Import to a new sheet: IDs, leading zeros and long numbers stay exact",
    args: z.object({
      path: z.string().min(1),
      sheet: z.string().min(1).max(31).optional(),
      delimiter: z.string().optional(),
      hasHeaders: z.boolean().optional(),
    }),
    label: (a) => `Import ${a.path.split(/[\\/]/).pop()} safely`,
  }),
  spec({
    op: "data.combineCsv",
    risk: "modifies",
    doc: 'data.combineCsv {folder, pattern?="*.csv", sheet?} — stack every CSV in a folder into one new sheet with a Source column',
    args: z.object({
      folder: z.string().min(1),
      pattern: z.string().optional(),
      sheet: z.string().min(1).max(31).optional(),
    }),
    label: (a) => `Combine ${a.pattern ?? "*.csv"} from ${a.folder}`,
  }),
  spec({
    op: "structure.appendSheets",
    risk: "modifies",
    doc: "structure.appendSheets {sheets:[name, name, ...], name?} — stack sheets (columns matched by header) into a new sheet",
    args: z.object({
      sheets: z.array(z.string().min(1)).min(2),
      name: z.string().max(31).optional(),
    }),
    label: (a) => `Append sheets ${a.sheets.join(", ")}`,
  }),
  spec({
    op: "workbook.unhide",
    risk: "safe",
    doc: "workbook.unhide {sheets?=true, rows?=true, columns?=true, sheet?} — show hidden sheets, rows and columns",
    args: z.object({
      sheets: z.boolean().optional(),
      rows: z.boolean().optional(),
      columns: z.boolean().optional(),
      sheet: z.string().optional(),
    }),
    label: (a) => `Unhide ${a.sheet ? `in ${a.sheet}` : "everything"}`,
  }),
  spec({
    op: "workbook.protectSheet",
    risk: "safe",
    doc: "workbook.protectSheet {sheet, protect:true|false} — no password",
    args: z.object({ sheet: z.string().optional(), protect: z.boolean() }),
    label: (a) => `${a.protect ? "Protect" : "Unprotect"} sheet ${a.sheet ?? "(active)"}`,
  }),
  spec({
    op: "export.csv",
    risk: "safe",
    doc: "export.csv {sheet?, range?, path?} — save as UTF-8 CSV (default: Documents\\Smart Dock\\Exports)",
    args: z.object({
      sheet: z.string().optional(),
      range: range.optional(),
      path: z.string().optional(),
    }),
    label: (a) => `Export ${a.range ?? a.sheet ?? "sheet"} to CSV`,
  }),
  spec({
    op: "export.pdf",
    risk: "safe",
    doc: "export.pdf {sheet?, path?} — save the sheet as PDF (default: Documents\\Smart Dock\\Exports)",
    args: z.object({ sheet: z.string().optional(), path: z.string().optional() }),
    label: (a) => `Export ${a.sheet ?? "sheet"} to PDF`,
  }),
  // ---------- modelling & analysis (finance) ----------
  spec({
    op: "structure.unpivot",
    risk: "modifies",
    doc: "structure.unpivot {range:<data with headers>, idColumns?=1, attributeHeader?, valueHeader?, sheetName?, keepBlanks?} — wide → long table on a new sheet (e.g. months across → one row per month)",
    args: z.object({
      range,
      idColumns: z.number().int().min(1).max(50).optional(),
      attributeHeader: z.string().optional(),
      valueHeader: z.string().optional(),
      sheetName: z.string().min(1).max(31).optional(),
      keepBlanks: z.boolean().optional(),
    }),
    label: (a) =>
      `Unpivot ${a.range} (keep ${a.idColumns ?? 1} id column${(a.idColumns ?? 1) > 1 ? "s" : ""})`,
  }),
  spec({
    op: "audit.trace",
    risk: "safe",
    doc: "audit.trace {range:<one cell>, arrows?} — read-only list of the cell's precedents and dependents, across sheets; arrows draws Excel's trace arrows",
    args: z.object({ range, arrows: z.boolean().optional() }),
    label: (a) => `Trace precedents and dependents of ${a.range}`,
  }),
  spec({
    op: "audit.model",
    risk: "safe",
    doc: "audit.model {sheet?} — read-only model review: hard-coded numbers inside formulas, formulas that break their row/column pattern, circular references, error cells",
    args: z.object({ sheet: z.string().optional() }),
    label: (a) => `Model audit${a.sheet ? ` of ${a.sheet}` : ""}`,
  }),
  spec({
    op: "workbook.refreshAll",
    risk: "modifies",
    doc: "workbook.refreshAll {} — refresh every query, connection and pivot table, then recalculate",
    args: z.object({}),
    label: () => "Refresh all data and pivots",
  }),
  spec({
    op: "format.colorCode",
    risk: "safe",
    doc: 'format.colorCode {range, inputs?="#0000FF", formulas?="#000000", links?="#008000"} — financial-model colour convention: typed numbers blue, formulas black, links to other sheets green',
    args: z.object({
      range,
      inputs: color.optional(),
      formulas: color.optional(),
      links: color.optional(),
    }),
    label: (a) => `Colour-code inputs, formulas and links in ${a.range}`,
  }),
  spec({
    op: "analysis.dataTable",
    risk: "modifies",
    doc: "analysis.dataTable {output:<formula cell>, at:<top-left of an empty block>, rowInput?:<cell>, rowValues?:[n...], columnInput?:<cell>, columnValues?:[n...]} — What-If sensitivity table (one or two variables); input cells must be on the same sheet as the table",
    args: z
      .object({
        output: range,
        at: range,
        rowInput: range.optional(),
        rowValues: z.array(z.number()).min(1).max(50).optional(),
        columnInput: range.optional(),
        columnValues: z.array(z.number()).min(1).max(200).optional(),
      })
      .refine((a) => a.rowInput || a.columnInput, "give rowInput or columnInput"),
    label: (a) =>
      `Sensitivity of ${a.output} to ${[a.rowInput, a.columnInput].filter(Boolean).join(" and ")} at ${a.at}`,
  }),
  spec({
    op: "analysis.goalSeek",
    risk: "modifies",
    doc: "analysis.goalSeek {set:<formula cell>, to:<number>, by:<input cell>} — change the input until the formula equals the target",
    args: z.object({ set: range, to: z.number(), by: range }),
    label: (a) => `Goal seek ${a.set} = ${a.to} by changing ${a.by}`,
  }),
  spec({
    op: "formula.wrap",
    risk: "modifies",
    doc: 'formula.wrap {range, fn:"iferror"|"ifna"|"round"|"roundup"|"rounddown", digits?=2, fallback?} — wrap every formula in the range (already-wrapped ones are skipped)',
    args: z.object({
      range,
      fn: z.enum(["iferror", "ifna", "round", "roundup", "rounddown"]),
      digits: z.number().int().min(-10).max(15).optional(),
      fallback: z.union([z.string(), z.number(), z.boolean()]).optional(),
    }),
    label: (a) =>
      `Wrap formulas in ${a.range} with ${a.fn.toUpperCase()}${a.fn.startsWith("round") ? ` (${a.digits ?? 2} dp)` : ""}`,
  }),
  spec({
    op: "formula.anchor",
    risk: "modifies",
    doc: 'formula.anchor {range, mode:"absolute"|"relative"|"row"|"column"} — F4 for every formula: $A$1, A1, A$1 (row) or $A1 (column)',
    args: z.object({ range, mode: z.enum(["absolute", "relative", "row", "column"]) }),
    label: (a) => `Make references ${a.mode} in ${a.range}`,
  }),
  spec({
    op: "write.scale",
    risk: "modifies",
    doc: 'write.scale {range, operation:"multiply"|"divide"|"add"|"subtract"|"negate", value?, formulas?=false} — Paste-Special arithmetic on typed numbers (e.g. ÷1000 to show in thousands, negate to flip signs); formulas only when formulas=true',
    args: z.object({
      range,
      operation: z.enum(["multiply", "divide", "add", "subtract", "negate"]),
      value: z.number().optional(),
      formulas: z.boolean().optional(),
    }),
    label: (a) =>
      a.operation === "negate"
        ? `Flip the sign of numbers in ${a.range}`
        : `${a.operation[0]?.toUpperCase()}${a.operation.slice(1)} numbers in ${a.range} by ${a.value}`,
  }),
  spec({
    op: "names.fromHeaders",
    risk: "modifies",
    doc: "names.fromHeaders {range:<data with headers>, left?=false} — a named range per column from its header (left=true: per row from the first column)",
    args: z.object({ range, left: z.boolean().optional() }),
    label: (a) => `Create named ranges from the headers of ${a.range}`,
  }),
  spec({
    op: "workbook.contents",
    risk: "modifies",
    doc: "workbook.contents {name?} — a Contents sheet at the front with a link to every sheet",
    args: z.object({ name: z.string().min(1).max(31).optional() }),
    label: () => "Add a Contents sheet with links",
  }),
] as const;

export type OpName = (typeof OPS)[number]["op"];

export const OP_BY_NAME: ReadonlyMap<string, OpSpec> = new Map(
  OPS.map((o) => [o.op, o as unknown as OpSpec]),
);

export function opCatalogue(): string {
  return OPS.map((o) => `- ${o.doc}`).join("\n");
}
