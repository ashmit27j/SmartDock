/**
 * Beta feedback (Phase 8). Opens a prefilled GitHub issue in the browser: the user sees exactly
 * what will be posted and submits it themselves. No server, no account data, no workbook content.
 */
import { Button, cn } from "@smartdock/ui";
import { useId, useState } from "react";
import { feedbackUrl, shell } from "../lib/native";

const KINDS = [
  { id: "bug", label: "Something broke" },
  { id: "idea", label: "Idea" },
  { id: "other", label: "Other" },
] as const;

export function Feedback({ excel }: { excel?: string }) {
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("bug");
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const id = useId();

  const send = async () => {
    setMsg(null);
    try {
      await shell.openUrl(feedbackUrl(text, kind, excel));
      setMsg("Opened GitHub in your browser. Check the text, then press “Submit new issue”.");
      setText("");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-2 px-1">
      <div role="radiogroup" aria-label="Kind of feedback" className="flex gap-1">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={kind === k.id}
            onClick={() => setKind(k.id)}
            className={cn(
              "rounded-full border px-2.5 py-0.5 text-xs focus-visible:outline-2 focus-visible:outline-accent",
              kind === k.id
                ? "border-accent bg-accent-subtle text-fg"
                : "border-border text-muted hover:text-fg",
            )}
          >
            {k.label}
          </button>
        ))}
      </div>
      <label htmlFor={id} className="sr-only">
        Your feedback
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder={
          kind === "bug"
            ? "What did you ask for, and what happened instead?"
            : "What would make Smart Dock more useful?"
        }
        className="w-full resize-y select-text rounded-control border border-border bg-surface-2 px-2 py-1.5 text-ui text-fg outline-none placeholder:text-muted focus-visible:border-accent"
      />
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => void send()} disabled={!text.trim()}>
          Open on GitHub
        </Button>
        <span className="text-[11px] text-muted">
          Sends only your text and the app/Excel version. Nothing about your workbook.
        </span>
      </div>
      {msg && <p className="text-xs text-muted">{msg}</p>}
    </div>
  );
}
