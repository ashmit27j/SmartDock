import type { Snapshot } from "@smartdock/agent";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_TOOLS,
  buildToolPlan,
  CommandError,
  emptyArgs,
  matchColumn,
  parseCommand,
  searchTools,
  selectionOrData,
  TOOL_BY_ID,
  toolPrompt,
} from "./index";

const SNAP: Snapshot = {
  workbook: "Book1.xlsx",
  activeSheet: "Invoices",
  selection: "Invoices!C5",
  sheets: [
    { name: "Invoices", usedRange: "A1:F200" },
    { name: "Old Invoices", usedRange: "A1:F150" },
  ],
  preview: {
    sheet: "Invoices",
    usedRange: "A1:F200",
    rowCount: 200,
    columnCount: 6,
    headerRow: 1,
    columns: [
      { column: "A", header: "ID", type: "text" },
      { column: "B", header: "Customer Name", type: "text" },
      { column: "C", header: "Email", type: "text" },
      { column: "D", header: "Amount", type: "number" },
      { column: "E", header: "DueDate", type: "date" },
      { column: "F", header: "Status", type: "text" },
    ],
    sampleRows: [],
  },
};

const plan = (text: string, snap = SNAP) => {
  const cmd = parseCommand(text, snap);
  if (!cmd) throw new Error(`no command for "${text}"`);
  return buildToolPlan(cmd.tool, cmd.args, snap);
};

describe("command parser", () => {
  it("matches one-word commands and their aliases", () => {
    expect(parseCommand("dedupe", SNAP)?.tool.id).toBe("dedupe");
    expect(parseCommand("/dedupe", SNAP)?.explicit).toBe(true);
    expect(parseCommand("Remove duplicates.", SNAP)?.tool.id).toBe("dedupe");
    expect(parseCommand("freeze headers", SNAP)?.tool.id).toBe("freeze");
    expect(parseCommand("remove blank rows", SNAP)?.tool.id).toBe("remove-blank-rows");
    expect(parseCommand("format currency", SNAP)?.tool.id).toBe("currency");
  });

  it("reads columns, order and numbers against the sheet's headers", () => {
    const sort = parseCommand("sort by due date desc", SNAP);
    expect(sort?.tool.id).toBe("sort");
    expect(sort?.args.columns).toEqual(["E"]);
    expect(sort?.args.order).toBe("desc");
    expect(parseCommand("dedupe by email", SNAP)?.args.columns).toEqual(["C"]);
    expect(parseCommand("dedupe by the customer name column", SNAP)?.args.columns).toEqual(["B"]);
    const top = parseCommand("top 5 amount", SNAP);
    expect(top?.args).toMatchObject({ columns: ["D"], number: 5 });
  });

  it("falls through to the AI when there is more to the request", () => {
    expect(parseCommand("sort by date then colour overdue rows red", SNAP)).toBeNull();
    expect(parseCommand("dedupe and email the boss", SNAP)).toBeNull();
    expect(parseCommand("make a chart of sales by region for the board", SNAP)).toBeNull();
    expect(parseCommand("what is the average amount", SNAP)).toBeNull();
    // Bare AI tools need words after them.
    expect(parseCommand("highlight", SNAP)).toBeNull();
    expect(parseCommand("highlight amounts over 1000", SNAP)?.tool.id).toBe("highlight");
  });

  it("matches headers by words, letters and unique partial names", () => {
    expect(matchColumn("email", SNAP)).toBe("C");
    expect(matchColumn("column D", SNAP)).toBe("D");
    expect(matchColumn("due date", SNAP)).toBe("E");
    expect(matchColumn("name", SNAP)).toBe("B");
    expect(matchColumn("nonsense", SNAP)).toBeNull();
  });
});

