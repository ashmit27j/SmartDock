"use client";

import type { Snapshot } from "@smartdock/agent";
import { MicButton } from "@smartdock/ui";
import { ArrowUp, Check, Sparkles, Undo2, Zap } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";

/** The sheet the demo pretends is open: a small prices/returns table. */
const DEMO: Snapshot = {
  workbook: "Q3 model.xlsx",
  activeSheet: "Prices",
  selection: "Prices!C2:C253",
  sheets: [
    { name: "Prices", usedRange: "A1:G253" },
    { name: "Assumptions", usedRange: "A1:C20" },
  ],
  preview: {
    sheet: "Prices",
    usedRange: "A1:G253",
    rowCount: 253,
    columnCount: 7,
    headerRow: 1,
    columns: [
      { column: "A", header: "Date", type: "date" },
      { column: "B", header: "Ticker", type: "text" },
      { column: "C", header: "Close", type: "number" },
      { column: "D", header: "Volume", type: "number" },
      { column: "E", header: "Benchmark", type: "number" },
      { column: "F", header: "Cash flow", type: "currency" },
      { column: "G", header: "Email", type: "text" },
    ],
    sampleRows: [],
  },
  excel: { tier: "2016" },
};

const EXAMPLES = [
  "rolling vol 20 Close daily",
  "colour code",
  "irr Cash flow",
  "correlation Close Benchmark Volume",
  "show in millions Volume",
  "dedupe by email",
  "audit",
  "sensitivity of NPV to WACC and growth",
];

type Result =
  | {
      kind: "plan";
      summary: string;
      steps: { label: string; risk: string }[];
      instant: boolean;
    }
  | { kind: "ai"; summary: string }
  | { kind: "error"; message: string };

const RISK: Record<string, string> = {
  safe: "safe",
  modifies: "changes cells",
  destructive: "removes data",
};

/**
 * The real command parser and tool library, running on a pretend sheet: type a command and see
 * the plan Smart Dock would preview. Loaded on first use so the page stays light.
 */
