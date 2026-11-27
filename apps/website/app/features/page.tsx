import { CATEGORY_LABEL } from "@smartdock/commands";
import {
  Blocks,
  Command,
  History,
  Keyboard,
  Layers,
  Lock,
  Mic,
  PanelRight,
  ScrollText,
  Undo2,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHead, Section } from "@/components/Page";

export const metadata: Metadata = {
  title: "Features",
  description:
    "Overlay modes, a toolbar you build yourself, recipes and macros, an undo journal that survives macros, and privacy controls.",
};

const modes = [
  {
    icon: PanelRight,
    title: "Pill",
    body: "A slim capsule docked to Excel's top-right corner. Mic, text box, your toolbar and a status dot. It follows Excel across monitors and hides when Excel isn't in front.",
  },
  {
    icon: Command,
    title: "Command bar",
    body: "Ctrl+Shift+Space from anywhere. Type a request, a /command, or search tools and recipes.",
  },
  {
    icon: Layers,
    title: "Panel",
    body: "Plan and preview, History, Toolbars & tools, Settings — opens under the pill when you need it.",
  },
  {
    icon: Mic,
    title: "Voice HUD",
    body: "Hold Ctrl+Alt+Space and talk. A level meter shows while it listens; let go and it's transcribed on your PC.",
  },
];

const buttonTypes = [
  ["Built-in tool", "A deterministic Excel operation. Instant, free, no AI call."],
  ["AI recipe", "A saved prompt with {variables}, filled from the selection or asked inline."],
  ["Macro", "Runs a VBA macro from an open workbook or Personal.xlsb — code shown before it runs."],
  ["Key sequence", "Replays Excel shortcuts or ribbon keys, like Alt, H, O, I to autofit."],
  ["Chain", "Several of the above in order, stopping at the first error if you want."],
] as const;

export default function Features() {
  return (
    <>
      <PageHead
        eyebrow="Features"
        title="Everything sits next to Excel, not inside a hidden copy."
        lead="Smart Dock edits your real, open workbook with Excel's own features — formulas, tables, pivots — and shows you every change first."
      />

      <Section id="modes" title="Four ways to ask">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {modes.map(({ icon: Icon, title, body }) => (
            <Card key={title} title={title} icon={<Icon className="size-[18px]" aria-hidden />}>
              {body}
            </Card>
          ))}
        </div>
      </Section>

      <Section
        id="toolbar"
        title="A toolbar you build"
        lead="Drag buttons in from the Tool Library, make as many toolbars as you like and let each one switch on by workbook name (*budget*, *invoices*). Every button also has a one-word command and a spoken name."
      >
        <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <div className="rounded-card border border-border bg-surface p-5">
            <h3 className="flex items-center gap-2 text-base font-semibold text-fg">
              <Blocks className="size-4 text-accent" aria-hidden /> Five kinds of button
            </h3>
            <dl className="mt-3 space-y-2.5 text-sm">
              {buttonTypes.map(([t, d]) => (
                <div key={t}>
                  <dt className="font-medium text-fg">{t}</dt>
                  <dd className="text-muted">{d}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="rounded-card border border-border bg-surface p-5">
            <h3 className="flex items-center gap-2 text-base font-semibold text-fg">
              <Keyboard className="size-4 text-accent" aria-hidden /> One word is enough
            </h3>
            <ul className="mt-3 space-y-1.5 font-mono text-sm text-fg">
              <li>dedupe by email</li>
              <li>sort by date desc</li>
              <li>format currency amount</li>
              <li>/top 10 amount</li>
              <li>freeze</li>
            </ul>
            <p className="mt-3 text-sm text-muted">
              Commands that map to a built-in tool never call a model. Anything else goes to the AI.{" "}
              <Link href="/docs/commands" className="text-fg underline underline-offset-2">
                All commands
              </Link>
            </p>
          </div>
        </div>
        <p className="mt-4 text-sm text-muted">
          Tool categories: {Object.values(CATEGORY_LABEL).join(" · ")}. Share toolbars as{" "}
          <code className="font-mono text-fg">.sdtoolbar</code> files or install links — see the{" "}
          <Link href="/gallery" className="text-fg underline underline-offset-2">
            gallery
          </Link>
          .
        </p>
      </Section>

      <Section id="undo" title="Undo that survives macros">
        <div className="grid gap-4 md:grid-cols-3">
          <Card title="Journal" icon={<Undo2 className="size-[18px]" aria-hidden />}>
            Before every change Smart Dock saves what the cells looked like. Undo AI action (or
            Ctrl+Alt+Z) restores them — even after a macro cleared Excel's own undo.
          </Card>
          <Card title="History" icon={<History className="size-[18px]" aria-hidden />}>
            Every run is listed with its request, plan, model, tokens and cost. Undo any of them, or
            save one as a button.
          </Card>
          <Card title="Checkpoints" icon={<ScrollText className="size-[18px]" aria-hidden />}>
            Big changes and every macro save a safety copy of the workbook first, so there is always
            a way back.
          </Card>
        </div>
      </Section>

      <Section id="privacy" title="Privacy controls">
        <div className="grid gap-4 md:grid-cols-3">
          <Card title="Local-only mode" icon={<Lock className="size-[18px]" aria-hidden />}>
            Use only models on your PC. Requests to any other address are refused before they leave.
          </Card>
          <Card title="Schema-only" icon={<Lock className="size-[18px]" aria-hidden />}>
            Models see sheet, table and column names, types and at most five sample rows.
          </Card>
          <Card title="Private columns" icon={<Lock className="size-[18px]" aria-hidden />}>
            Name the columns that hold personal data. Their values are masked before anything is
            sent; the model still knows the column exists.
          </Card>
        </div>
        <p className="mt-4 text-sm text-muted">
          Keys live in Windows Credential Manager. There is no telemetry; crash reports are off
          unless you turn them on.{" "}
          <Link href="/privacy" className="text-fg underline underline-offset-2">
            Privacy details
          </Link>
        </p>
      </Section>
    </>
  );
}