describe("tool plans", () => {
  it("dedupe acts on the data block with key columns", () => {
    const p = plan("dedupe by email");
    expect(p.steps).toHaveLength(1);
    expect(p.steps[0]?.op).toBe("clean.dedupe");
    expect(p.steps[0]?.args).toEqual({ range: "Invoices!A1:F200", keys: ["C"] });
    expect(p.steps[0]?.risk).toBe("destructive");
  });

  it("column tools use the active cell's column (data rows only)", () => {
    expect(plan("text to number amount").steps[0]?.args.range).toBe("Invoices!D2:D200");
    expect(plan("upper case").steps[0]?.args).toEqual({ range: "Invoices!C2:C200", mode: "upper" });
  });

  it("a multi-cell selection wins, clipped to the data", () => {
    const snap = { ...SNAP, selection: "Invoices!B:C" };
    expect(selectionOrData({ ...snap, selection: "Invoices!B1:C1048576" })).toBe(
      "Invoices!B1:C200",
    );
    expect(plan("trim", { ...SNAP, selection: "Invoices!B2:C50" }).steps[0]?.args.range).toBe(
      "Invoices!B2:C50",
    );
  });

  it("sheet names with spaces are quoted", () => {
    const snap: Snapshot = {
      ...SNAP,
      selection: "Old Invoices!A1",
      preview: { ...(SNAP.preview as NonNullable<Snapshot["preview"]>), sheet: "Old Invoices" },
    };
    expect(plan("table", snap).steps[0]?.args.range).toBe("'Old Invoices'!A1:F200");
  });

  it("freeze uses the header row; format as report is a 5-step plan", () => {
    expect(plan("freeze").steps[0]?.args).toEqual({ sheet: "Invoices", mode: "topRow", rows: 1 });
    expect(plan("format as report").steps.map((s) => s.op)).toEqual([
      "format.font",
      "format.fill",
      "view.freezePanes",
      "data.autoFilter",
      "format.autofit",
    ]);
  });

  it("parses free-text arguments: replace, dropdown, split, top/bottom", () => {
    expect(plan('replace "N/A" with "0"').steps[0]?.args).toMatchObject({
      find: "N/A",
      replace: "0",
    });
    expect(
      plan("dropdown Open, Paid, Late", { ...SNAP, selection: "Invoices!F2:F200" }).steps[0]?.args,
    ).toEqual({ range: "Invoices!F2:F200", list: ["Open", "Paid", "Late"] });
    expect(plan("split customer name by space").steps[0]?.args).toEqual({
      range: "Invoices!B1:B200",
      delimiter: "space",
    });
    expect(plan("bottom 3 amount").steps[0]?.args).toMatchObject({ rule: "bottom", rank: 3 });
    expect(plan("compare invoices and old invoices by id").steps[0]?.args).toEqual({
      range: "Invoices!A1:F200",
      other: "'Old Invoices'!A1:F150",
      key: "id",
    });
  });

  it("explains what's missing instead of guessing", () => {
    const cmd = parseCommand("sort", SNAP);
    expect(cmd).not.toBeNull();
    expect(() => buildToolPlan(cmd!.tool, cmd!.args, SNAP)).toThrow(CommandError);
    expect(() => buildToolPlan(TOOL_BY_ID.get("trim")!, emptyArgs(), { workbook: "x" })).toThrow(
      /sheet with data/,
    );
  });

  it("AI tools produce a focused prompt", () => {
    const cmd = parseCommand("pivot total amount by status", SNAP)!;
    expect(toolPrompt(cmd.tool, cmd.args, SNAP)).toContain("total amount by status");
  });

  it("every plan tool builds a valid plan on a normal sheet", () => {
    const snap = { ...SNAP, selection: "Invoices!D2:D200" };
    const needsText: Record<string, string> = {
      "find-replace": "foo with bar",
      dropdown: "A, B",
      "combine-files": "C:\\data",
      "safe-import": "C:\\data\\a.csv",
      sort: "amount",
      scale: "1000",
      "npv-irr": "Amount DueDate",
      regression: "Amount ID",
      correlation: "Amount ID",
    };
    for (const tool of BUILTIN_TOOLS) {
      if (tool.action.kind !== "plan") continue;
      const cmd = parseCommand(`${tool.aliases[0]} ${needsText[tool.id] ?? ""}`, snap);
      expect(cmd?.tool.id, tool.id).toBe(tool.id);
      const p = buildToolPlan(tool, cmd!.args, snap);
      expect(p.steps.length, tool.id).toBeGreaterThan(0);
    }
  });

  it("finance tools build live, version-safe formulas", () => {
    const snap = { ...SNAP, selection: "Invoices!D2:D200" };
    const irr = plan("irr Amount", snap);
    expect(JSON.stringify(irr.steps)).toContain("=IRR($D$2:$D$200)");
    const npv = plan("npv 8% Amount", snap);
    expect(JSON.stringify(npv.steps)).toContain("=D2+NPV(0.08,D3:D200)");
    const vol = plan("rolling vol 20 Amount daily", snap);
    expect(JSON.stringify(vol.steps)).toContain("=STDEV.S(D2:D21)*SQRT(252)");
    expect(vol.steps.find((s) => s.op === "write.formula")?.args.range).toBe("Invoices!G21:G200");
    const corr = plan("correlation Amount ID", snap);
    expect(corr.steps[0]?.op).toBe("structure.addSheet");
    expect(JSON.stringify(corr.steps)).toContain(
      "CORREL(Invoices!$D$2:$D$200,Invoices!$A$2:$A$200)",
    );
    const loan = plan("amortization 250000 6.5% 30 years", snap);
    expect(JSON.stringify(loan.steps)).toContain("=PMT(B2/B4,B3*B4,-B1)");
    expect(loan.summary).toContain("360 payments");
    // Nothing from Excel 2019+ in the deterministic templates: they must run on 2016.
    const all = BUILTIN_TOOLS.filter(
      (t) => t.action.kind === "plan" && ["finance", "quant"].includes(t.category),
    );
    for (const t of all) {
      const cmd = parseCommand(
        `${t.aliases[0]} ${t.id === "scale" ? "1000" : t.id === "npv-irr" ? "Amount DueDate" : t.id === "regression" || t.id === "correlation" ? "Amount ID" : ""}`,
        snap,
      );
      const text = JSON.stringify(buildToolPlan(t, cmd!.args, snap).steps);
      expect(text, t.id).not.toMatch(
        /XLOOKUP|FILTER\(|UNIQUE\(|SEQUENCE\(|LET\(|LAMBDA|TEXTJOIN|[^A-Z]IFS\(|MAXIFS|SWITCH\(/,
      );
    }
  });

  it("search finds tools by name, alias and description", () => {
    expect(searchTools("dup")[0]?.id).toBe("dedupe");
    expect(searchTools("zeros").map((t) => t.id)).toContain("leading-zeros");
    expect(searchTools("pdf")[0]?.id).toBe("export-pdf");
  });
});
