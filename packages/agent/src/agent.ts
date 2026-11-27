import { z } from "zod";
import type { TaskSpec } from "./composer";
import { type Llm, LlmError, type LlmReply, type ToolReply, type ToolSpec } from "./llm";
import { OPS, type OpSpec } from "./ops";
import { type Plan, PlanError, type PlanStep, parsePlan, validatePlan } from "./plan";
import {
  buildInstructions,
  buildPrompt,
  buildRepairPrompt,
  buildToolInstructions,
  type Snapshot,
} from "./prompt";

export type { Llm, LlmReply } from "./llm";

/** Anything that can call ExcelBridge (the Tauri command in the app, a mock in tests). */
export interface BridgeLike {
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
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

/** How the planner asks for operations: native function calls, or JSON described in the prompt. */
export type ToolMode = "auto" | "tools" | "json";

/** Per-model record of whether native tool calling works (§5: auto-switch after failures). */
export interface ToolModeMemory {
  get(label: string): "tools" | "json" | undefined;
  record(label: string, nativeWorked: boolean): void;
}

export type ModeStats = Record<string, { ok: number; fail: number }>;

/** Two native failures with no success → that model plans in JSON mode from then on. */
export function createModeMemory(
  stats: ModeStats,
  onChange?: (stats: ModeStats) => void,
): ToolModeMemory {
  return {
    get(label) {
      const s = stats[label];
      if (!s) return undefined;
      if (s.fail >= 2 && s.ok === 0) return "json";
      return s.ok > 0 ? "tools" : undefined;
    },
    record(label, worked) {
      const s = stats[label] ?? { ok: 0, fail: 0 };
      stats[label] = s;
      if (worked) s.ok++;
      else s.fail++;
      onChange?.(stats);
    },
  };
}

export interface PlanResult {
  plan: Plan;
  usage: Usage;
  attempts: number;
  mode: "tools" | "json";
  /** Label of the model that produced the plan (differs from the first choice after a hop). */
  model: string;
  /** Models skipped on the way, with the reason. */
  hops?: { model: string; reason: string }[];
}

export interface PlanOptions {
  maxAttempts?: number;
  spec?: TaskSpec;
  /** Operations the router picked; defaults to the whole catalogue. */
  ops?: readonly OpSpec[];
  mode?: ToolMode;
  memory?: ToolModeMemory;
}

const ALL_OPS = OPS as unknown as OpSpec[];
const ASK_USER = "ask_user";
const toolName = (op: string) => op.replace(/\./g, "_");

export function toolsFor(ops: readonly OpSpec[]): Record<string, ToolSpec> {
  const tools: Record<string, ToolSpec> = {};
  for (const o of ops) tools[toolName(o.op)] = { description: o.doc, inputSchema: o.args };
  tools[ASK_USER] = {
    description: "Ask the user one short clarifying question instead of acting.",
    inputSchema: z.object({ question: z.string().min(1) }),
  };
  return tools;
}

/** Turn native tool calls into a validated Plan (same checks as the JSON path). */
export function planFromToolCalls(reply: ToolReply, ops: readonly OpSpec[]): Plan {
  const byTool = new Map(ops.map((o) => [toolName(o.op), o.op]));
  const text = reply.text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  let question: string | null = null;
  const steps: { op: string; args: unknown; why: string }[] = [];
  for (const c of reply.toolCalls) {
    if (c.name === ASK_USER) {
      const q = (c.input as { question?: unknown } | null)?.question;
      if (typeof q === "string") question = q;
      continue;
    }
    steps.push({ op: byTool.get(c.name) ?? c.name, args: c.input ?? {}, why: "" });
  }
  if (!steps.length && !question && text.endsWith("?")) question = text;
  if (!steps.length && !question)
    throw new PlanError("The model called no operations.", text || "(empty reply)");
  return validatePlan({
    summary: steps.length ? (text.split("\n")[0] ?? "") : "",
    question,
    steps,
  });
}

/**
 * Ask the model for a plan. Native tool calling first where the model supports it, JSON in the
 * prompt otherwise (or after native calling fails); one repair round if the reply is unusable.
 * Errors that mean "try the next model" (rate limit, outage, bad key) are rethrown for the
 * fallback chain.
 */
export async function planTask(
  llm: Llm,
  request: string,
  snap: Snapshot,
  opts: PlanOptions = {},
): Promise<PlanResult> {
  const { maxAttempts = 2, spec, mode = "auto", memory } = opts;
  const ops = opts.ops?.length ? opts.ops : ALL_OPS;
  const usage: Usage = { inputTokens: 0, outputTokens: 0, calls: 0 };
  const base = buildPrompt(request, snap, spec);

  const useNative = mode === "tools" || (mode === "auto" && memory?.get(llm.label) !== "json");
  if (useNative && llm.generateTools) {
    try {
      const reply = await llm.generateTools({
        instructions: buildToolInstructions(),
        prompt: base,
        tools: toolsFor(ops),
      });
      addUsage(usage, reply);
      const plan = planFromToolCalls(reply, ops);
      memory?.record(llm.label, true);
      return { plan, usage, attempts: 1, mode: "tools", model: llm.label };
    } catch (e) {
      if (e instanceof LlmError && e.hop) throw e;
      if (!(e instanceof PlanError) && !(e instanceof LlmError)) throw e;
      memory?.record(llm.label, false);
      if (mode === "tools") throw e;
      // Fall back to prompt-based JSON for this request.
    }
  }

  let instructions = buildInstructions(new Date(), ops);
  let prompt = base;
  let lastError: PlanError | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const reply = await llm.generate({ instructions, prompt });
    addUsage(usage, reply);
    try {
      return {
        plan: parsePlan(reply.text),
        usage,
        attempts: attempt,
        mode: "json",
        model: llm.label,
      };
    } catch (e) {
      if (!(e instanceof PlanError)) throw e;
      lastError = e;
      // The router may have been too narrow: the repair round sees every operation.
      instructions = buildInstructions(new Date(), ALL_OPS);
      prompt = buildRepairPrompt(
        `${base}\n\nYour previous reply:\n${reply.text.slice(0, 4000)}`,
        e.message,
      );
    }
  }
  throw lastError ?? new PlanError("No plan.");
}

