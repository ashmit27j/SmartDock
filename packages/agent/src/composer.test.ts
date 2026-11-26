import { describe, expect, it } from "vitest";
import {
  cleanUtterance,
  composeTask,
  formatTaskSpec,
  needsConfirm,
  resolveAmbiguity,
  termWords,
} from "./composer";
import { buildPrompt, type Snapshot } from "./prompt";

const SNAP: Snapshot = {
  workbook: "Invoices.xlsx",
  activeSheet: "Invoices",
  selection: "Invoices!B2:B480",
  sheets: [
    { name: "Invoices", usedRange: "A1:G480" },
    { name: "Summary", usedRange: "A1:C12" },
  ],
  tables: [],
  names: [{ name: "TaxRate", refersTo: "=Summary!$B$2" }],
  preview: {
    sheet: "Invoices",
    usedRange: "A1:G480",
    rowCount: 480,
    columnCount: 7,
    headerRow: 1,
    columns: [
      { column: "A", header: "CustomerID", type: "text" },
      { column: "B", header: "Email", type: "text" },
      { column: "C", header: "InvoiceDate", type: "date" },
      { column: "D", header: "Q3_Revenue", type: "number" },
      { column: "E", header: "Amount Due", type: "number" },
      { column: "F", header: "Amount Paid", type: "number" },
      { column: "G", header: "Status", type: "text" },
    ],
    sampleRows: [],
  },
};

const TODAY = new Date(2026, 10, 22); // 22 Nov 2026

const voice = (text: string, snap = SNAP) =>
  composeTask(text, snap, { source: "voice", today: TODAY });

describe("cleanUtterance", () => {
  it("drops fillers and lead-ins", () => {
    expect(cleanUtterance("Um, okay so, uh, make the header row bold.")).toBe(
      "Make the header row bold",
    );
    expect(cleanUtterance("so basically, sort by date")).toBe("Sort by date");
  });

  it("resolves self-corrections", () => {
    expect(cleanUtterance("Highlight column C — no, D in red")).toBe("Highlight column D in red");
    expect(cleanUtterance("Make it red, sorry, blue")).toBe("Make it blue");
    expect(cleanUtterance("Sort by date, no, by amount due")).toBe("Sort by amount due");
    expect(cleanUtterance("Round to 2, actually 3 decimals")).toBe("Round to 3 decimals");
  });

  it("leaves a meaningful 'no' alone", () => {
    expect(cleanUtterance("Highlight rows with no email")).toBe("Highlight rows with no email");
    expect(cleanUtterance("Like this one")).toBe("Like this one");
  });
});

describe("termWords", () => {
  it("splits identifiers the way people say them", () => {
    expect(termWords("Q3_Revenue")).toEqual(["q3", "revenue"]);
    expect(termWords("InvoiceDate")).toEqual(["invoice", "date"]);
    expect(termWords("CustomerID")).toEqual(["customer", "id"]);
  });
});

