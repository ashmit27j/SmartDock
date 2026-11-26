import type { TaskSpec } from "@autoexcel/agent";
import { planRisk } from "@autoexcel/agent";
import { Button } from "@autoexcel/ui";
import { AlertTriangle, CheckCircle2, HelpCircle, LoaderCircle, Undo2, Wrench } from "lucide-react";
import type { Phase } from "../useAgent";
import { ConfirmCard } from "./ConfirmCard";
import { PlanCard, RiskBadge } from "./PlanCard";

const FRIENDLY: Record<string, string> = {
  excel_not_running: "Excel isn't running. Open a workbook and try again.",
  bridge_missing:
    "The Excel bridge isn't installed. Build it with: dotnet build bridge/ExcelBridge",
  no_desktop: "Run inside the AutoExcel desktop app to reach Excel.",
  no_speech: "Didn't catch that. Hold the mic (or Ctrl+Alt+Space) while you speak.",
};

export function RunView({
  phase,
  onApply,
  onConfirm,
  onCancel,
  onUndo,
  onRepair,
  onOpenSettings,
}: {
  phase: Exclude<Phase, { kind: "idle" }>;
  onApply: () => void;
  onConfirm: (spec: TaskSpec) => void;
  onCancel: () => void;
  onUndo: (runId: string) => void;
  onRepair: () => void;
  onOpenSettings: () => void;
}) {
  switch (phase.kind) {
    case "thinking":
      return (
        <div role="status" className="flex items-center gap-2 py-6 text-ui text-muted">
          <LoaderCircle
            className="size-4 animate-spin text-accent motion-reduce:animate-none"
            aria-hidden
          />
          {phase.stage === "reading" ? "Reading the workbook…" : "Planning the changes…"}
        </div>
      );

    case "confirm":
      return (
        <ConfirmCard
          spec={phase.spec}
          snap={phase.snap}
          heardMs={phase.heardMs}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      );

    case "question":
      return (
        <div className="rounded-card border border-border bg-surface-2 p-3">
          <p className="flex items-start gap-2 text-ui text-fg">
            <HelpCircle className="mt-px size-4 shrink-0 text-info" aria-hidden />
            {phase.question}
          </p>
          <p className="mt-2 text-xs text-muted">
            Type your answer in the box above, with your original request.
          </p>
        </div>
      );

    case "error": {
      const isVoice = ["mic", "engine", "no_model"].includes(phase.errorKind);
      const isModel =
        isVoice ||
        (/connect|model|HTTP|API key|took too long/i.test(phase.message) &&
          !phase.errorKind.startsWith("excel"));
      return (
        <div className="rounded-card border border-border bg-surface-2 p-3">
          <p className="flex items-start gap-2 text-ui text-fg">
            <AlertTriangle className="mt-px size-4 shrink-0 text-warning" aria-hidden />
            {FRIENDLY[phase.errorKind] ?? phase.message}
          </p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="secondary" onClick={onCancel}>
              Dismiss
            </Button>
            {isModel && (
              <Button size="sm" variant="ghost" onClick={onOpenSettings}>
                {isVoice ? "Voice settings" : "Model settings"}
              </Button>
            )}
          </div>
        </div>
      );
    }

    case "preview": {
      const risk = planRisk(phase.plan);
      const blocked = phase.previews.some((p) => p.error);
      return (
        <div>
          <div className="mb-2 flex items-start justify-between gap-2">
            <p className="text-ui text-fg">
              {phase.repairOf ? `Proposed fix: ${phase.plan.summary}` : phase.plan.summary}
            </p>
            <RiskBadge risk={risk} />
          </div>
          <ol className="space-y-2">
            {phase.plan.steps.map((step, i) => (
              <PlanCard key={`${i}-${step.op}`} index={i} step={step} preview={phase.previews[i]} />
            ))}
          </ol>
          <div className="sticky bottom-0 mt-3 flex items-center gap-2 bg-surface pt-2">
            <Button onClick={onApply} disabled={blocked}>
              Apply {phase.plan.steps.length} step{phase.plan.steps.length === 1 ? "" : "s"}
            </Button>
            <Button variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <span className="ml-auto text-[11px] text-muted">
              {blocked ? "Fix the flagged step first" : "Undo is available after applying"}
            </span>
          </div>
        </div>
      );
    }

    case "applying":
      return (
        <ol className="space-y-2">
          {phase.plan.steps.map((step, i) => {
            const r = phase.done[i];
            return (
              <PlanCard
                key={`${i}-${step.op}`}
                index={i}
                step={step}
                result={r}
                status={
                  r ? (r.ok ? "ok" : "failed") : i === phase.done.length ? "running" : "pending"
                }
              />
            );
          })}
        </ol>
      );

    case "done": {
      const failed = phase.result.failedAt !== undefined;
      return (
        <div>
          <p className="mb-2 flex items-start gap-2 text-ui text-fg">
            {failed ? (
              <AlertTriangle className="mt-px size-4 shrink-0 text-warning" aria-hidden />
            ) : (
              <CheckCircle2 className="mt-px size-4 shrink-0 text-accent" aria-hidden />
            )}
            {failed
              ? `Stopped at step ${(phase.result.failedAt ?? 0) + 1}. Earlier steps were applied.`
              : phase.plan.summary}
          </p>
          <ol className="space-y-2">
            {phase.plan.steps.map((step, i) => {
              const r = phase.result.steps[i];
              return (
                <PlanCard
                  key={`${i}-${step.op}`}
                  index={i}
                  step={step}
                  result={r}
                  status={r ? (r.ok ? "ok" : "failed") : "pending"}
                />
              );
            })}
          </ol>
          {phase.errors.length > 0 && (
            <div className="mt-2 rounded-card border border-warning/40 p-2 text-xs text-warning">
              {phase.errors.length} cell(s) now show errors:{" "}
              {phase.errors
                .slice(0, 4)
                .map((e) => `${e.cell} ${e.error}`)
                .join(", ")}
            </div>
          )}
          <div className="mt-3 flex items-center gap-2">
            <Button variant="secondary" onClick={() => onUndo(phase.result.runId)}>
              <Undo2 className="size-4" aria-hidden /> Undo
            </Button>
            {phase.errors.length > 0 && (
              <Button variant="secondary" onClick={onRepair}>
                <Wrench className="size-4" aria-hidden /> Ask AI to fix
              </Button>
            )}
            <Button variant="ghost" onClick={onCancel}>
              Done
            </Button>
            <span className="ml-auto font-mono text-[11px] text-muted">
              Ctrl+Alt+Z undoes the last AI action
            </span>
          </div>
        </div>
      );
    }
  }
}
