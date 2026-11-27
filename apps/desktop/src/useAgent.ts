import {
  type AgentSettings,
  type ApplyResult,
  applyPlan,
  buildChain,
  composeTask,
  createModeMemory,
  explainFormula,
  isPrivateColumn,
  lintVba,
  MASK,
  type MacroDraft,
  modelView,
  needsConfirm,
  OPS,
  type OpSpec,
  type Plan,
  type PlanResult,
  planRisk,
  planWithFallback,
  previewPlan,
  type Role,
  repairPlan,
  route,
  SHEETS_OPS,
  type Snapshot,
  type StepPreview,
  type StepResult,
  snapshot,
  type TaskSpec,
  toError,
  type Usage,
  type UsageEntry,
  undoRun,
  validatePlan,
  verifyRun,
  withFallback,
  writeMacro,
} from "@smartdock/agent";
import {
  type BuiltinTool,
  buildToolPlan,
  CommandError,
  parseArgs,
  parseBox,
  parseCommand,
  TOOL_BY_ID,
  type ToolArgs,
  toolPrompt,
} from "@smartdock/commands";
import {
  addButton,
  type ButtonTarget,
  bindVars,
  chainFromRecording,
  dismissSuggestion,
  expandChain,
  fillTemplate,
  findInvocation,
  importPack,
  type Library,
  type Pack,
  parseKeySequence,
  type Recipe,
  type RecordedStep,
  recipeFromRequest,
  suggestButton,
  upsertRecipe,
} from "@smartdock/recipes";
import { useCallback, useEffect, useRef, useState } from "react";
import { bridge, secretFetch, shell } from "./lib/native";
import {
  type HistoryEntry,
  loadHistory,
  loadLedger,
  type Prefs,
  saveHistory,
  saveLedger,
} from "./lib/storage";

const SHEETS_OPS_SET = new Set<string>(SHEETS_OPS);
const OPS_ALL = OPS as unknown as OpSpec[];

type VerifyError = { cell: string; error: string; formula?: string | null };

/** Read-only tools return a table: {title, columns, rows}. */
export interface Report {
  title: string;
  columns: string[];
  rows: unknown[][];
}

/** A one-step fix offered by the health check. */
export interface Fix {
  op: string;
  args: Record<string, unknown>;
  issue: string;
}

export interface MacroInfo {
  workbook: string;
  module: string;
  name: string;
  macro: string;
  code: string;
}

/** What a macro card would run: generated/stored code, or a named macro in a workbook. */
export type MacroSource =
  | { kind: "code"; code: string; entry: string; name?: string }
  | { kind: "macro"; macro: string; code?: string };

export interface ChainStepState {
  label: string;
  state: "pending" | "running" | "ok" | "failed";
  error?: string;
}

type Served = Pick<PlanResult, "model" | "hops" | "mode">;
const BUILTIN: Served = { model: "Built-in tool", mode: "tools" };
const ZERO: Usage = { inputTokens: 0, outputTokens: 0, calls: 0 };

export type Phase =
  | { kind: "idle" }
  | { kind: "thinking"; request: string; stage: "reading" | "planning" | "writing" | "running" }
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
      served: Served;
      /** Estimated cost of this run's model calls so far (null: a price is unknown). */
      cost: number | null;
      /** Set when a toolbar button / command made the plan (no model call). */
      via?: string;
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
      /** §7.2: offer a one-click button for a request that keeps coming back. */
      suggest?: string;
    }
  /** A text answer (Explain Formula, checkpoint path, macro result). */
  | { kind: "answer"; request: string; title: string; text?: string; path?: string }
  | { kind: "macroAsk"; request: string }
  | { kind: "macroPick"; request: string; macros: MacroInfo[] }
  | {
      kind: "macro";
      request: string;
      source: MacroSource;
      warnings: string[];
      /** Recipe it came from (already saved) — hides "Save as button". */
      recipeId?: string;
    }
  /** A recipe needs values for its {variables}. */
  | {
      kind: "vars";
      request: string;
      recipe: Recipe;
      values: Record<string, string>;
      missing: string[];
    }
  | {
      kind: "chain";
      request: string;
      recipe: Recipe;
      steps: ButtonTarget[];
      status: ChainStepState[];
      stage: "confirm" | "running" | "done" | "failed";
      runId?: string;
      /** Code of macro steps, shown before the chain runs. */
      macros: { name: string; code: string }[];
    }
  | { kind: "install"; request: string; pack: Pack; from: string }
  | { kind: "error"; request?: string; errorKind: string; message: string };

