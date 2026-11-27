import {
  type AgentSettings,
  type ApplyResult,
  applyPlan,
  buildChain,
  composeTask,
  createModeMemory,
  needsConfirm,
  type Plan,
  type PlanResult,
  planWithFallback,
  previewPlan,
  type Role,
  repairPlan,
  route,
  type Snapshot,
  type StepPreview,
  type StepResult,
  snapshot,
  type TaskSpec,
  toError,
  type Usage,
  type UsageEntry,
  undoRun,
  verifyRun,
} from "@autoexcel/agent";
import { useCallback, useEffect, useRef, useState } from "react";
import { bridge, secretFetch } from "./lib/native";
import { type HistoryEntry, loadHistory, loadLedger, saveHistory, saveLedger } from "./lib/storage";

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
      /** Model that produced the plan, models skipped before it, and how it called tools. */
      served: Pick<PlanResult, "model" | "hops" | "mode">;
      /** Estimated cost of this run's model calls so far (null: a price is unknown). */
      cost: number | null;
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

export function useAgent(
  settings: AgentSettings,
  updateSettings: (update: (s: AgentSettings) => AgentSettings) => void,
) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [ledger, setLedger] = useState<UsageEntry[]>(() => loadLedger());
  const started = useRef(0);
  // Read at call time, so a provider switch in Settings applies to the very next request.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const ledgerRef = useRef(ledger);
  ledgerRef.current = ledger;
  /** Cost accumulated by the run in progress. */
  const runCost = useRef<number | null>(0);

  useEffect(() => saveLedger(ledger), [ledger]);

  const onUsage = useCallback((e: UsageEntry) => {
    runCost.current = runCost.current === null || e.cost === null ? null : runCost.current + e.cost;
    setLedger((l) => [...l, e]);
  }, []);

  const chain = useCallback(
    (role: Role) =>
      buildChain(role, settingsRef.current, {
        makeFetch: secretFetch,
        ledger: ledgerRef.current,
        onUsage,
      }),
    [onUsage],
  );

  const planOptions = useCallback(() => {
    const s = settingsRef.current;
    const memory = createModeMemory(structuredClone(s.modeStats), (stats) =>
      updateSettings((cur) => ({ ...cur, modeStats: structuredClone(stats) })),
    );
    return { mode: s.toolMode, memory };
  }, [updateSettings]);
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
      served: Pick<PlanResult, "model" | "hops" | "mode">,
      extra: { spec?: TaskSpec; repairOf?: string } = {},
    ) => {
      if (plan.question && plan.steps.length === 0) {
        setPhase({ kind: "question", request, question: plan.question });
        return;
      }
      const previews = await previewPlan(bridge, plan, snap.workbook);
      setPhase({
        kind: "preview",
        request,
        plan,
        previews,
        snap,
        usage,
        served,
        cost: runCost.current,
        ...extra,
      });
    },
    [],
  );

  /** Plan from a composed TaskSpec (straight after composing, or after the confirm card). */
  const planSpec = useCallback(
    async (request: string, spec: TaskSpec, snap: Snapshot) => {
      try {
        setPhase({ kind: "thinking", request, stage: "planning" });
        const planners = chain("planner");
        // A quick classification on the fast model only when one is set; keywords otherwise.
        const router = settingsRef.current.roles.composer ? chain("composer")[0] : undefined;
        const { ops } = await route(request, { spec, router });
        const r = await planWithFallback(planners, request, snap, {
          spec,
          ops,
          ...planOptions(),
        });
        await showPlan(request, r.plan, snap, r.usage, r, { spec });
      } catch (e) {
        fail(e, request);
      }
    },
    [chain, planOptions, fail, showPlan],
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
      runCost.current = 0;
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
    const { request, plan, snap, usage, spec, served } = phase;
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
        model: served.model,
        steps: plan.steps.map((s) => s.label),
        status: result.failedAt === undefined ? "applied" : "partial",
        at: new Date().toISOString(),
        durationMs: Math.round(performance.now() - started.current),
        tokens: { input: usage.inputTokens, output: usage.outputTokens },
        cost: runCost.current,
        ...(served.hops?.length ? { hops: served.hops.map((h) => h.model) } : {}),
        ...(spec?.source === "voice" ? { source: "voice" as const } : {}),
      };
      recordHistory((h) => [entry, ...h]);
      setPhase({ kind: "done", request, plan, result, errors: verify.errors, entry, snap });
    } catch (e) {
      fail(e, request);
    }
  }, [phase, recordHistory, fail]);

  /** One AI repair attempt for error cells found by verify; shown as a new preview. */
  const repair = useCallback(async () => {
    if (phase.kind !== "done" || !phase.errors.length) return;
    const { request, plan, errors, snap, result } = phase;
    try {
      setPhase({ kind: "thinking", request, stage: "planning" });
      runCost.current = 0;
      const fix = await repairPlan(chain("planner"), request, snap, plan, errors, planOptions());
      await showPlan(request, fix.plan, snap, fix.usage, fix, { repairOf: result.runId });
    } catch (e) {
      fail(e, request);
    }
  }, [phase, chain, planOptions, fail, showPlan]);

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

  return { phase, history, ledger, busy, submit, confirm, apply, repair, undo, reset, showError };
}
