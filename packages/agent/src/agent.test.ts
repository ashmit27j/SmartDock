import { describe, expect, it } from "vitest";
import {
  applyPlan,
  BridgeCallError,
  type BridgeLike,
  type Llm,
  planTask,
  previewPlan,
  verifyRun,
} from "./agent";
import { PlanError, parsePlan, planRisk } from "./plan";
import { buildPrompt, type Snapshot } from "./prompt";

const SNAP: Snapshot = {
  workbook: "Invoices.xlsx",
  activeSheet: "Sheet1",
  selection: "Sheet1!A1",
  sheets: [{ name: "Sheet1", usedRange: "A1:F200" }],
  tables: [],
  names: [],
  preview: {
    sheet: "Sheet1",
    usedRange: "A1:F200",
    rowCount: 200,
    columnCount: 6,
    headerRow: 1,
    columns: [
      { column: "A", header: "ID", type: "text", numberFormat: "@" },
      { column: "C", header: "Email", type: "text" },
    ],
    sampleRows: [["00123", "Ada", "ada@x.com"]],
  },
};

const ACCEPTANCE_PLAN = JSON.stringify({
  summary: "Bold the header row, freeze it and convert the data to a table.",
  question: null,
  steps: [
    { op: "format.font", args: { range: "Sheet1!1:1", bold: true }, why: "header emphasis" },
    {
      op: "view.freezePanes",
      args: { sheet: "Sheet1", mode: "topRow" },
      why: "keep headers visible",
    },
    { op: "table.create", args: { range: "Sheet1!A1:F200" }, why: "structured table" },
  ],
});

function scripted(...replies: string[]): Llm & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    label: "test/scripted",
    prompts,
    async generate({ prompt }) {
      prompts.push(prompt);
      const text = replies.shift();
      if (text === undefined) throw new Error("no more scripted replies");
      return { text, inputTokens: 100, outputTokens: 20 };
    },
  };
}

function mockBridge(fail?: {
  op: string;
  kind: string;
}): BridgeLike & { calls: [string, Record<string, unknown>][] } {
  const calls: [string, Record<string, unknown>][] = [];
  return {
    calls,
    async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push([method, params]);
      if (fail && method === fail.op) throw new BridgeCallError(fail.kind, `${method} failed`);
      if (method === "journal.beginRun") return { runId: "run-1" } as T;
      if (method === "audit.errors")
        return { ok: true, result: { count: 0, errors: [] }, journalId: null } as T;
      return {
        ok: true,
        result: params.dryRun ? { note: `preview ${method}` } : {},
        journalId: "run-1",
      } as T;
    },
  };
}

describe("parsePlan", () => {
  it("accepts the acceptance-test plan and labels steps", () => {
    const plan = parsePlan(ACCEPTANCE_PLAN);
    expect(plan.steps.map((s) => s.label)).toEqual([
      "Bold Sheet1!1:1",
      "Freeze top 1 row(s)",
      "Convert Sheet1!A1:F200 to a table",
    ]);
    expect(planRisk(plan)).toBe("safe");
  });

  it("strips <think> blocks, code fences and trailing prose", () => {
    const text = `<think>the user wants…{not json}</think>\nHere you go:\n\`\`\`json\n${ACCEPTANCE_PLAN}\n\`\`\`\nDone!`;
    expect(parsePlan(text).steps).toHaveLength(3);
  });

  it("rejects unknown ops and bad args with an actionable message", () => {
    const bad = JSON.stringify({
      summary: "x",
      steps: [
        { op: "format.explode", args: {} },
        { op: "format.fill", args: { range: "Sheet1!A1", color: "red" } },
      ],
    });
    expect(() => parsePlan(bad)).toThrow(/unknown op "format.explode".*step 2 \(format.fill\)/);
  });

  it("allows a clarifying question with no steps", () => {
    const plan = parsePlan(
      '{"summary":"","question":"Which column holds the due date?","steps":[]}',
    );
    expect(plan.question).toMatch(/due date/);
  });

  it("flags destructive plans", () => {
    const plan = parsePlan(
      JSON.stringify({
        summary: "",
        steps: [{ op: "clean.dedupe", args: { range: "Sheet1!A1:F9", keys: ["Email"] } }],
      }),
    );
    expect(planRisk(plan)).toBe("destructive");
  });
});

describe("buildPrompt", () => {
  it("includes headers, used range and sample, and the request last", () => {
    const p = buildPrompt("dedupe by email", SNAP);
    expect(p).toContain('C: "Email"');
    expect(p).toContain("used range A1:F200");
    expect(p.trim().endsWith("User request: dedupe by email")).toBe(true);
  });
});

describe("planTask", () => {
  it("repairs once after an unusable reply", async () => {
    const llm = scripted("Sure! I will bold row 1.", ACCEPTANCE_PLAN);
    const res = await planTask(
      llm,
      "make row 1 bold, freeze it and convert A1:F200 to a table",
      SNAP,
    );
    expect(res.attempts).toBe(2);
    expect(res.usage.calls).toBe(2);
    expect(llm.prompts[1]).toContain("could not be used");
  });

  it("gives up after the repair attempt", async () => {
    await expect(planTask(scripted("nope", "still nope"), "x", SNAP)).rejects.toBeInstanceOf(
      PlanError,
    );
  });
});

describe("apply loop", () => {
  it("previews with dryRun and applies under one run id, pinned to the workbook", async () => {
    const bridge = mockBridge();
    const plan = parsePlan(ACCEPTANCE_PLAN);
    const previews = await previewPlan(bridge, plan, "Invoices.xlsx");
    expect(previews.every((p) => p.preview?.note)).toBe(true);

    const res = await applyPlan(bridge, plan, { workbook: "Invoices.xlsx" });
    expect(res.failedAt).toBeUndefined();
    const opCalls = bridge.calls.filter(([m, p]) => !m.startsWith("journal.") && !p.dryRun);
    expect(opCalls.map(([m]) => m)).toEqual(["format.font", "view.freezePanes", "table.create"]);
    expect(opCalls.every(([, p]) => p.runId === "run-1" && p.workbook === "Invoices.xlsx")).toBe(
      true,
    );
  });

  it("stops at the first failing step", async () => {
    const bridge = mockBridge({ op: "view.freezePanes", kind: "excel_busy" });
    const res = await applyPlan(bridge, parsePlan(ACCEPTANCE_PLAN), {});
    expect(res.failedAt).toBe(1);
    expect(res.steps[1]?.error).toEqual({ kind: "excel_busy", message: "view.freezePanes failed" });
    expect(bridge.calls.some(([m]) => m === "table.create")).toBe(false);
  });

  it("verifies only ranges the plan touched", async () => {
    const bridge = mockBridge();
    await verifyRun(bridge, parsePlan(ACCEPTANCE_PLAN), "Invoices.xlsx");
    const audit = bridge.calls.find(([m]) => m === "audit.errors");
    expect(audit?.[1].ranges).toEqual(["Sheet1!1:1", "Sheet1!A1:F200"]);
  });
});
