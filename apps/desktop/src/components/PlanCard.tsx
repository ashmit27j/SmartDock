import type { PlanStep, Risk, StepPreview, StepResult } from "@autoexcel/agent";
import { cn } from "@autoexcel/ui";
import { AlertTriangle, Check, FolderOpen, LoaderCircle, X } from "lucide-react";
import { shell } from "../lib/native";
import type { Fix } from "../useAgent";
import { type DiffData, DiffGrid } from "./DiffGrid";
import { extras, ReportTable } from "./ReportTable";

const RISK: Record<Risk, { label: string; className: string }> = {
  safe: { label: "Safe", className: "bg-accent-subtle text-accent" },
  modifies: { label: "Changes data", className: "bg-info/15 text-info" },
  destructive: { label: "Removes data", className: "bg-danger/15 text-danger" },
};

export function RiskBadge({ risk }: { risk: Risk }) {
  const r = RISK[risk];
  return (
    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", r.className)}>
      {r.label}
    </span>
  );
}

type Status = "pending" | "running" | "ok" | "failed";

export function PlanCard({
  index,
  step,
  preview,
  result,
  status,
  onFix,
}: {
  index: number;
  step: PlanStep;
  preview?: StepPreview;
  result?: StepResult;
  status?: Status;
  onFix?: (fix: Fix) => void;
}) {
  const p = preview?.preview as (DiffData & { note?: string }) | undefined;
  const hasGrid = !!p?.after || (!!p?.before && step.risk !== "safe");
  const error = result?.error ?? preview?.error;
  const done = extras(result?.result);
  const before = extras(preview?.preview);
  const report = done.report ?? (result ? undefined : before.report);
  return (
    <li className="rounded-card border border-border bg-surface-2 p-3 shadow-elevated">
      <div className="flex items-start gap-2">
        <span className="mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-surface text-[11px] text-muted">
          {status === "running" ? (
            <LoaderCircle
              className="size-3.5 animate-spin text-accent motion-reduce:animate-none"
              aria-label="Running"
            />
          ) : status === "ok" ? (
            <Check className="size-3.5 text-accent" aria-label="Done" />
          ) : status === "failed" ? (
            <X className="size-3.5 text-danger" aria-label="Failed" />
          ) : (
            index + 1
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-ui font-medium text-fg">{step.label}</p>
            <RiskBadge risk={step.risk} />
          </div>
          {step.why && <p className="mt-0.5 text-xs text-muted">{step.why}</p>}
          {p?.note && <p className="mt-1 font-mono text-[11px] text-muted">{p.note}</p>}
          {error && (
            <p className="mt-1 flex items-start gap-1 text-xs text-warning">
              <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
              {error.message}
            </p>
          )}
          {hasGrid && p && !done.report && <DiffGrid data={p} />}
          {report && <ReportTable report={report} fixes={done.fixes} onFix={onFix} />}
          {done.path && (
            <button
              type="button"
              onClick={() => void shell.reveal(done.path as string)}
              className="mt-1 inline-flex items-center gap-1 text-xs text-accent hover:underline"
            >
              <FolderOpen className="size-3.5" aria-hidden /> Show {done.path.split(/[\\/]/).pop()}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}
