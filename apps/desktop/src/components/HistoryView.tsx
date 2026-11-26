import { Button } from "@autoexcel/ui";
import { Undo2 } from "lucide-react";
import type { HistoryEntry } from "../lib/storage";

export function HistoryView({
  entries,
  onUndo,
}: {
  entries: HistoryEntry[];
  onUndo: (runId: string) => void;
}) {
  if (!entries.length)
    return (
      <p className="py-8 text-center text-ui text-muted">
        Nothing yet. Every AI action you apply shows up here with an Undo button.
      </p>
    );
  return (
    <ul className="space-y-2">
      {entries.map((e) => (
        <li
          key={e.runId}
          className="rounded-card border border-border bg-surface-2 p-3 shadow-elevated"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-ui font-medium text-fg">{e.request}</p>
            {e.status === "undone" ? (
              <span className="shrink-0 text-xs text-muted">Undone</span>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => onUndo(e.runId)}>
                <Undo2 className="size-3.5" aria-hidden /> Undo
              </Button>
            )}
          </div>
          <p className="mt-1 text-xs text-muted">{e.steps.join(" · ")}</p>
          <p className="mt-1 font-mono text-[11px] text-muted">
            {new Date(e.at).toLocaleString()} · {e.workbook} · {e.model} ·{" "}
            {(e.durationMs / 1000).toFixed(1)}s · {e.tokens.input + e.tokens.output} tokens
            {e.status === "partial" ? " · stopped early" : ""}
            {e.source === "voice" ? " · spoken" : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}
