import { Button, MicButton } from "@autoexcel/ui";
import { CopyMinus, Cpu, Mic, MousePointerClick, Snowflake, Table2 } from "lucide-react";
import { ThemeToggle } from "./ThemeToggle";

const pillars = [
  {
    icon: Mic,
    title: "Voice, offline",
    body: "Hold a key and say what you want. Speech is transcribed on your PC — nothing leaves it.",
  },
  {
    icon: Cpu,
    title: "Any model, even local",
    body: "Ollama, LM Studio, free cloud tiers or your own API keys. You choose the brain.",
  },
  {
    icon: MousePointerClick,
    title: "One-click tools",
    body: "A toolbar you shape yourself: cleaning, formatting, recipes and macros, each one word away.",
  },
];

function PillPreview() {
  return (
    <div
      aria-hidden
      className="mx-auto flex h-11 w-full max-w-xl items-center gap-1 rounded-full border border-border bg-surface-2 px-1.5 shadow-elevated"
    >
      <MicButton state="listening" tabIndex={-1} />
      <span className="flex-1 truncate px-2 text-left text-ui text-fg">
        remove duplicates by email, then highlight overdue invoices in red
      </span>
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

export default function Home() {
  return (
    <div className="relative">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <a href="/" className="flex items-center gap-2 font-semibold text-fg">
          <span className="inline-flex size-7 items-center justify-center rounded-control bg-accent text-on-accent">
            <Mic className="size-4" aria-hidden />
          </span>
          AutoExcel
        </a>
        <nav aria-label="Primary" className="flex items-center gap-1 text-sm text-muted">
          <a href="#features" className="hidden rounded-control px-3 py-1.5 hover:text-fg sm:block">
            Features
          </a>
          <a href="#models" className="hidden rounded-control px-3 py-1.5 hover:text-fg sm:block">
            Models
          </a>
          <ThemeToggle />
        </nav>
      </header>

      <main>
        <section className="relative overflow-hidden">
          <div aria-hidden className="grid-backdrop pointer-events-none absolute inset-0" />
          <div className="relative mx-auto max-w-4xl px-4 pb-20 pt-20 text-center sm:px-6 sm:pt-28">
            <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted">
              <span className="size-1.5 rounded-full bg-accent" />
              Free · Private · Works with Excel 2016+
            </p>
            <h1 className="text-[40px] font-semibold leading-[1.05] tracking-tight text-fg sm:text-[56px]">
              Talk to Excel.
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base text-muted sm:text-lg">
              Type or speak what you want. AutoExcel plans it, shows you a preview, applies it to
              your live workbook — and keeps a one-click undo for everything it did.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Button size="lg" disabled>
                Download for Windows — soon
              </Button>
              <a
                href="#features"
                className="inline-flex h-11 items-center rounded-control border border-border bg-surface-2 px-5 text-sm font-medium text-fg shadow-elevated hover:bg-surface"
              >
                See how it works
              </a>
            </div>
            <div className="mt-14">
              <PillPreview />
              <p className="mt-3 font-mono text-xs text-muted">Invoices!A1:H480 · preview ready</p>
            </div>
          </div>
        </section>

        <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="grid gap-4 md:grid-cols-3">
            {pillars.map(({ icon: Icon, title, body }) => (
              <article
                key={title}
                className="rounded-card border border-border bg-surface p-6 dark:bg-surface"
              >
                <span className="inline-flex size-9 items-center justify-center rounded-control bg-accent-subtle text-accent">
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <h2 className="mt-4 text-base font-semibold text-fg">{title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-muted">{body}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="models" className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <div className="rounded-panel border border-border bg-surface p-8 text-center">
            <h2 className="text-xl font-semibold text-fg">CSV ate your zeros? One click.</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm text-muted">
              Safe Import keeps IDs, ZIP codes and phone numbers as text. Plus Fix #Errors, Remove
              Duplicates by key, Pivot from a sentence and dozens more tools.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-xs text-muted sm:flex-row sm:justify-between sm:px-6">
          <span>AutoExcel (working name) · Not affiliated with Microsoft.</span>
          <span>Microsoft Excel is a trademark of Microsoft Corporation.</span>
        </div>
      </footer>
    </div>
  );
}
