import { BUILTIN_TOOLS } from "@autoexcel/commands";
import { Check, Cpu, Mic, Minus, MousePointerClick, ShieldCheck, Undo2 } from "lucide-react";
import Link from "next/link";
import { Card, Section } from "@/components/Page";
import { DemoStrip, PillPreview } from "@/components/PillPreview";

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

const pains = [
  [
    "CSV ate your zeros?",
    "Safe Import keeps IDs, ZIP codes and 16-digit numbers as text. One click.",
    "/docs/commands#structure",
  ],
  [
    "#N/A everywhere?",
    "Fix #Errors finds every error cell and proposes a repair you can preview.",
    "/docs/commands#formulas",
  ],
  [
    "Macros wiped your undo?",
    "Every AI action is journaled. Undo works even after a macro ran.",
    "/features#undo",
  ],
  [
    "Messy data?",
    "Trim, Text → Number, Normalise Dates, Remove Duplicates by key. No formulas to write.",
    "/docs/commands#clean",
  ],
  [
    "Pivot tables scare you?",
    "“Pivot revenue by region and month.” The AI builds it and tells you what it did.",
    "/docs/commands#analyse",
  ],
  [
    "Slow workbook?",
    "Performance Doctor finds volatile functions and whole-column references.",
    "/docs/commands#workbook",
  ],
] as const;

type Mark = boolean | string;
const compare: { label: string; us: Mark; copilot: Mark; addins: Mark }[] = [
  { label: "Price", us: "Free", copilot: "Microsoft 365 plan", addins: "Subscription" },
  { label: "Runs with a model on your PC", us: true, copilot: false, addins: "Some" },
  { label: "Bring your own key or free tiers", us: true, copilot: false, addins: "Some" },
  { label: "Offline voice input", us: true, copilot: false, addins: false },
  { label: "Custom toolbar and one-word commands", us: true, copilot: false, addins: false },
  { label: "Writes VBA macros, shown before they run", us: true, copilot: false, addins: "Rarely" },
  { label: "Undo that survives macros", us: true, copilot: false, addins: false },
  { label: "Excel 2016 / 2019 desktop", us: true, copilot: false, addins: "Varies" },
];

function Cell({ v }: { v: Mark }) {
  if (v === true)
    return (
      <span className="inline-flex items-center text-accent-strong dark:text-accent">
        <Check className="size-4" aria-hidden />
        <span className="sr-only">Yes</span>
      </span>
    );
  if (v === false)
    return (
      <span className="inline-flex items-center text-muted">
        <Minus className="size-4" aria-hidden />
        <span className="sr-only">No</span>
      </span>
    );
  return <span>{v}</span>;
}

export default function Home() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div aria-hidden className="grid-backdrop pointer-events-none absolute inset-0" />
        <div className="relative mx-auto max-w-4xl px-4 pb-16 pt-20 text-center sm:px-6 sm:pt-24">
          <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted">
            <span className="size-1.5 rounded-full bg-accent" />
            Free · Private · Works with Excel 2016+
          </p>
          <h1 className="text-[40px] font-semibold leading-[1.05] tracking-tight text-fg sm:text-[56px]">
            Talk to Excel.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-muted sm:text-lg">
            Type or speak what you want. AutoExcel plans it, shows you a preview, applies it to your
            live workbook — and keeps a one-click undo for everything it did.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/download"
              className="inline-flex h-11 items-center rounded-control bg-accent px-5 text-sm font-medium text-on-accent hover:bg-accent-hover"
            >
              Download for Windows
            </Link>
            <Link
              href="/features"
              className="inline-flex h-11 items-center rounded-control border border-border bg-surface-2 px-5 text-sm font-medium text-fg shadow-elevated hover:bg-surface"
            >
              See how it works
            </Link>
          </div>
          <div className="mt-14">
            <PillPreview text="remove duplicates by email, then highlight overdue invoices in red" />
          </div>
          <DemoStrip />
        </div>
      </section>

      <Section id="pillars" title="Why AutoExcel" hideTitle>
        <div className="grid gap-4 md:grid-cols-3">
          {pillars.map(({ icon: Icon, title, body }) => (
            <Card key={title} title={title} icon={<Icon className="size-[18px]" aria-hidden />}>
              {body}
            </Card>
          ))}
        </div>
      </Section>

      <Section
        id="pains"
        title="Excel's worst habits, one click each"
        lead={`${BUILTIN_TOOLS.length} built-in tools run instantly with no AI call. For everything else, just ask.`}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {pains.map(([title, body, href]) => (
            <Link
              key={title}
              href={href}
              className="group rounded-card border border-border bg-surface p-5 hover:border-accent"
            >
              <h3 className="text-base font-semibold text-fg">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{body}</p>
            </Link>
          ))}
        </div>
      </Section>

      <Section id="compare" title="How it compares">
        <div className="overflow-x-auto rounded-card border border-border">
          <table className="w-full min-w-[560px] text-left text-sm">
            <caption className="sr-only">AutoExcel compared with Copilot and paid add-ins</caption>
            <thead className="bg-surface text-fg">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Feature
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  AutoExcel
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Copilot in Excel
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Paid AI add-ins
                </th>
              </tr>
            </thead>
            <tbody className="text-muted">
              {compare.map((r) => (
                <tr key={r.label} className="border-t border-border">
                  <th scope="row" className="px-4 py-2.5 font-normal text-fg">
                    {r.label}
                  </th>
                  <td className="px-4 py-2.5">
                    <Cell v={r.us} />
                  </td>
                  <td className="px-4 py-2.5">
                    <Cell v={r.copilot} />
                  </td>
                  <td className="px-4 py-2.5">
                    <Cell v={r.addins} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">
          From public product pages, November 2026. Copilot and add-ins differ by plan.
        </p>
      </Section>

      <Section id="trust" title="Safe by design" hideTitle>
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Preview → Apply → Undo" icon={<Undo2 className="size-[18px]" aria-hidden />}>
            Nothing irreversible happens silently. Every plan is shown first, with before/after
            grids for data changes, and every run can be undone from History.
          </Card>
          <Card
            title="Private by default"
            icon={<ShieldCheck className="size-[18px]" aria-hidden />}
          >
            Models see your workbook's structure and a few sample rows, never the whole sheet. Mark
            columns private, go schema-only, or switch to local-only.{" "}
            <Link href="/privacy" className="text-fg underline underline-offset-2">
              What leaves your PC
            </Link>
            .
          </Card>
        </div>
      </Section>

      <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
        <div className="rounded-panel border border-border bg-surface p-8 text-center">
          <h2 className="text-xl font-semibold text-fg">Ready when Excel is.</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-muted">
            Windows 10 or 11 with desktop Excel 2016 or later. Free, no account.
          </p>
          <Link
            href="/download"
            className="mt-5 inline-flex h-11 items-center rounded-control bg-accent px-5 text-sm font-medium text-on-accent hover:bg-accent-hover"
          >
            Download AutoExcel
          </Link>
        </div>
      </section>
    </>
  );
}
