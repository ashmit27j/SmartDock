import {
  type ApplyResult,
  applyPlan,
  createLlm,
  type Plan,
  type ProviderSettings,
  planTask,
  previewPlan,
  repairPlan,
  type Snapshot,
  type StepPreview,
  type StepResult,
  snapshot,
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
  | { kind: "question"; request: string; question: string }
  | {
      kind: "preview";
      request: string;
      plan: Plan;
      previews: StepPreview[];
      snap: Snapshot;
      usage: Usage;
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
    async (request: string, plan: Plan, snap: Snapshot, usage: Usage, repairOf?: string) => {
      if (plan.question && plan.steps.length === 0) {
        setPhase({ kind: "question", request, question: plan.question });
        return;
      }
      const previews = await previewPlan(bridge, plan, snap.workbook);
      setPhase({ kind: "preview", request, plan, previews, snap, usage, repairOf });
    },
    [],
  );

  const submit = useCallback(
    async (request: string) => {
      if (!request.trim() || busy) return;
      started.current = performance.now();
      try {
        setPhase({ kind: "thinking", request, stage: "reading" });
        const snap = await snapshot(bridge);
        if (!snap.workbook) {
          setPhase({
            kind: "error",
            request,
            errorKind: "no_workbook",
            message: "Open a workbook in Excel first.",
          });
          return;
        }
        setPhase({ kind: "thinking", request, stage: "planning" });
        const llm = createLlm(provider, secretFetch);
        const { plan, usage } = await planTask(llm, request, snap);
        await showPlan(request, plan, snap, usage);
      } catch (e) {
        fail(e, request);
      }
    },
    [busy, provider, fail, showPlan],
  );

  const apply = useCallback(async () => {
    if (phase.kind !== "preview") return;
    const { request, plan, snap, usage } = phase;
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
      await showPlan(request, fix.plan, snap, fix.usage, result.runId);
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

  return { phase, history, busy, submit, apply, repair, undo, reset };
}
