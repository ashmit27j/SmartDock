import {
  buildPrompt,
  composeTask,
  resolveAmbiguity,
  type Snapshot,
  type TaskSpec,
} from "@autoexcel/agent";
import { Button, cn } from "@autoexcel/ui";
import { ChevronRight, HelpCircle, Mic } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { RiskBadge } from "./PlanCard";

/**
 * §6 step 6: the composed task, shown before planning when it's ambiguous or a spoken request
 * would remove data. Everything is editable; quick-pick chips answer the open questions.
 */
export function ConfirmCard({
  spec: initial,
  snap,
  heardMs,
  onConfirm,
  onCancel,
}: {
  spec: TaskSpec;
  snap: Snapshot;
  heardMs?: number;
  onConfirm: (spec: TaskSpec) => void;
  onCancel: () => void;
}) {
  const ids = { goal: useId(), prompt: useId() };
  const [spec, setSpec] = useState(initial);
  const [draft, setDraft] = useState(initial.goal);
  const [showPrompt, setShowPrompt] = useState(false);
  const prompt = useMemo(
    () => (showPrompt ? buildPrompt(spec.raw, snap, spec) : ""),
    [showPrompt, spec, snap],
  );

  /** Re-ground after an edit, keeping where the words came from. */
  const recompose = (goal: string) => {
    if (goal.trim() === spec.goal) return;
    const next = composeTask(goal, snap, { source: "text" });
    setSpec({ ...next, source: spec.source, raw: spec.raw });
  };

  const pick = (phrase: string, choice: string) => {
    const next = resolveAmbiguity(spec, phrase, choice, snap);
    setSpec(next);
    setDraft(next.goal);
  };

  const commit = () => {
    if (draft.trim() !== spec.goal) {
      const next = composeTask(draft, snap, { source: "text" });
      onConfirm({ ...next, source: spec.source, raw: spec.raw });
    } else onConfirm(spec);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-ui text-fg">
          {spec.ambiguities.length
            ? "A quick check before planning:"
            : "Check this before planning:"}
        </p>
        <RiskBadge risk={spec.risk} />
      </div>

      {spec.source === "voice" && (
        <p className="flex items-start gap-1.5 text-xs text-muted">
          <Mic className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            Heard “{spec.raw.trim()}”
            {heardMs !== undefined && (
              <span className="font-mono"> · {(heardMs / 1000).toFixed(1)}s</span>
            )}
          </span>
        </p>
      )}

      <div>
        <label htmlFor={ids.goal} className="mb-1 block text-xs text-muted">
          Task
        </label>
        <textarea
          id={ids.goal}
          value={draft}
          rows={2}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => recompose(draft)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              commit();
            }
          }}
          className="w-full resize-none select-text rounded-control border border-border bg-surface-2 px-2 py-1.5 text-ui text-fg outline-none focus:border-accent"
        />
        {spec.riskReason && spec.risk === "destructive" && (
          <p className="mt-1 text-xs text-danger">
            {spec.riskReason}. You'll still see a preview, and Undo works after applying.
          </p>
        )}
      </div>

      {spec.ambiguities.map((a) => (
        <div key={a.phrase} className="rounded-card border border-border bg-surface-2 p-2.5">
          <p className="flex items-start gap-1.5 text-xs text-fg">
            <HelpCircle className="mt-px size-3.5 shrink-0 text-info" aria-hidden />
            {a.question}
          </p>
          {a.options.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {a.options.map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => pick(a.phrase, o)}
                  className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs text-fg hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {o}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}

      {spec.references.length > 0 && (
        <ul aria-label="What the words point at" className="space-y-0.5">
          {spec.references.map((r) => (
            <li key={`${r.phrase}-${r.resolved}`} className="font-mono text-[11px] text-muted">
              “{r.phrase}” → {r.resolved}
              {r.detail ? ` · ${r.detail}` : ""}
            </li>
          ))}
        </ul>
      )}

      <div>
        <button
          type="button"
          aria-expanded={showPrompt}
          aria-controls={ids.prompt}
          onClick={() => setShowPrompt((v) => !v)}
          className="flex items-center gap-1 text-xs text-muted hover:text-fg"
        >
          <ChevronRight
            className={cn("size-3.5 transition-transform", showPrompt && "rotate-90")}
            aria-hidden
          />
          Show me the prompt
        </button>
        {showPrompt && (
          <pre
            id={ids.prompt}
            className="mt-1 max-h-48 select-text overflow-auto whitespace-pre-wrap rounded-control border border-border bg-surface-2 p-2 font-mono text-[11px] text-muted"
          >
            {prompt}
          </pre>
        )}
      </div>

      <div className="sticky bottom-0 flex items-center gap-2 bg-surface pt-1">
        <Button onClick={commit} disabled={!draft.trim()}>
          Plan it
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <span className="ml-auto text-[11px] text-muted">Nothing changes until you apply</span>
      </div>
    </div>
  );
}