export function TryToolbar() {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [run, setRun] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  // Idle: type the examples out, one character at a time, until the visitor takes over.
  useEffect(() => {
    if (focused || text) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTyped(EXAMPLES[0] as string);
      return;
    }
    let ex = 0;
    let ch = 0;
    let pause = 0;
    const t = window.setInterval(() => {
      const word = EXAMPLES[ex % EXAMPLES.length] as string;
      if (pause > 0) {
        pause--;
        if (pause === 0) {
          ex++;
          ch = 0;
        }
        return;
      }
      ch++;
      setTyped(word.slice(0, ch));
      if (ch >= word.length) pause = 28;
    }, 55);
    return () => window.clearInterval(t);
  }, [focused, text]);

  const runText = async (value: string) => {
    const v = value.trim();
    if (!v) return;
    const { parseCommand, buildToolPlan, toolPrompt } = await import("@smartdock/commands");
    try {
      const cmd = parseCommand(v, DEMO);
      if (!cmd) {
        setResult({
          kind: "ai",
          summary: `Not a one-word command, so Smart Dock hands “${v}” to your model (local or cloud) with the sheet's structure, and shows you its plan before anything changes.`,
        });
      } else if (cmd.tool.action.kind === "plan") {
        const plan = buildToolPlan(cmd.tool, cmd.args, DEMO);
        setResult({
          kind: "plan",
          summary: plan.summary,
          steps: plan.steps.map((s) => ({ label: s.label, risk: s.risk })),
          instant: true,
        });
      } else if (cmd.tool.action.kind === "ai") {
        setResult({
          kind: "ai",
          summary: `${cmd.tool.name}: Smart Dock writes a focused brief for your model: “${toolPrompt(cmd.tool, cmd.args, DEMO).slice(0, 180)}…”`,
        });
      } else {
        setResult({ kind: "ai", summary: `${cmd.tool.name}: ${cmd.tool.description}` });
      }
    } catch (e) {
      setResult({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
    setRun((r) => r + 1);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runText(text);
  };

  return (
    <div className="mx-auto w-full max-w-2xl">
      <form
        onSubmit={onSubmit}
        data-pointer
        className="glass glow-card flex h-14 items-center gap-1.5 rounded-full px-2 shadow-elevated"
      >
        <MicButton state="idle" tabIndex={-1} aria-hidden title="Voice works in the app" />
        <label htmlFor="try-input" className="sr-only">
          Type a command to see what Smart Dock would do
        </label>
        <div className="relative min-w-0 flex-1">
          <input
            id="try-input"
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            autoComplete="off"
            spellCheck={false}
            className="h-10 w-full bg-transparent px-2 text-[15px] text-fg outline-none"
          />
          {!text && !focused && (
            <span
              aria-hidden
              className="caret pointer-events-none absolute inset-y-0 left-2 flex items-center truncate font-mono text-[14px] text-muted"
            >
              {typed}
            </span>
          )}
          {!text && focused && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-[15px] text-muted"
            >
              Type a command or a request…
            </span>
          )}
        </div>
        <button
          type="submit"
          aria-label="Show the plan"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition-transform hover:scale-105 hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-95"
        >
          <ArrowUp className="size-4" aria-hidden />
        </button>
      </form>

      <div className="mt-3 flex flex-wrap justify-center gap-1.5">
        {EXAMPLES.slice(0, 6).map((ex) => (
          <button
            key={ex}
            type="button"
            onClick={() => {
              setText(ex);
              void runText(ex);
            }}
            className="rounded-full border border-border bg-surface-2/60 px-3 py-1 font-mono text-[12px] text-muted backdrop-blur transition-colors hover:border-accent hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
          >
            {ex}
          </button>
        ))}
      </div>

      <div aria-live="polite" className="mt-5 min-h-[9rem]">
        {result && (
          <div key={run} className="glass step-in p-4 text-left">
            {result.kind === "plan" && (
              <>
                <p className="flex items-center gap-2 text-sm font-medium text-fg">
                  <Zap className="size-4 text-accent" aria-hidden />
                  {result.summary}
                </p>
                <ol className="mt-3 space-y-1.5">
                  {result.steps.slice(0, 8).map((s, n) => (
                    <li
                      key={`${s.label}-${n}`}
                      className="step-in flex items-center justify-between gap-3 rounded-control bg-surface/70 px-2.5 py-1.5 text-[13px]"
                      style={{ "--i": n + 1 } as React.CSSProperties}
                    >
                      <span className="min-w-0 truncate font-mono text-fg">{s.label}</span>
                      <span
                        className={
                          s.risk === "safe"
                            ? "shrink-0 rounded bg-accent-subtle px-1.5 text-[11px] text-accent-strong dark:text-accent"
                            : "shrink-0 rounded bg-surface-2 px-1.5 text-[11px] text-muted"
                        }
                      >
                        {RISK[s.risk] ?? s.risk}
                      </span>
                    </li>
                  ))}
                  {result.steps.length > 8 && (
                    <li className="px-2.5 text-[12px] text-muted">
                      + {result.steps.length - 8} more steps
                    </li>
                  )}
                </ol>
                <p
                  className="step-in mt-3 flex items-center gap-3 text-[12px] text-muted"
                  style={{ "--i": Math.min(result.steps.length, 8) + 1 } as React.CSSProperties}
                >
                  <span className="inline-flex items-center gap-1 text-accent-strong dark:text-accent">
                    <Check className="size-3.5" aria-hidden /> No model call: instant and free
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Undo2 className="size-3.5" aria-hidden /> One click undoes all of it
                  </span>
                </p>
              </>
            )}
            {result.kind === "ai" && (
              <p className="flex gap-2 text-sm text-muted">
                <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
                <span>{result.summary}</span>
              </p>
            )}
            {result.kind === "error" && (
              <p className="text-sm text-muted">
                <span className="font-medium text-fg">Smart Dock would ask: </span>
                {result.message}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