describe("composeTask grounding", () => {
  it("maps spoken header names to the real headers", () => {
    const s = voice("Sum the Q three revenue column and sort by invoice date");
    expect(s.goal).toBe("Sum the Q3_Revenue column and sort by InvoiceDate");
    expect(s.references.map((r) => r.resolved)).toEqual(
      expect.arrayContaining(["Invoices!D2:D480", "Invoices!C2:C480"]),
    );
    expect(s.stepsHint).toEqual(["Sum the Q3_Revenue column", "sort by InvoiceDate"]);
    expect(s.targets).toContainEqual({ sheet: "Invoices", column: "D" });
  });

  it("tolerates small recognition errors in long headers", () => {
    const s = voice("Dedupe by customer ID keeping the latest invoice dates");
    expect(s.goal).toContain("CustomerID");
    expect(s.goal).toContain("InvoiceDate");
    expect(s.risk).toBe("destructive");
  });

  it("does not read I'd as the ID column", () => {
    const s = voice("I'd like the email column in lowercase");
    expect(s.goal).not.toMatch(/\bID\b/);
    expect(s.references.some((r) => r.resolved === "Invoices!B2:B480")).toBe(true);
  });

  it("resolves 'this' and 'these rows' to the selection", () => {
    const s = voice("Make these cells bold");
    expect(s.references).toContainEqual(
      expect.objectContaining({ kind: "selection", resolved: "Invoices!B2:B480" }),
    );
    expect(s.ambiguities).toEqual([]);
  });

  it("asks when a plural selection phrase meets a single selected cell", () => {
    const s = voice("Delete these rows", { ...SNAP, selection: "Invoices!A5" });
    expect(s.ambiguities).toHaveLength(1);
    expect(s.ambiguities[0]?.options[0]).toContain("Invoices!A1:G480");
  });

  it("resolves spoken column letters", () => {
    const s = voice("Format column see as currency");
    expect(s.goal).toBe("Format column C as currency");
    expect(s.references).toContainEqual(
      expect.objectContaining({ phrase: "column C", resolved: "Invoices!C:C" }),
    );
  });

  it("offers choices for a partial column name", () => {
    const s = voice("Highlight the amount column above 500");
    expect(s.ambiguities[0]?.options).toEqual(["the Amount Due column", "the Amount Paid column"]);
    expect(needsConfirm(s)).toBe(true);
    const fixed = resolveAmbiguity(
      s,
      s.ambiguities[0]?.phrase ?? "",
      "the Amount Due column",
      SNAP,
    );
    expect(fixed.ambiguities).toEqual([]);
    expect(fixed.goal).toBe("Highlight the Amount Due column above 500");
    expect(fixed.source).toBe("voice");
  });

  it("flags a column that doesn't exist", () => {
    const s = voice("Split the phone column");
    expect(s.ambiguities[0]?.question).toContain('no "phone" column');
  });

  it("grounds relative dates", () => {
    const s = voice("Highlight invoices from last month");
    expect(s.references).toContainEqual(
      expect.objectContaining({ kind: "date", resolved: "2026-10-01 to 2026-10-31" }),
    );
  });

  it("finds sheets and named ranges", () => {
    const s = voice("Copy the totals to the summary sheet using tax rate");
    expect(s.references.map((r) => r.kind)).toEqual(expect.arrayContaining(["sheet", "name"]));
    expect(s.goal).toContain("Summary");
    expect(s.goal).toContain("TaxRate");
  });
});

describe("composeTask structure", () => {
  it("splits the Phase 1 acceptance request into steps", () => {
    const s = composeTask("make row 1 bold, freeze it and convert A1:F200 to a table", SNAP);
    expect(s.stepsHint).toEqual(["Make row 1 bold", "freeze it", "convert A1:F200 to a table"]);
    expect(s.risk).toBe("modifies");
    expect(needsConfirm(s)).toBe(false);
  });

  it("separates constraints", () => {
    const s = composeTask("Sort by Status, but don't touch the header row", SNAP);
    expect(s.constraints).toEqual(["don't touch the header row"]);
  });

  it("classifies risk", () => {
    expect(composeTask("What is the total of Amount Paid?", SNAP).risk).toBe("safe");
    expect(composeTask("Remove duplicate emails", SNAP).risk).toBe("destructive");
    expect(composeTask("Clear the filters", SNAP).risk).toBe("modifies");
    expect(composeTask("Make the header bold", SNAP).risk).toBe("modifies");
  });

  it("confirms destructive voice requests but not typed ones", () => {
    expect(needsConfirm(voice("Delete the Status column"))).toBe(true);
    expect(needsConfirm(composeTask("Delete the Status column", SNAP))).toBe(false);
  });

  it("feeds the spec into the planner prompt", () => {
    const s = voice("Um, sort by invoice date");
    const prompt = buildPrompt(s.raw, SNAP, s);
    expect(prompt).toContain("Goal: Sort by InvoiceDate");
    expect(prompt).toContain('"InvoiceDate" = Invoices!C2:C480');
    expect(prompt).toContain("Transcribed speech");
    expect(formatTaskSpec(s)).not.toContain("Risk:");
  });
});
