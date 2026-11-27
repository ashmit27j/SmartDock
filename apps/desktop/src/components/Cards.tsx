import type { Pack, Recipe } from "@smartdock/recipes";
import { recipeVars } from "@smartdock/recipes";
import { Button, cn } from "@smartdock/ui";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileCode,
  FolderOpen,
  LoaderCircle,
  Package,
  Play,
  Save,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { shell } from "../lib/native";
import type { ChainStepState, MacroInfo, MacroSource } from "../useAgent";

const card = "rounded-card border border-border bg-surface-2 p-3 shadow-elevated";

/** Explain Formula, checkpoints, finished macros. */
export function AnswerCard({
  title,
  text,
  path,
  onClose,
}: {
  title: string;
  text?: string;
  path?: string;
  onClose: () => void;
}) {
  return (
    <div className={card}>
      <p className="break-all font-mono text-xs text-fg">{title}</p>
      {text && <p className="mt-2 whitespace-pre-wrap text-ui text-fg select-text">{text}</p>}
      {path && (
        <p className="mt-2 flex items-center gap-2">
          <span className="min-w-0 truncate font-mono text-[11px] text-muted" title={path}>
            {path}
          </span>
          <Button size="sm" variant="secondary" onClick={() => void shell.reveal(path)}>
            <FolderOpen className="size-3.5" aria-hidden /> Show
          </Button>
        </p>
      )}
      <div className="mt-3">
        <Button size="sm" variant="ghost" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** §5 security: VBA always shows the code, with plain-language warnings, before it runs. */
export function MacroCard({
  source,
  warnings,
  saved,
  onRun,
  onSave,
  onCancel,
}: {
  source: MacroSource;
  warnings: string[];
  saved: boolean;
  onRun: () => void;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const code = source.code;
  const [name, setName] = useState(
    source.kind === "code"
      ? (source.name ?? source.entry)
      : (source.macro.split(".").pop() ?? "Macro"),
  );
  const [ack, setAck] = useState(warnings.length === 0);
  const nameId = useId();
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-ui text-fg">
        <FileCode className="size-4 text-info" aria-hidden />
        {source.kind === "code" ? `Runs ${source.entry}()` : `Runs ${source.macro}`}
      </p>
      {code ? (
        <pre className="max-h-56 overflow-auto rounded-control border border-border bg-bg p-2 font-mono text-[11px] text-fg select-text">
          {code}
        </pre>
      ) : (
        <p className="text-xs text-muted">
          The code can't be shown: Excel blocks access to macro code (Trust Center → “Trust access
          to the VBA project object model”). Only run macros you know.
        </p>
      )}
      {warnings.length > 0 && (
        <div className="rounded-card border border-warning/40 p-2 text-xs text-warning">
          <ul className="space-y-0.5">
            {warnings.map((w) => (
              <li key={w} className="flex items-start gap-1">
                <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden /> {w}
              </li>
            ))}
          </ul>
          <label className="mt-2 flex items-center gap-2 text-fg">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            I've read the code and want to run it
          </label>
        </div>
      )}
      <p className="text-[11px] text-muted">
        Excel can't undo macros. Smart Dock saves a safety copy of the workbook before it runs.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onRun} disabled={!ack}>
          <Play className="size-4" aria-hidden /> Run
        </Button>
        {!saved && (
          <>
            <label htmlFor={nameId} className="sr-only">
              Button name
            </label>
            <input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-7 w-36 rounded-control border border-border bg-surface px-2 text-xs text-fg"
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onSave(name.trim() || "Macro")}
              disabled={!name.trim()}
            >
              <Save className="size-3.5" aria-hidden /> Save as button
            </Button>
          </>
        )}
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function MacroAskCard({
  onWrite,
  onCancel,
}: {
  onWrite: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const id = useId();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onWrite(text.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <label htmlFor={id} className="text-ui text-fg">
        What should the macro do?
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="e.g. Copy every row with Status = Paid to a new sheet called Paid"
        className="w-full resize-none rounded-control border border-border bg-surface p-2 text-ui text-fg select-text"
      />
      <div className="flex gap-2">
        <Button type="submit" disabled={!text.trim()}>
          <Sparkles className="size-4" aria-hidden /> Write macro
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="text-[11px] text-muted">You'll see the code before anything runs.</p>
    </form>
  );
}

export function MacroPickCard({
  macros,
  onPick,
  onCancel,
}: {
  macros: MacroInfo[];
  onPick: (m: MacroInfo) => void;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-2">
      {macros.length === 0 ? (
        <p className="text-ui text-muted">
          No macros without arguments in the open workbooks (or Personal.xlsb).
        </p>
      ) : (
        <ul className="space-y-1">
          {macros.map((m) => (
            <li key={m.macro}>
              <button
                type="button"
                onClick={() => onPick(m)}
                className="flex w-full items-center justify-between rounded-control border border-border bg-surface-2 px-2 py-1.5 text-left hover:bg-surface"
              >
                <span className="text-ui text-fg">{m.name}</span>
                <span className="font-mono text-[11px] text-muted">
                  {m.workbook} · {m.module}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

/** A recipe's {variables}, asked inline. */
export function VarsCard({
  recipe,
  values,
  onSubmit,
  onCancel,
}: {
  recipe: Recipe;
  values: Record<string, string>;
  onSubmit: (values: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const vars = recipeVars(recipe);
  const [v, setV] = useState(values);
  const base = useId();
  const ready = vars.every((x) => v[x.name]?.trim());
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSubmit(v);
      }}
      className="space-y-2"
    >
      <p className="text-ui text-fg">{recipe.name}</p>
      {vars.map((x) => (
        <div key={x.name} className="flex items-center gap-2">
          <label htmlFor={`${base}-${x.name}`} className="w-28 shrink-0 text-xs text-muted">
            {x.label}
          </label>
          <input
            id={`${base}-${x.name}`}
            value={v[x.name] ?? ""}
            onChange={(e) => setV({ ...v, [x.name]: e.target.value })}
            className="h-7 min-w-0 flex-1 rounded-control border border-border bg-surface px-2 text-ui text-fg select-text"
          />
        </div>
      ))}
      <div className="flex gap-2">
        <Button type="submit" disabled={!ready}>
          Run
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Chain (§7.2 type 5): steps shown before running; progress, then one Undo for the lot. */
export function ChainCard({
  name,
  stage,
  status,
  macros,
  runId,
  onRun,
  onUndo,
  onCancel,
}: {
  name: string;
  stage: "confirm" | "running" | "done" | "failed";
  status: ChainStepState[];
  macros: { name: string; code: string }[];
  runId?: string;
  onRun: () => void;
  onUndo: (runId: string) => void;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-ui text-fg">
        {stage === "confirm"
          ? `“${name}” runs ${status.length} steps:`
          : stage === "running"
            ? `Running “${name}”…`
            : stage === "done"
              ? `“${name}” finished.`
              : `“${name}” stopped.`}
      </p>
      <ol className="space-y-1">
        {status.map((s, i) => (
          <li key={i} className={cn(card, "flex items-start gap-2 p-2")}>
            <span className="mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-surface text-[11px] text-muted">
              {s.state === "running" ? (
                <LoaderCircle
                  className="size-3.5 animate-spin text-accent motion-reduce:animate-none"
                  aria-label="Running"
                />
              ) : s.state === "ok" ? (
                <Check className="size-3.5 text-accent" aria-label="Done" />
              ) : s.state === "failed" ? (
                <X className="size-3.5 text-danger" aria-label="Failed" />
              ) : (
                i + 1
              )}
            </span>
            <div className="min-w-0">
              <p className="text-ui text-fg">{s.label}</p>
              {s.error && <p className="text-xs text-warning">{s.error}</p>}
            </div>
          </li>
        ))}
      </ol>
      {stage === "confirm" && macros.length > 0 && (
        <div className="rounded-card border border-warning/40 p-2 text-xs text-warning">
          This chain runs macros (Excel can't undo them; a safety copy is saved first):
          {macros.map((m) => (
            <details key={m.name} className="mt-1 text-fg">
              <summary>{m.name}</summary>
              <pre className="max-h-40 overflow-auto font-mono text-[11px] select-text">
                {m.code}
              </pre>
            </details>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        {stage === "confirm" && (
          <Button onClick={onRun}>
            <Play className="size-4" aria-hidden /> Run chain
          </Button>
        )}
        {(stage === "done" || stage === "failed") && runId && (
          <Button variant="secondary" onClick={() => onUndo(runId)}>
            <Undo2 className="size-4" aria-hidden /> Undo
          </Button>
        )}
        {stage !== "running" && (
          <Button variant="ghost" onClick={onCancel}>
            {stage === "confirm" ? "Cancel" : "Done"}
          </Button>
        )}
        {stage === "done" && (
          <CheckCircle2 className="ml-auto size-4 text-accent" aria-label="Finished" />
        )}
      </div>
    </div>
  );
}

/** Confirm before a pack (deep link, file, starter) changes toolbars. */
export function InstallCard({
  pack,
  from,
  onInstall,
  onCancel,
}: {
  pack: Pack;
  from: string;
  onInstall: () => void;
  onCancel: () => void;
}) {
  const sensitive = pack.recipes.filter((r) => r.type === "macro" || r.type === "keys");
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-ui text-fg">
        <Package className="size-4 text-info" aria-hidden /> Install toolbar pack “{pack.name}”?
      </p>
      {pack.description && <p className="text-xs text-muted">{pack.description}</p>}
      <p className="font-mono text-[11px] text-muted">From {from}</p>
      <p className="text-xs text-fg">
        Adds {pack.toolbars.length} toolbar(s): {pack.toolbars.map((t) => t.name).join(", ")}
        {pack.recipes.length
          ? ` and ${pack.recipes.length} recipe(s): ${pack.recipes.map((r) => r.name).join(", ")}`
          : ""}
        .
      </p>
      {sensitive.length > 0 && (
        <div className="rounded-card border border-warning/40 p-2 text-xs text-warning">
          <p className="flex items-center gap-1">
            <AlertTriangle className="size-3.5" aria-hidden /> Contains macros or key sequences.
            Nothing runs on install, and every macro shows its code before it runs.
          </p>
          {sensitive.map((r) =>
            r.type === "macro" && r.body.code ? (
              <details key={r.id} className="mt-1 text-fg">
                <summary>{r.name}</summary>
                <pre className="max-h-40 overflow-auto font-mono text-[11px] select-text">
                  {r.body.code}
                </pre>
              </details>
            ) : (
              <p key={r.id} className="mt-1 text-fg">
                {r.name}: {r.type === "keys" ? r.body.keys : r.type === "macro" ? r.body.macro : ""}
              </p>
            ),
          )}
        </div>
      )}
      <div className="flex gap-2">
        <Button onClick={onInstall}>Install</Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function SuggestBanner({
  request,
  onSave,
  onDismiss,
}: {
  request: string;
  onSave: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="mt-2 flex items-center gap-2 rounded-card border border-accent/40 bg-accent-subtle p-2 text-xs text-fg">
      <Sparkles className="size-3.5 shrink-0 text-accent" aria-hidden />
      <span className="min-w-0 flex-1">
        You've run “{request}” 3 times. Save it as a one-click button?
      </span>
      <Button size="sm" onClick={onSave}>
        Save button
      </Button>
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        No thanks
      </Button>
    </div>
  );
}
