import type { TaskSpec } from "./composer";
import { type Plan, PlanError, type PlanStep, parsePlan } from "./plan";
import { buildInstructions, buildPrompt, buildRepairPrompt, type Snapshot } from "./prompt";

/** Anything that can call ExcelBridge (the Tauri command in the app, a mock in tests). */
export interface BridgeLike {
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
}

export interface LlmReply {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface Llm {
  /** "provider/model" for history and the model badge. */
  label: string;
  generate(req: { instructions: string; prompt: string }): Promise<LlmReply>;
}

export class BridgeCallError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
    this.name = "BridgeCallError";
  }
}

interface OpEnvelope<T = unknown> {
  ok: boolean;
  result: T;
  journalId: string | null;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

const addUsage = (u: Usage, r: LlmReply): void => {
  u.inputTokens += r.inputTokens ?? 0;
  u.outputTokens += r.outputTokens ?? 0;
  u.calls++;
};

export async function snapshot(bridge: BridgeLike): Promise<Snapshot> {
  const res = await bridge.call<OpEnvelope<Snapshot>>("context.snapshot", { sampleRows: 15 });
  return res.result;
}

export interface PlanResult {
  plan: Plan;
  usage: Usage;
  attempts: number;
}

/** Ask the model for a plan; one repair round if the reply is unusable (§5: small-model safety). */
export async function planTask(
  llm: Llm,
  request: string,
  snap: Snapshot,
  opts: { maxAttempts?: number; spec?: TaskSpec } = {},
): Promise<PlanResult> {
  const { maxAttempts = 2, spec } = opts;
  const instructions = buildInstructions();
  const usage: Usage = { inputTokens: 0, outputTokens: 0, calls: 0 };
  let prompt = buildPrompt(request, snap, spec);
  let lastError: PlanError | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const reply = await llm.generate({ instructions, prompt });
    addUsage(usage, reply);
    try {
      return { plan: parsePlan(reply.text), usage, attempts: attempt };
    } catch (e) {
      if (!(e instanceof PlanError)) throw e;
      lastError = e;
      prompt = buildRepairPrompt(
        `${buildPrompt(request, snap, spec)}\n\nYour previous reply:\n${reply.text.slice(0, 4000)}`,
        e.message,
      );
    }
  }
  throw lastError ?? new PlanError("No plan.");
}

/** Ops act on the workbook the plan was made for, even if the user switches windows meanwhile. */
function withWorkbook(
  step: PlanStep,
  workbook: string | null | undefined,
): Record<string, unknown> {
  return workbook ? { ...step.args, workbook } : { ...step.args };
}

export interface StepPreview {
  index: number;
  step: PlanStep;
  /** Bridge dry-run payload: {note?, before?, after?, address, sheet, …}. */
  preview?: Record<string, unknown>;
  error?: { kind: string; message: string };
}

export async function previewPlan(
  bridge: BridgeLike,
  plan: Plan,
  workbook?: string | null,
): Promise<StepPreview[]> {
  const out: StepPreview[] = [];
  for (const [index, step] of plan.steps.entries()) {
    try {
      const res = await bridge.call<OpEnvelope<Record<string, unknown>>>(step.op, {
        ...withWorkbook(step, workbook),
        dryRun: true,
      });
      out.push({ index, step, preview: res.result ?? undefined });
    } catch (e) {
      out.push({ index, step, error: toError(e) });
    }
  }
  return out;
}

export interface StepResult {
  index: number;
  step: PlanStep;
  ok: boolean;
  result?: unknown;
  error?: { kind: string; message: string };
}

export interface ApplyResult {
  runId: string;
  steps: StepResult[];
  /** Index of the step that failed (later steps were not run). */
  failedAt?: number;
}

/** Execute a plan as one journal run, stopping at the first failure. */
export async function applyPlan(
  bridge: BridgeLike,
  plan: Plan,
  opts: {
    workbook?: string | null;
    label?: string;
    onStep?: (r: StepResult) => void;
    runId?: string;
  } = {},
): Promise<ApplyResult> {
  const runId =
    opts.runId ??
    (
      await bridge.call<{ runId: string }>("journal.beginRun", {
        label: opts.label ?? plan.summary,
        ...(opts.workbook ? { workbook: opts.workbook } : {}),
      })
    ).runId;
  const steps: StepResult[] = [];
  for (const [index, step] of plan.steps.entries()) {
    let r: StepResult;
    try {
      const res = await bridge.call<OpEnvelope>(step.op, {
        ...withWorkbook(step, opts.workbook),
        runId,
      });
      r = { index, step, ok: true, result: res.result };
    } catch (e) {
      r = { index, step, ok: false, error: toError(e) };
    }
    steps.push(r);
    opts.onStep?.(r);
    if (!r.ok) return { runId, steps, failedAt: index };
  }
  return { runId, steps };
}

const RANGE_KEYS = ["range"] as const;

/** Re-check the ranges the plan touched for new error cells (§5 step 6). */
export async function verifyRun(
  bridge: BridgeLike,
  plan: Plan,
  workbook?: string | null,
): Promise<{ count: number; errors: { cell: string; error: string; formula?: string | null }[] }> {
  const ranges = [
    ...new Set(
      plan.steps.flatMap((s) =>
        RANGE_KEYS.map((k) => s.args[k]).filter(
          (v): v is string => typeof v === "string" && v.includes("!"),
        ),
      ),
    ),
  ];
  if (!ranges.length) return { count: 0, errors: [] };
  try {
    const res = await bridge.call<
      OpEnvelope<{
        count: number;
        errors: { cell: string; error: string; formula?: string | null }[];
      }>
    >("audit.errors", { ranges, ...(workbook ? { workbook } : {}) });
    return res.result;
  } catch {
    return { count: 0, errors: [] }; // verification is best-effort; never fail an applied run on it
  }
}

/** One repair attempt after verify finds errors: ask for a corrective plan given the error cells. */
export async function repairPlan(
  llm: Llm,
  request: string,
  snap: Snapshot,
  applied: Plan,
  errors: { cell: string; error: string; formula?: string | null }[],
): Promise<PlanResult> {
  const note =
    `You already applied: ${applied.steps.map((s) => s.label).join("; ")}.\n` +
    `These cells now show errors: ${errors
      .slice(0, 20)
      .map((e) => `${e.cell} ${e.error}${e.formula ? ` (${e.formula})` : ""}`)
      .join("; ")}.\n` +
    "Return a plan that fixes these errors only.";
  return planTask(llm, `${request}\n\n${note}`, snap);
}

export async function undoRun(
  bridge: BridgeLike,
  runId: string,
): Promise<{ undoneSteps: number; failures: { step: string; error: string }[] }> {
  return bridge.call("journal.undo", { runId });
}

export function toError(e: unknown): { kind: string; message: string } {
  if (e instanceof BridgeCallError) return { kind: e.kind, message: e.message };
  if (e && typeof e === "object" && "kind" in e && "message" in e)
    return {
      kind: String((e as { kind: unknown }).kind),
      message: String((e as { message: unknown }).message),
    };
  return { kind: "error", message: e instanceof Error ? e.message : String(e) };
}