interface OpEnvelope<T> {
  ok: boolean;
  result: T;
}

export interface AgentContext {
  library: Library;
  updateLibrary: (update: (lib: Library) => Library) => void;
  prefs: Prefs;
}

const stepLabel = (t: ButtonTarget) => (t.kind === "tool" ? t.tool.name : t.recipe.name);

export function useAgent(
  settings: AgentSettings,
  updateSettings: (update: (s: AgentSettings) => AgentSettings) => void,
  ctx: AgentContext,
) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // Run history is kept on disk only when the user chose that in setup (Settings → Privacy);
  // otherwise it lives for this session (undo itself is journaled by the bridge).
  const [history, setHistory] = useState<HistoryEntry[]>(() =>
    ctx.prefs.saveHistory ? loadHistory() : [],
  );
  /** Steps captured by Record Steps (null when not recording). */
  const [recording, setRecording] = useState<RecordedStep[] | null>(null);
  const recordingRef = useRef(recording);
  recordingRef.current = recording;
  /** Scheduled Refresh: minutes between refreshes, null when off. */
  const [refreshEvery, setRefreshEvery] = useState<number | null>(null);
  const [ledger, setLedger] = useState<UsageEntry[]>(() => loadLedger());
  /** A short status line under the pill (key sequence sent, button saved…). */
  const [notice, setNotice] = useState<string | null>(null);
  const started = useRef(0);
  // Read at call time, so a provider switch in Settings applies to the very next request.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const ledgerRef = useRef(ledger);
  ledgerRef.current = ledger;
  const historyRef = useRef(history);
  historyRef.current = history;
  /** Cost accumulated by the run in progress. */
  const runCost = useRef<number | null>(0);
  const busyRef = useRef(false);

  useEffect(() => saveLedger(ledger), [ledger]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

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

  /** What the role's models may see of the workbook (Settings → Privacy). */
  const forModel = useCallback(
    (snap: Snapshot, role: Role = "planner") => modelView(snap, role, settingsRef.current),
    [],
  );

  /** A cell whose column is private, when the role's chain needs redaction. */
  const privateCell = useCallback((address: string, snap: Snapshot, role: Role) => {
    if (modelView(snap, role, settingsRef.current) === snap) return false;
    const letter = /!?\$?([A-Z]{1,3})\$?\d+$/i.exec(address)?.[1]?.toUpperCase() ?? "";
    const header = snap.preview?.columns.find((c) => c.column === letter)?.header;
    return isPrivateColumn(settingsRef.current.privacy, letter, header);
  }, []);

  const planOptions = useCallback(() => {
    const s = settingsRef.current;
    const memory = createModeMemory(structuredClone(s.modeStats), (stats) =>
      updateSettings((cur) => ({ ...cur, modeStats: structuredClone(stats) })),
    );
    return { mode: s.toolMode, memory };
  }, [updateSettings]);
  const busy =
    phase.kind === "thinking" ||
    phase.kind === "applying" ||
    (phase.kind === "chain" && phase.stage === "running");
  busyRef.current = busy;

  const recordHistory = useCallback((update: (h: HistoryEntry[]) => HistoryEntry[]) => {
    setHistory((h) => {
      const next = update(h);
      if (ctxRef.current.prefs.saveHistory) saveHistory(next);
      historyRef.current = next;
      return next;
    });
  }, []);

  const fail = useCallback((e: unknown, request?: string) => {
    const err = e instanceof CommandError ? { kind: "command", message: e.message } : toError(e);
    setPhase({ kind: "error", request, errorKind: err.kind, message: err.message });
  }, []);

  /** Apply a plan (from a preview or straight from a safe toolbar button) and show the result. */
  const applyAndReport = useCallback(
    async (p: {
      request: string;
      plan: Plan;
      snap: Snapshot;
      usage: Usage;
      served: Served;
      spec?: TaskSpec;
      via?: string;
    }) => {
      const { request, plan, snap, usage, spec, served, via } = p;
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
          ...(via ? { via } : {}),
        };
        const nextHistory = [entry, ...historyRef.current];
        recordHistory(() => nextHistory);
        const suggest =
          !via && result.failedAt === undefined
            ? (suggestButton(nextHistory, ctxRef.current.library, request) ?? undefined)
            : undefined;
        setPhase({
          kind: "done",
          request,
          plan,
          result,
          errors: verify.errors,
          entry,
          snap,
          ...(suggest ? { suggest } : {}),
        });
      } catch (e) {
        fail(e, request);
      }
    },
    [recordHistory, fail],
  );

  const showPlan = useCallback(
    async (
      request: string,
      plan: Plan,
      snap: Snapshot,
      usage: Usage,
      served: Served,
      extra: { spec?: TaskSpec; repairOf?: string; via?: string } = {},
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
        const routed = (await route(request, { spec, router })).ops;
        // A Google Sheet supports a subset of operations: plan only with those.
        const ops =
          snap.app === "sheets"
            ? (routed.some((o) => SHEETS_OPS_SET.has(o.op)) ? routed : OPS_ALL).filter((o) =>
                SHEETS_OPS_SET.has(o.op),
              )
            : routed;
        const r = await planWithFallback(planners, request, forModel(snap), {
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

  /** Compose → (confirm) → plan, for text that is a request for the AI. */
  const planRequest = useCallback(
    async (request: string, snap: Snapshot, source: "text" | "voice", heardMs?: number) => {
      const spec = composeTask(request, snap, { source });
      if (needsConfirm(spec)) {
        setPhase({ kind: "confirm", request, spec, snap, heardMs });
        return;
      }
      await planSpec(request, spec, snap);
    },
    [planSpec],
  );

  // ---------- built-in tools (§7.3, §7.4) ----------

  /** A deterministic plan: applied at once when every step is safe, otherwise previewed. */
  const runDraft = useCallback(
    async (request: string, plan: Plan, snap: Snapshot, via: string) => {
      if (ctxRef.current.prefs.autoApplySafe && planRisk(plan) === "safe")
        await applyAndReport({ request, plan, snap, usage: ZERO, served: BUILTIN, via });
      else await showPlan(request, plan, snap, ZERO, BUILTIN, { via });
    },
    [applyAndReport, showPlan],
  );

  const writeMacroFlow = useCallback(
    async (request: string, what: string, snap: Snapshot) => {
      setPhase({ kind: "thinking", request, stage: "writing" });
      const { value } = await withFallback(chain("planner"), (llm) =>
        writeMacro(llm, what, forModel(snap)),
      );
      const draft: MacroDraft = value;
      setPhase({
        kind: "macro",
        request,
        source: { kind: "code", code: draft.code, entry: draft.entry },
        warnings: draft.warnings,
      });
    },
    [chain],
  );

  const runTool = useCallback(
    async (tool: BuiltinTool, args: ToolArgs, snap: Snapshot, request: string) => {
      const action = tool.action;
      switch (action.kind) {
        case "plan":
          await runDraft(request, buildToolPlan(tool, args, snap), snap, `tool:${tool.id}`);
          return;
        case "ai":
          await planRequest(toolPrompt(tool, args, snap), snap, "text");
          return;
        case "explain": {
          const sel = snap.selection ? parseBox(snap.selection) : null;
          if (!sel) throw new CommandError("Select the cell with the formula first.");
          const cell = `${snap.selection?.slice(0, snap.selection.lastIndexOf("!"))}!${
            snap.selection?.slice(snap.selection.lastIndexOf("!") + 1).split(":")[0]
          }`;
          const res = await bridge.call<
            OpEnvelope<{ values: unknown[][]; formulas?: unknown[][] }>
          >("read.range", { range: cell, formulas: true, workbook: snap.workbook });
          const formula = res.result.formulas?.[0]?.[0];
          if (typeof formula !== "string" || !formula.startsWith("="))
            throw new CommandError(`${cell} has no formula. Select a cell that has one.`);
          setPhase({ kind: "thinking", request, stage: "writing" });
          const { value } = await withFallback(chain("explainer"), (llm) =>
            explainFormula(
              llm,
              {
                address: cell,
                formula,
                value: privateCell(cell, snap, "explainer") ? MASK : res.result.values?.[0]?.[0],
              },
              forModel(snap, "explainer"),
            ),
          );
          setPhase({ kind: "answer", request, title: formula, text: value.text });
          return;
        }
        case "checkpoint": {
          const res = await bridge.call<{ path: string }>("journal.checkpoint", {});
          setPhase({
            kind: "answer",
            request,
            title: "Safety copy saved",
            text: "The open workbook is unchanged. Open the copy any time to get this version back.",
            path: res.path,
          });
          return;
        }
        case "macroWriter":
          if (args.raw.trim()) await writeMacroFlow(request, args.raw, snap);
          else setPhase({ kind: "macroAsk", request });
          return;
        case "runMacro": {
          const res = await bridge.call<OpEnvelope<{ macros: MacroInfo[] }>>("vba.list", {});
          setPhase({ kind: "macroPick", request, macros: res.result.macros });
          return;
        }
        case "scheduleRefresh": {
          const words = `${args.alias ?? ""} ${args.raw}`.toLowerCase();
          setPhase({ kind: "idle" });
          if (/\b(stop|off|cancel)\b/.test(words)) {
            setRefreshEvery(null);
            setNotice("Scheduled refresh stopped");
            return;
          }
          const minutes = Math.min(Math.max(args.number ?? 15, 1), 24 * 60);
          setRefreshEvery(minutes);
          setNotice(`Refreshing all data every ${minutes} min · say “stop refreshing” to end it`);
          return;
        }
        case "record": {
          const words = `${args.alias ?? ""} ${args.raw}`.toLowerCase();
          const steps = recordingRef.current;
          setPhase({ kind: "idle" });
          if (steps === null || /\bstart\b/.test(words)) {
            setRecording([]);
            setNotice("Recording · run your steps, then type or say “stop recording”");
            return;
          }
          setRecording(null);
          if (!steps.length) {
            setNotice("Recording stopped · nothing was recorded");
            return;
          }
          const name = /\bas\s+(.+)$/i.exec(args.raw)?.[1]?.trim();
          const res = chainFromRecording(ctxRef.current.library, steps, name);
          ctxRef.current.updateLibrary(() => res.lib);
          setPhase({
            kind: "answer",
            request,
            title: `Saved “${res.recipe.name}”`,
            text: `${steps.length} step${steps.length > 1 ? "s" : ""}: ${steps.map((s) => s.label).join(" → ")}. It's on your toolbar now: one click replays it, and one Undo reverts the whole run.`,
          });
          return;
        }
      }
    },
    [runDraft, planRequest, chain, writeMacroFlow],
  );

  // ---------- recipes (§7.2) ----------

  const runRecipe = useCallback(
    async (
      recipe: Recipe,
      rest: string,
      snap: Snapshot,
      values: Record<string, string> = {},
    ): Promise<void> => {
      const request = recipe.name;
      const positional = rest.trim() ? rest.trim().split(/\s+/) : [];
      switch (recipe.type) {
        case "builtin":
        case "ai": {
          const bound = bindVars(recipe, { positional, values, selection: snap.selection });
          if (bound.missing.length) {
            setPhase({
              kind: "vars",
              request,
              recipe,
              values: bound.values,
              missing: bound.missing,
            });
            return;
          }
          if (recipe.type === "ai") {
            await planRequest(fillTemplate(recipe.body.prompt, bound.values), snap, "text");
            return;
          }
          const tool = TOOL_BY_ID.get(recipe.body.tool);
          if (!tool)
            throw new CommandError(`“${recipe.name}” uses an unknown tool: ${recipe.body.tool}.`);
          const raw = fillTemplate(recipe.body.args, bound.values);
          const args = parseArgs(raw, tool, snap);
          if (!args) throw new CommandError(`“${recipe.name}”: ${tool.name} can't use “${raw}”.`);
          await runTool(tool, args, snap, request);
          return;
        }
        case "macro": {
          let source: MacroSource;
          if (recipe.body.code) {
            const entry = /^\s*(?:Public\s+)?Sub\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*\)/im.exec(
              recipe.body.code,
            )?.[1];
            if (!entry) throw new CommandError(`“${recipe.name}” has no Sub to run.`);
            source = { kind: "code", code: recipe.body.code, entry, name: recipe.name };
          } else {
            const macro = recipe.body.macro as string;
            let code: string | undefined;
            try {
              const list = await bridge.call<OpEnvelope<{ macros: MacroInfo[] }>>("vba.list", {});
              code = list.result.macros.find((m) => m.macro === macro)?.code;
            } catch {
              // Code view needs VBA project access; the macro can still run by name.
            }
            source = { kind: "macro", macro, ...(code ? { code } : {}) };
          }
          setPhase({
            kind: "macro",
            request,
            source,
            warnings: source.kind === "code" || source.code ? lintVba(source.code ?? "") : [],
            recipeId: recipe.id,
          });
          return;
        }
        case "keys": {
          const chords = parseKeySequence(recipe.body.keys);
          await shell.sendKeys(chords);
          setPhase({ kind: "idle" });
          setNotice(`Sent ${recipe.body.keys} to Excel`);
          return;
        }
        case "chain": {
          const steps = expandChain(ctxRef.current.library, recipe);
          const macros = steps.flatMap((s) =>
            s.kind === "recipe" && s.recipe.type === "macro"
              ? [{ name: s.recipe.name, code: s.recipe.body.code ?? `Runs ${s.recipe.body.macro}` }]
              : [],
          );
          setPhase({
            kind: "chain",
            request,
            recipe,
            steps,
            macros,
            stage: "confirm",
            status: steps.map((s) => ({ label: stepLabel(s), state: "pending" })),
          });
          return;
        }
      }
    },
    [planRequest, runTool],
  );

  /** While Record Steps is on, remember what ran (the record/refresh controls aren't steps). */
  const record = useCallback((step: RecordedStep) => {
    if (recordingRef.current === null) return;
    if (step.kind === "tool" && (step.tool === "record-steps" || step.tool === "scheduled-refresh"))
      return;
    setRecording((r) => (r === null || r.length >= 20 ? r : [...r, step]));
  }, []);

  // Scheduled Refresh: refresh all on a timer, skipped while a run is in progress.
  useEffect(() => {
    if (!refreshEvery) return;
    const t = window.setInterval(() => {
      if (busyRef.current) return;
      void bridge
        .call<{ result?: { note?: string } }>("workbook.refreshAll", {})
        .then((r) => setNotice(r.result?.note ?? "Data refreshed"))
        .catch((e) =>
          setNotice(`Scheduled refresh failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }, refreshEvery * 60_000);
    return () => window.clearInterval(t);
  }, [refreshEvery]);

  /**
   * Text or voice → recipe / one-word command (no model) → otherwise Compose (clean, ground,
   * structure) → Confirm if needed → Plan. `prefetched` is a snapshot started when the mic opened.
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
        const inv = findInvocation(request, ctxRef.current.library, source);
        if (inv) {
          if (inv.target.kind === "recipe") {
            record({ kind: "recipe", id: inv.target.recipe.id, label: inv.target.recipe.name });
            await runRecipe(inv.target.recipe, inv.rest, snap);
          }
          return;
        }
        const cmd = parseCommand(request, snap);
        if (cmd) {
          record({ kind: "tool", tool: cmd.tool.id, args: cmd.args.raw, label: request.trim() });
          await runTool(cmd.tool, cmd.args, snap, request);
          return;
        }
        if (request.trim().startsWith("/")) {
          const word = request.trim().slice(1).split(/\s+/)[0];
          throw new CommandError(
            `There's no command “/${word}”. Open the toolbar library to see what's available, or type the request without the slash.`,
          );
        }
        record({ kind: "ai", prompt: request, label: request.trim().slice(0, 40) });
        await planRequest(request, snap, source, opts.heardMs);
      } catch (e) {
        fail(e, request);
      }
    },
    [busy, fail, planRequest, runRecipe, runTool, record],
  );

  /** A toolbar button: Tool Library tool or recipe, on the current selection. */
  const runButton = useCallback(
    async (target: ButtonTarget) => {
      if (busy) return;
      const request = stepLabel(target);
      started.current = performance.now();
      runCost.current = 0;
      try {
        setPhase({ kind: "thinking", request, stage: "reading" });
        const snap = await snapshot(bridge);
        if (!snap.workbook) throw new CommandError("Open a workbook in Excel first.");
        if (target.kind === "tool") {
          record({ kind: "tool", tool: target.tool.id, args: "", label: target.tool.name });
          await runTool(target.tool, { columns: [], raw: "" }, snap, request);
        } else {
          record({ kind: "recipe", id: target.recipe.id, label: target.recipe.name });
          await runRecipe(target.recipe, "", snap);
        }
      } catch (e) {
        fail(e, request);
      }
    },
    [busy, runTool, runRecipe, fail, record],
  );

  const submitVars = useCallback(
    async (values: Record<string, string>) => {
      if (phase.kind !== "vars") return;
      const { recipe } = phase;
      try {
        setPhase({ kind: "thinking", request: recipe.name, stage: "reading" });
        await runRecipe(recipe, "", await snapshot(bridge), values);
      } catch (e) {
        fail(e, recipe.name);
      }
    },
    [phase, runRecipe, fail],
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
    await applyAndReport(phase);
  }, [phase, applyAndReport]);

  /** A health-check "Fix" button: one step, previewed like any plan. */
  const runFix = useCallback(
    async (fix: Fix) => {
      try {
        started.current = performance.now();
        setPhase({ kind: "thinking", request: fix.issue, stage: "reading" });
        const snap = await snapshot(bridge);
        await showPlan(
          fix.issue,
          validatePlan({ summary: `Fix: ${fix.issue}`, steps: [{ op: fix.op, args: fix.args }] }),
          snap,
          ZERO,
          BUILTIN,
          { via: "health-fix" },
        );
      } catch (e) {
        fail(e, fix.issue);
      }
    },
    [showPlan, fail],
  );

  /** One AI repair attempt for error cells found by verify; shown as a new preview. */
  const repair = useCallback(async () => {
    if (phase.kind !== "done" || !phase.errors.length) return;
    const { request, plan, errors, snap, result } = phase;
    try {
      setPhase({ kind: "thinking", request, stage: "planning" });
      runCost.current = 0;
      const fix = await repairPlan(
        chain("planner"),
        request,
        forModel(snap),
        plan,
        errors,
        planOptions(),
      );
      await showPlan(request, fix.plan, snap, fix.usage, fix, { repairOf: result.runId });
    } catch (e) {
      fail(e, request);
    }
  }, [phase, chain, planOptions, fail, showPlan]);

  // ---------- macros ----------

  const writeMacroFromText = useCallback(
    async (what: string) => {
      try {
        const snap = await snapshot(bridge);
        await writeMacroFlow(what, what, snap);
      } catch (e) {
        fail(e, what);
      }
    },
    [writeMacroFlow, fail],
  );

  /** Run a macro the user has just reviewed: safety copy, one-time token, run. */
  const runMacroSource = useCallback(async (source: MacroSource, workbook?: string | null) => {
    const checkpoint = await bridge.call<{ path: string }>("journal.checkpoint", {});
    const body = source.kind === "code" ? { code: source.code } : { macro: source.macro };
    const token = await bridge.call<OpEnvelope<{ confirmToken: string }>>("vba.prepare", body);
    await bridge.call(source.kind === "code" ? "vba.runCode" : "vba.run", {
      ...body,
      ...(source.kind === "code" ? { entry: source.entry } : {}),
      ...(workbook ? { workbook } : {}),
      confirmToken: token.result.confirmToken,
    });
    return checkpoint.path;
  }, []);

  const runMacro = useCallback(async () => {
    if (phase.kind !== "macro") return;
    const { request, source } = phase;
    try {
      setPhase({ kind: "thinking", request, stage: "running" });
      const path = await runMacroSource(source);
      setPhase({
        kind: "answer",
        request,
        title: "Macro finished",
        text: "Excel can't undo a macro. A safety copy of the workbook from just before it ran was saved here:",
        path,
      });
    } catch (e) {
      fail(e, request);
    }
  }, [phase, runMacroSource, fail]);

  const pickMacro = useCallback((m: MacroInfo) => {
    setPhase({
      kind: "macro",
      request: `${m.name} (${m.workbook})`,
      source: { kind: "macro", macro: m.macro, code: m.code },
      warnings: lintVba(m.code),
    });
  }, []);

  /** Keep a reviewed macro as a toolbar button (stored code or a macro name). */
  const saveMacro = useCallback(
    (name: string) => {
      if (phase.kind !== "macro") return;
      const { source } = phase;
      ctxRef.current.updateLibrary((lib) => {
        const { id } = recipeFromRequest(lib, name);
        const { lib: next, recipe } = upsertRecipe(lib, {
          id,
          name,
          icon: "file-code",
          type: "macro",
          body: source.kind === "code" ? { code: source.code } : { macro: source.macro },
        });
        return addButton(next, next.active, recipe.id);
      });
      setPhase({ ...phase, recipeId: "saved" });
      setNotice(`Saved “${name}” to your toolbar`);
    },
    [phase],
  );

  // ---------- chains ----------

  const runChain = useCallback(async () => {
    if (phase.kind !== "chain" || phase.stage !== "confirm") return;
    const { recipe, steps, request } = phase;
    const status: ChainStepState[] = steps.map((s) => ({ label: stepLabel(s), state: "pending" }));
    const set = (stage: "running" | "done" | "failed", runId?: string) =>
      setPhase({
        ...phase,
        stage,
        status: status.map((s) => ({ ...s })),
        ...(runId ? { runId } : {}),
      });
    started.current = performance.now();
    runCost.current = 0;
    const usage: Usage = { inputTokens: 0, outputTokens: 0, calls: 0 };
    let runId: string | undefined;
    let workbook: string | null = null;
    const labels: string[] = [];
    set("running");
    for (const [i, target] of steps.entries()) {
      const st = status[i] as ChainStepState;
      st.state = "running";
      set("running", runId);
      try {
        const snap = await snapshot(bridge);
        if (!snap.workbook) throw new CommandError("Open a workbook in Excel first.");
        workbook ??= snap.workbook;
        runId ??= (
          await bridge.call<{ runId: string }>("journal.beginRun", {
            label: recipe.name,
            workbook,
          })
        ).runId;
        let plan: Plan | null = null;
        const tool =
          target.kind === "tool"
            ? target.tool
            : target.recipe.type === "builtin"
              ? TOOL_BY_ID.get(target.recipe.body.tool)
              : undefined;
        if (tool) {
          const raw =
            target.kind === "recipe" && target.recipe.type === "builtin"
              ? target.recipe.body.args
              : "";
          const args = parseArgs(raw, tool, snap) ?? { columns: [], raw };
          if (tool.action.kind === "plan") plan = buildToolPlan(tool, args, snap);
          else if (tool.action.kind === "ai") {
            const prompt = toolPrompt(tool, args, snap);
            const r = await planWithFallback(chain("planner"), prompt, forModel(snap), {
              spec: composeTask(prompt, snap),
              ...planOptions(),
            });
            plan = r.plan;
            usage.inputTokens += r.usage.inputTokens;
            usage.outputTokens += r.usage.outputTokens;
          } else if (tool.action.kind === "checkpoint") {
            await bridge.call("journal.checkpoint", {});
          } else throw new CommandError(`${tool.name} can't run inside a chain.`);
        } else if (target.kind === "recipe") {
          const r = target.recipe;
          if (r.type === "ai") {
            const { values, missing } = bindVars(r, { selection: snap.selection });
            if (missing.length)
              throw new CommandError(
                `“${r.name}” needs ${missing.join(", ")}; it can't run inside a chain.`,
              );
            const prompt = fillTemplate(r.body.prompt, values);
            const res = await planWithFallback(chain("planner"), prompt, forModel(snap), {
              spec: composeTask(prompt, snap),
              ...planOptions(),
            });
            plan = res.plan;
            usage.inputTokens += res.usage.inputTokens;
            usage.outputTokens += res.usage.outputTokens;
          } else if (r.type === "keys") {
            await shell.sendKeys(parseKeySequence(r.body.keys));
          } else if (r.type === "macro") {
            const source: MacroSource = r.body.code
              ? {
                  kind: "code",
                  code: r.body.code,
                  entry:
                    /^\s*(?:Public\s+)?Sub\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*\)/im.exec(
                      r.body.code,
                    )?.[1] ?? "",
                }
              : { kind: "macro", macro: r.body.macro as string };
            await runMacroSource(source, snap.workbook);
          }
        }
        if (plan) {
          if (plan.question && !plan.steps.length)
            throw new CommandError(`The AI asked: ${plan.question}`);
          const res = await applyPlan(bridge, plan, { workbook, runId, label: recipe.name });
          if (res.failedAt !== undefined)
            throw new Error(res.steps[res.failedAt]?.error?.message ?? "A step failed.");
          labels.push(...plan.steps.map((s) => s.label));
        } else labels.push(st.label);
        st.state = "ok";
      } catch (e) {
        st.state = "failed";
        st.error = e instanceof CommandError ? e.message : toError(e).message;
        if (recipe.type === "chain" && recipe.body.stopOnError) break;
      }
    }
    const failed = status.some((s) => s.state === "failed");
    if (runId) {
      const entry: HistoryEntry = {
        runId,
        request,
        summary: recipe.name,
        workbook,
        model: usage.inputTokens ? "Chain (AI steps)" : "Built-in tool",
        steps: labels,
        status: failed ? "partial" : "applied",
        at: new Date().toISOString(),
        durationMs: Math.round(performance.now() - started.current),
        tokens: { input: usage.inputTokens, output: usage.outputTokens },
        cost: runCost.current,
        via: `chain:${recipe.id}`,
      };
      recordHistory((h) => [entry, ...h]);
    }
    set(failed ? "failed" : "done", runId);
  }, [phase, chain, planOptions, recordHistory, runMacroSource]);

  // ---------- packs, suggestions ----------

  const showInstall = useCallback((pack: Pack, from: string) => {
    setPhase({ kind: "install", request: `Install “${pack.name}”`, pack, from });
  }, []);

  const install = useCallback(() => {
    if (phase.kind !== "install") return;
    const { pack } = phase;
    ctxRef.current.updateLibrary((lib) => importPack(lib, pack).lib);
    setPhase({ kind: "idle" });
    setNotice(`Installed “${pack.name}”`);
  }, [phase]);

  const saveSuggestion = useCallback((request: string) => {
    ctxRef.current.updateLibrary((lib) => {
      const recipe = recipeFromRequest(lib, request);
      const next = upsertRecipe(lib, recipe).lib;
      return addButton(next, next.active, recipe.id);
    });
    setPhase((p) => (p.kind === "done" ? { ...p, suggest: undefined } : p));
    setNotice("Saved as a toolbar button");
  }, []);

  const dismissSuggest = useCallback((request: string) => {
    ctxRef.current.updateLibrary((lib) => dismissSuggestion(lib, request));
    setPhase((p) => (p.kind === "done" ? { ...p, suggest: undefined } : p));
  }, []);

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

  return {
    phase,
    history,
    ledger,
    busy,
    recording,
    refreshEvery,
    notice,
    setNotice,
    submit,
    runButton,
    submitVars,
    confirm,
    apply,
    runFix,
    repair,
    undo,
    reset,
    showError,
    writeMacroFromText,
    runMacro,
    pickMacro,
    saveMacro,
    runChain,
    showInstall,
    install,
    saveSuggestion,
    dismissSuggest,
  };
}
