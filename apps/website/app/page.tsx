import { BUILTIN_TOOLS } from "@smartdock/commands";
import {
  ArrowRight,
  Check,
  Cpu,
  Eye,
  LineChart,
  Mic,
  Minus,
  ShieldCheck,
  Sigma,
  Sparkles,
  Undo2,
  Wand2,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { HeroHeadline } from "@/components/home/HeroHeadline";
import { PointerFx } from "@/components/home/PointerFx";
import { TryToolbar } from "@/components/home/TryToolbar";

const steps = [
  {
    n: "01",
    title: "Say it",
    body: "Type or hold a key and speak: “XIRR of these cash flows”, “dedupe by email”. Speech never leaves your PC.",
  },
  {
    n: "02",
    title: "See the plan",
    body: "Every step is listed before anything runs, with before/after cells for anything that changes data.",
  },
  {
    n: "03",
    title: "Apply it",
    body: "Done in your live workbook, then checked for new #REF! and #N/A so you don't find them at 11pm.",
  },
  {
    n: "04",
    title: "Undo anything",
    body: "One click reverts the whole run, even after macros, even after you restart, until you close the workbook.",
  },
];

const packs = [
  {
    icon: ShieldCheck,
    title: "Model hygiene",
    lead: "Make a model reviewable in a minute.",
    items: [
      "Colour-code inputs blue, formulas black, links green",
      "Audit: hard-codes inside formulas, broken patterns, circular refs",
      "Trace precedents and dependents across sheets",
      "Wrap in IFERROR or ROUND, lock references ($) in bulk",
    ],
  },
  {
    icon: LineChart,
    title: "Valuation & analysis",
    lead: "The things you rebuild every deal.",
    items: [
      "NPV, IRR, XIRR, XNPV from a cash-flow column",
      "Sensitivity tables (one or two variables) and Goal Seek",
      "DCF scaffold with every input in one block",
      "Loan amortisation schedule, fully live",
    ],
  },
  {
    icon: Sigma,
    title: "Quant & stats",
    lead: "No add-in, no VBA, just formulas you can audit.",
    items: [
      "Returns, log returns, rolling vol, moving averages, drawdown",
      "Descriptive stats with skew, kurtosis and Sharpe",
      "Correlation and covariance matrices, regression and beta",
      "Black-Scholes pricer with the Greeks, histograms, z-scores",
    ],
  },
  {
    icon: Wrench,
    title: "Data cleanup",
    lead: "The 80% of the job nobody budgets for.",
    items: [
      "Safe CSV import: 16-digit IDs and leading zeros stay exact",
      "Text → number, normalise dates, trim, dedupe by any column",
      "Unpivot months-across into rows, combine a folder of CSVs",
      "Show in thousands/millions, brackets for negatives, bps",
    ],
  },
];

const pains = [
  [
    "Someone hard-coded ×1.05 in a formula?",
    "“audit” lists every number buried in a formula, sheet by sheet.",
  ],
  [
    "CSV ate your leading zeros?",
    "Safe Import keeps IDs, ZIP codes and 16-digit numbers exactly as they were.",
  ],
  [
    "Need it in millions by 9am?",
    "“show in millions” changes the display, not the numbers, in one go.",
  ],
  ["F4, F4, F4…", "“make absolute” anchors every reference in the selection at once."],
  [
    "Months across the top again?",
    "“unpivot” turns a wide sheet into a tidy table your pivot will love.",
  ],
  [
    "Macro wiped your undo?",
    "Every Smart Dock run is journaled, so undo still works after a macro.",
  ],
] as const;

type Mark = boolean | string;
const compare: { label: string; us: Mark; copilot: Mark; addins: Mark }[] = [
  { label: "Price", us: "Free (MIT)", copilot: "Microsoft 365 plan", addins: "Subscription" },
  { label: "Excel 2016 / 2019 desktop", us: true, copilot: false, addins: "Varies" },
  { label: "Runs with a model on your PC", us: true, copilot: false, addins: "Some" },
  { label: "Works with no model at all (60+ tools)", us: true, copilot: false, addins: "Some" },
  { label: "Offline voice input", us: true, copilot: false, addins: false },
  { label: "Your own toolbar and one-word commands", us: true, copilot: false, addins: false },
  { label: "Undo that survives macros and restarts", us: true, copilot: false, addins: false },
];

const faq = [
  [
    "Does my data leave my PC?",
    "Not unless you choose a cloud model. Even then the model sees the sheet's structure and a few sample rows, never the whole sheet. Mark columns private, go schema-only, or switch to local-only and nothing is sent anywhere.",
  ],
  [
    "Which Excel do I need?",
    "Desktop Excel 2016 or later on Windows 10/11. Smart Dock checks which functions your Excel has: on 2016 it writes INDEX/MATCH and SUMIFS, on 2021 and 365 it can use XLOOKUP, LET and dynamic arrays.",
  ],
  [
    "Do I need an AI model?",
    "No. Over 60 tools (everything on this page marked instant) run without one. For free-form requests, use a free local model (Ollama, LM Studio), a free cloud tier, or your own API key.",
  ],
  [
    "What does it remember about me?",
    "Only what you set up: your toolbars, buttons and settings. Request history is off unless you turn it on during setup, and there's no account and no telemetry.",
  ],
  [
    "Is it really free?",
    "Yes. MIT-licensed, no account, no trial. If you use a paid model, you pay that provider directly.",
  ],
] as const;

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

/** Command words for the ticker, taken from the real tool library. */
const ticker = BUILTIN_TOOLS.filter((t) => t.action.kind === "plan").map((t) => t.aliases[0]);

export default function Home() {
  return (
    <>
      <PointerFx />

      {/* ───────── Hero ───────── */}
      <section data-pointer className="relative overflow-hidden">
        <div aria-hidden className="bleed">
          <span />
          <span />
          <span />
        </div>
        <div aria-hidden className="grid-backdrop pointer-events-none absolute inset-0" />
        <div aria-hidden className="spotlight" />
        <div aria-hidden className="spotlight-glow" />
        <div className="relative mx-auto max-w-5xl px-4 pb-10 pt-16 text-center sm:px-6 sm:pt-24">
          <p className="fade-up mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-surface-2/70 px-3 py-1 text-xs text-muted backdrop-blur">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60 motion-reduce:animate-none" />
              <span className="relative inline-flex size-2 rounded-full bg-accent" />
            </span>
            Free · Open source · Excel 2016 and later
          </p>
          <HeroHeadline />
          <p
            className="fade-up mx-auto mt-6 max-w-2xl text-base text-muted sm:text-lg"
            style={{ "--i": 8 } as React.CSSProperties}
          >
            Smart Dock sits next to Excel. Type or say what you need. It shows you the plan, does it
            in your live workbook, and undoes all of it in one click.
          </p>
          <div
            className="fade-up mt-8 flex flex-wrap items-center justify-center gap-3"
            style={{ "--i": 10 } as React.CSSProperties}
          >
            <Link
              href="/download"
              className="group inline-flex h-12 items-center gap-2 rounded-full bg-accent px-6 text-sm font-medium text-on-accent shadow-[0_8px_30px_-8px_var(--ae-accent)] transition-all hover:bg-accent-hover hover:shadow-[0_10px_40px_-6px_var(--ae-accent)]"
            >
              Download for Windows
              <ArrowRight
                className="size-4 transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </Link>
            <a
              href="#try"
              className="inline-flex h-12 items-center rounded-full border border-border bg-surface-2/70 px-6 text-sm font-medium text-fg backdrop-blur transition-colors hover:border-accent"
            >
              Try it here
            </a>
          </div>

          <div id="try" className="mt-14 scroll-mt-24">
            <TryToolbar />
          </div>
        </div>
      </section>

      {/* ───────── Command ticker ───────── */}
      <section
        aria-label="Some of the one-word commands"
        className="border-y border-border/70 py-5"
      >
        <p className="mb-3 text-center text-xs uppercase tracking-[0.16em] text-muted">
          {BUILTIN_TOOLS.length} built-in tools · no model needed for any of these
        </p>
        <div className="marquee overflow-hidden">
          <div className="marquee-track gap-2">
            {[...ticker, ...ticker].map((w, i) => (
              <span
                key={`${w}-${i}`}
                aria-hidden={i >= ticker.length}
                className="mx-1 shrink-0 rounded-full border border-border bg-surface px-3 py-1 font-mono text-[12px] text-muted"
              >
                {w}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ───────── How it works ───────── */}
      <section id="how" aria-labelledby="how-h" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="reveal max-w-2xl">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-accent">
            How it works
          </p>
          <h2
            id="how-h"
            className="mt-2 text-[28px] font-semibold tracking-tight text-fg sm:text-[40px]"
          >
            From one sentence to a finished sheet.
          </h2>
        </div>
        <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s) => (
            <li key={s.n} data-pointer className="reveal glass glow-card p-5">
              <span className="font-mono text-xs text-accent">{s.n}</span>
              <h3 className="mt-3 text-base font-semibold text-fg">{s.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ───────── Finance packs ───────── */}
      <section id="finance" aria-labelledby="finance-h" className="relative overflow-hidden py-20">
        <div aria-hidden className="bleed opacity-40">
          <span />
          <span />
          <span />
        </div>
        <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
          <div className="reveal max-w-2xl">
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-accent">
              Built for finance
            </p>
            <h2
              id="finance-h"
              className="mt-2 text-[28px] font-semibold tracking-tight text-fg sm:text-[40px]"
            >
              Built for the people who close the month.
            </h2>
            <p className="mt-3 text-base text-muted">
              Modelling, valuation, quant and clean-up tools that write plain, auditable formulas:
              no black boxes, nothing your reviewer can't trace.
            </p>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-2">
            {packs.map(({ icon: Icon, title, lead, items }) => (
              <article key={title} data-pointer className="reveal glass glow-card p-6">
                <div className="flex items-center gap-3">
                  <span className="inline-flex size-9 items-center justify-center rounded-control bg-accent-subtle text-accent-strong dark:text-accent">
                    <Icon className="size-[18px]" aria-hidden />
                  </span>
                  <div>
                    <h3 className="text-base font-semibold text-fg">{title}</h3>
                    <p className="text-sm text-muted">{lead}</p>
                  </div>
                </div>
                <ul className="mt-4 space-y-2">
                  {items.map((it) => (
                    <li key={it} className="flex gap-2 text-sm text-muted">
                      <Check
                        className="mt-0.5 size-4 shrink-0 text-accent-strong dark:text-accent"
                        aria-hidden
                      />
                      {it}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
          <p className="reveal mt-6 text-sm text-muted">
            Every command is in the{" "}
            <Link href="/docs/commands" className="text-fg underline underline-offset-2">
              command reference
            </Link>
            . Don't see yours? Ask in your own words, or record your steps once and replay them as a
            button.
          </p>
        </div>
      </section>

      {/* ───────── Pains ───────── */}
      <section
        id="pains"
        aria-labelledby="pains-h"
        className="mx-auto max-w-6xl px-4 py-20 sm:px-6"
      >
        <h2
          id="pains-h"
          className="reveal max-w-2xl text-[28px] font-semibold tracking-tight text-fg sm:text-[40px]"
        >
          Excel's worst habits, one command each.
        </h2>
        <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {pains.map(([title, body]) => (
            <div key={title} data-pointer className="reveal glass glow-card p-5">
              <h3 className="text-base font-semibold text-fg">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ───────── Pillars ───────── */}
      <section aria-label="Why Smart Dock" className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
        <div className="grid gap-4 md:grid-cols-3">
          {[
            {
              icon: Cpu,
              title: "Your model, your PC",
              body: "Ollama, LM Studio, free cloud tiers or your own keys. Local-only mode never contacts a cloud model.",
            },
            {
              icon: Mic,
              title: "Voice, offline",
              body: "Hold a key and talk. Transcribed on your PC and matched against your real headers.",
            },
            {
              icon: Eye,
              title: "Nothing silent",
              body: "Every change is previewed first. Macros always show their code before they run.",
            },
          ].map(({ icon: Icon, title, body }) => (
            <div key={title} data-pointer className="reveal glass glow-card p-6">
              <Icon className="size-5 text-accent" aria-hidden />
              <h3 className="mt-3 text-base font-semibold text-fg">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ───────── Compare ───────── */}
      <section
        id="compare"
        aria-labelledby="compare-h"
        className="mx-auto max-w-6xl px-4 pb-20 sm:px-6"
      >
        <h2 id="compare-h" className="reveal text-xl font-semibold text-fg">
          How it compares
        </h2>
        <div className="reveal glass mt-6 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <caption className="sr-only">Smart Dock compared with Copilot and paid add-ins</caption>
            <thead className="text-fg">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Feature
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 font-semibold text-accent-strong dark:text-accent"
                >
                  Smart Dock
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
                <tr key={r.label} className="border-t border-border/70">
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
      </section>

      {/* ───────── FAQ ───────── */}
      <section id="faq" aria-labelledby="faq-h" className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
        <h2 id="faq-h" className="reveal text-[28px] font-semibold tracking-tight text-fg">
          Questions
        </h2>
        <div className="mt-6 space-y-2">
          {faq.map(([q, a]) => (
            <details
              key={q}
              className="reveal glass group px-5 py-4 [&_summary::-webkit-details-marker]:hidden"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-medium text-fg">
                {q}
                <span
                  aria-hidden
                  className="text-xl leading-none text-muted transition-transform duration-300 group-open:rotate-45"
                >
                  +
                </span>
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-muted">{a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ───────── Closing CTA ───────── */}
      <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
        <div
          data-pointer
          className="reveal glass glow-card relative overflow-hidden px-6 py-14 text-center"
        >
          <div aria-hidden className="spotlight-glow" />
          <Wand2 className="mx-auto size-6 text-accent" aria-hidden />
          <h2 className="mt-4 text-[28px] font-semibold tracking-tight text-fg sm:text-[40px]">
            Close Excel on time tonight.
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm text-muted">
            Windows 10 or 11 with desktop Excel 2016 or later. Free, no account, nothing to
            configure before your first command.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/download"
              className="inline-flex h-12 items-center gap-2 rounded-full bg-accent px-6 text-sm font-medium text-on-accent shadow-[0_8px_30px_-8px_var(--ae-accent)] transition-all hover:bg-accent-hover"
            >
              Download Smart Dock
            </Link>
            <Link
              href="/features"
              className="inline-flex h-12 items-center gap-2 rounded-full border border-border px-6 text-sm font-medium text-fg hover:border-accent"
            >
              <Sparkles className="size-4 text-accent" aria-hidden />
              See every feature
            </Link>
            <Link
              href="/privacy"
              className="inline-flex h-12 items-center gap-2 rounded-full px-4 text-sm text-muted hover:text-fg"
            >
              <ShieldCheck className="size-4" aria-hidden />
              What leaves your PC
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
