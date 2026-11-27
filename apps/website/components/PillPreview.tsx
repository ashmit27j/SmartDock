import { MicButton } from "@autoexcel/ui";
import { CopyMinus, Snowflake, Table2 } from "lucide-react";

/** Static picture of the overlay pill (decorative). */
export function PillPreview({ text }: { text: string }) {
  return (
    <div
      aria-hidden
      className="mx-auto flex h-11 w-full max-w-xl items-center gap-1 rounded-full border border-border bg-surface-2 px-1.5 shadow-elevated"
    >
      <MicButton state="listening" tabIndex={-1} />
      <span className="flex-1 truncate px-2 text-left text-ui text-fg">{text}</span>
      <span className="mx-0.5 h-5 w-px bg-border" />
      {(
        [
          ["dedupe", CopyMinus],
          ["freeze", Snowflake],
          ["table", Table2],
        ] as const
      ).map(([id, Icon]) => (
        <span key={id} className="inline-flex size-8 items-center justify-center text-muted">
          <Icon className="size-4" />
        </span>
      ))}
      <span className="mx-2 size-2 rounded-full bg-accent" />
    </div>
  );
}

/** Speak → preview → apply, as three still frames (the demo without a heavy video). */
export function DemoStrip() {
  const frames = [
    {
      n: "1",
      title: "Say it",
      body: (
        <p className="font-mono text-xs text-fg">
          “remove duplicates by email, then highlight overdue invoices in red”
        </p>
      ),
    },
    {
      n: "2",
      title: "Check the preview",
      body: (
        <ul className="space-y-1 text-xs">
          <li className="flex justify-between gap-2">
            <span className="text-fg">Remove duplicates by Email</span>
            <span className="rounded bg-surface-2 px-1.5 text-fg">deletes rows</span>
          </li>
          <li className="flex justify-between gap-2">
            <span className="text-fg">Highlight DueDate &lt; TODAY()</span>
            <span className="rounded bg-accent-subtle px-1.5 text-accent-strong dark:text-accent">
              safe
            </span>
          </li>
        </ul>
      ),
    },
    {
      n: "3",
      title: "Apply, or undo",
      body: (
        <p className="text-xs text-muted">
          Applied to <span className="font-mono text-fg">Invoices!A1:H480</span>. 3 rows removed, 41
          cells highlighted. <span className="font-mono text-fg">Ctrl+Alt+Z</span> puts it all back.
        </p>
      ),
    },
  ];
  return (
    <ol className="mx-auto mt-10 grid max-w-4xl gap-3 text-left sm:grid-cols-3">
      {frames.map((f) => (
        <li key={f.n} className="rounded-card border border-border bg-surface p-4">
          <p className="mb-2 flex items-center gap-2 text-sm font-medium text-fg">
            <span className="inline-flex size-5 items-center justify-center rounded-full bg-accent text-[11px] text-on-accent">
              {f.n}
            </span>
            {f.title}
          </p>
          {f.body}
        </li>
      ))}
    </ol>
  );
}
