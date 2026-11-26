import {
  type ApplyResult,
  applyPlan,
  composeTask,
  createLlm,
  needsConfirm,
  type Plan,
  type ProviderSettings,
  planTask,
  previewPlan,
  repairPlan,
  type Snapshot,
  type StepPreview,
  type StepResult,
  snapshot,
  type TaskSpec,
  toError,
  type Usage,
  undoRun,
  verifyRun,
} from "@autoexcel/agent";
import { useCallback, useRef, useState } from "react";
import { bridge, secretFetch } from "./lib/native";
import { type HistoryEntry, loadHistory, saveHistory } from "./lib/storage";

type VerifyError = { cell: string; error: string; formula?: string | null };

export type Phase =
  | { kind: "idle" }
  | { kind: "thinking"; request: string; stage: "reading" | "planning" }
  /** §6 step 6: the composed TaskSpec needs a look before planning (ambiguous or destructive voice request). */
  | { kind: "confirm"; request: string; spec: TaskSpec; snap: Snapshot; heardMs?: number }
  | { kind: "question"; request: string; question: string }
  | {
      kind: "preview";
      request: string;
      plan: Plan;
      previews: StepPreview[];
      snap: Snapshot;
      usage: Usage;
      spec?: TaskSpec;
      repairOf?: string;
    }
  | { kind: "applying"; request: string; plan: Plan; done: StepResult[] }
  | {
      kind: "done";
      request: string;
      plan: Plan;
      result: ApplyResult;
      errors: VerifyError[];
      entry: HistoryEntry;
      snap: Snapshot;
    }
  | { kind: "error"; request?: string; errorKind: string; message: string };