/**
 * Fallback chain (§7.5): run `fn` on each model in turn, hopping on rate limits, outages, bad keys
 * and budget stops. Other errors (an unusable plan, a bad request) are the answer and stop here.
 */
export async function withFallback<T>(
  chain: readonly Llm[],
  fn: (llm: Llm) => Promise<T>,
): Promise<{ value: T; llm: Llm; hops: { model: string; reason: string }[] }> {
  if (!chain.length)
    throw new LlmError("error", "No model is set up. Open Settings → Models to pick one.");
  const hops: { model: string; reason: string }[] = [];
  let last: unknown;
  for (const llm of chain) {
    try {
      return { value: await fn(llm), llm, hops };
    } catch (e) {
      last = e;
      if (!(e instanceof LlmError) || !e.hop) throw e;
      hops.push({ model: llm.label, reason: e.message });
    }
  }
  const err = last as LlmError;
  throw new LlmError(
    err.kind,
    hops.length > 1
      ? `Every model in the fallback chain failed: ${hops.map((h) => h.reason).join(" · ")}`
      : err.message,
    err.label,
    err.status,
  );
}

/** Plan with the fallback chain; the result says which model answered and which were skipped. */
export async function planWithFallback(
  chain: readonly Llm[],
  request: string,
  snap: Snapshot,
  opts: PlanOptions = {},
): Promise<PlanResult> {
  const { value, hops } = await withFallback(chain, (llm) => planTask(llm, request, snap, opts));
  return hops.length ? { ...value, hops } : value;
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
  chain: readonly Llm[],
  request: string,
  snap: Snapshot,
  applied: Plan,
  errors: { cell: string; error: string; formula?: string | null }[],
  opts: Omit<PlanOptions, "spec" | "ops"> = {},
): Promise<PlanResult> {
  const note =
    `You already applied: ${applied.steps.map((s) => s.label).join("; ")}.\n` +
    `These cells now show errors: ${errors
      .slice(0, 20)
      .map((e) => `${e.cell} ${e.error}${e.formula ? ` (${e.formula})` : ""}`)
      .join("; ")}.\n` +
    "Return a plan that fixes these errors only.";
  return planWithFallback(chain, `${request}\n\n${note}`, snap, opts);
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