export function useAgent(provider: ProviderSettings) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const started = useRef(0);
  const busy = phase.kind === "thinking" || phase.kind === "applying";

  const recordHistory = useCallback((update: (h: HistoryEntry[]) => HistoryEntry[]) => {
    setHistory((h) => {
      const next = update(h);
      saveHistory(next);
      return next;
    });
  }, []);

  const fail = useCallback((e: unknown, request?: string) => {
    const err = toError(e);
    setPhase({ kind: "error", request, errorKind: err.kind, message: err.message });
  }, []);

  const showPlan = useCallback(
    async (
      request: string,
      plan: Plan,
      snap: Snapshot,
      usage: Usage,
      extra: { spec?: TaskSpec; repairOf?: string } = {},
    ) => {
      if (plan.question && plan.steps.length === 0) {
        setPhase({ kind: "question", request, question: plan.question });
        return;
      }
      const previews = await previewPlan(bridge, plan, snap.workbook);
      setPhase({ kind: "preview", request, plan, previews, snap, usage, ...extra });
    },
    [],
  );

  /** Plan from a composed TaskSpec (straight after composing, or after the confirm card). */
  const planSpec = useCallback(
    async (request: string, spec: TaskSpec, snap: Snapshot) => {
      try {
        setPhase({ kind: "thinking", request, stage: "planning" });
        const llm = createLlm(provider, secretFetch);
        const { plan, usage } = await planTask(llm, request, snap, { spec });
        await showPlan(request, plan, snap, usage, { spec });
      } catch (e) {
        fail(e, request);
      }
    },
    [provider, fail, showPlan],
  );

  /**
   * Text or voice → Compose (clean, ground, structure) → Confirm if needed → Plan.
   * `prefetched` is a snapshot started when the mic opened, so voice doesn't wait on Excel twice.
   */
  const submit = useCallback(
    async (
      request: string,
      opts: { source?: "text" | "voice"; prefetched?: Promise<Snapshot>; heardMs?: number } = {},
    ) => {
      if (!request.trim() || busy) return;
      started.current = performance.now();
      const source = opts.source ?? "text";
      try {
        setPhase({ kind: "thinking", request, stage: "reading" });
        const snap = await (opts.prefetched?.catch(() => snapshot(bridge)) ?? snapshot(bridge));
        if (!snap.workbook) {
          setPhase({
            kind: "error",
            request,
            errorKind: "no_workbook",
            message: "Open a workbook in Excel first.",
          });
          return;
        }
        const spec = composeTask(request, snap, { source });
        if (needsConfirm(spec)) {
          setPhase({ kind: "confirm", request, spec, snap, heardMs: opts.heardMs });
          return;
        }
        await planSpec(request, spec, snap);
      } catch (e) {
        fail(e, request);
      }
    },
    [busy, fail, planSpec],
  );

  const confirm = useCallback(
    async (spec: TaskSpec) => {
      if (phase.kind !== "confirm") return;
      await planSpec(phase.request, spec, phase.snap);
    },
    [phase, planSpec],
  );

  const apply = useCallback(async () => {
    if (phase.kind !== "preview") return;
    const { request, plan, snap, usage, spec } = phase;
    const done: StepResult[] = [];
    setPhase({ kind: "applying", request, plan, done });
    try {
      const result = await applyPlan(bridge, plan, {
        workbook: snap.workbook,
        label: request,
        onStep: (r) => {
          done.push(r);
          setPhase({ kind: "applying", request, plan, done: [...done] });
        },
      });
      const verify =
        result.failedAt === undefined
          ? await verifyRun(bridge, plan, snap.workbook)
          : { errors: [] };
      const entry: HistoryEntry = {
        runId: result.runId,
        request,
        summary: plan.summary,
        workbook: snap.workbook,
        model: `${provider.kind}/${provider.model}`,
        steps: plan.steps.map((s) => s.label),
        status: result.failedAt === undefined ? "applied" : "partial",
        at: new Date().toISOString(),
        durationMs: Math.round(performance.now() - started.current),
        tokens: { input: usage.inputTokens, output: usage.outputTokens },
        ...(spec?.source === "voice" ? { source: "voice" as const } : {}),
      };
      recordHistory((h) => [entry, ...h]);
      setPhase({ kind: "done", request, plan, result, errors: verify.errors, entry, snap });
    } catch (e) {
      fail(e, request);
    }
  }, [phase, provider, recordHistory, fail]);

  /** One AI repair attempt for error cells found by verify; shown as a new preview. */
  const repair = useCallback(async () => {
    if (phase.kind !== "done" || !phase.errors.length) return;
    const { request, plan, errors, snap, result } = phase;
    try {
      setPhase({ kind: "thinking", request, stage: "planning" });
      const llm = createLlm(provider, secretFetch);
      const fix = await repairPlan(llm, request, snap, plan, errors);
      await showPlan(request, fix.plan, snap, fix.usage, { repairOf: result.runId });
    } catch (e) {
      fail(e, request);
    }
  }, [phase, provider, fail, showPlan]);

  const undo = useCallback(
    async (runId?: string) => {
      const target = runId ?? history.find((h) => h.status !== "undone")?.runId;
      if (!target) return;
      try {
        const res = await undoRun(bridge, target);
        recordHistory((h) => h.map((e) => (e.runId === target ? { ...e, status: "undone" } : e)));
        if (res.failures.length)
          setPhase({
            kind: "error",
            errorKind: "undo_partial",
            message: `Undo finished with ${res.failures.length} problem(s): ${res.failures.map((f) => f.error).join("; ")}`,
          });
        else setPhase({ kind: "idle" });
      } catch (e) {
        fail(e);
      }
    },
    [history, recordHistory, fail],
  );

  const reset = useCallback(() => setPhase({ kind: "idle" }), []);

  /** Surface a problem that happened outside a run (e.g. the microphone). */
  const showError = useCallback(
    (errorKind: string, message: string) => setPhase({ kind: "error", errorKind, message }),
    [],
  );

  return { phase, history, busy, submit, confirm, apply, repair, undo, reset, showError };
}
