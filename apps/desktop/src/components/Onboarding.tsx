/**
 * First-run setup (§7.7, under two minutes): theme → brain → voice → starter toolbar → privacy →
 * try it on a sample workbook. Every step can be skipped; everything here is also in Settings.
 */
import {
  type AgentSettings,
  type ModelInfo,
  PROVIDER_DEFS,
  type ProviderId,
  probeLocal,
  providerDef,
  resolveModel,
} from "@smartdock/agent";
import { importPack, type Library, STARTER_PACKS } from "@smartdock/recipes";
import { applyTheme, Button, cn, type Theme } from "@smartdock/ui";
import { Check, Cloud, Cpu, KeyRound, LoaderCircle, Moon, Sun } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { bridge, type DownloadProgress, secretFetch, type VoiceStatus, voice } from "../lib/native";
import type { Prefs } from "../lib/storage";

type Brain = "local" | "free" | "byok";

const STEPS = ["Theme", "Brain", "Voice", "Toolbar", "Privacy", "Try it"] as const;

const RECOMMENDED_LOCAL = "qwen3:8b";

export interface OnboardingProps {
  theme: Theme;
  onTheme: (t: Theme) => void;
  settings: AgentSettings;
  onSettings: (update: (s: AgentSettings) => AgentSettings) => void;
  library: Library;
  onLibrary: (update: (l: Library) => Library) => void;
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
  voiceStatus: VoiceStatus | null;
  download: DownloadProgress | null;
  /** Finished: `openModels` when the user still has to add a cloud key. */
  onDone: (openModels: boolean) => void;
}

export function Onboarding(props: OnboardingProps) {
  const { prefs, onPrefs, onDone } = props;
  const [step, setStep] = useState(0);
  const [brain, setBrain] = useState<Brain>("local");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  // Move focus to each step's heading so screen readers announce it.
  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  const finish = () => {
    onPrefs({ ...prefs, onboarded: true });
    onDone(brain !== "local");
  };
  const last = step === STEPS.length - 1;

  return (
    <section aria-labelledby={titleId} className="flex h-full flex-col">
      <ol aria-label="Setup steps" className="mb-3 flex gap-1">
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={i === step ? "step" : undefined}
            className={cn(
              "flex-1 rounded-full py-0.5 text-center text-[11px]",
              i === step
                ? "bg-accent-subtle font-medium text-accent"
                : i < step
                  ? "text-fg"
                  : "text-muted",
            )}
          >
            {s}
          </li>
        ))}
      </ol>
      <h3
        id={titleId}
        ref={headingRef}
        tabIndex={-1}
        className="mb-1 text-sm font-semibold text-fg outline-none"
      >
        {TITLES[step]}
      </h3>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {step === 0 && <ThemeStep {...props} />}
        {step === 1 && <BrainStep {...props} brain={brain} setBrain={setBrain} />}
        {step === 2 && <VoiceStep {...props} />}
        {step === 3 && <ToolbarStep {...props} />}
        {step === 4 && <PrivacyStep {...props} />}
        {step === 5 && <TryStep brain={brain} />}
      </div>
      <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
        <Button variant="ghost" size="sm" onClick={finish}>
          Skip setup
        </Button>
        <span className="flex-1" />
        {step > 0 && (
          <Button variant="secondary" onClick={() => setStep(step - 1)}>
            Back
          </Button>
        )}
        <Button onClick={() => (last ? finish() : setStep(step + 1))}>
          {last ? (brain === "local" ? "Done" : "Done — add my key") : "Next"}
        </Button>
      </div>
    </section>
  );
}

const TITLES = [
  "Welcome to Smart Dock. Pick a look.",
  "Pick the brain",
  "Voice (optional)",
  "Choose a starter toolbar",
  "Privacy",
  "Try it",
];

function Choice({
  selected,
  onSelect,
  icon,
  title,
  body,
  name,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: ReactNode;
  title: string;
  body: string;
  name: string;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-card border p-3 focus-within:outline-2 focus-within:outline-accent",
        selected ? "border-accent bg-accent-subtle" : "border-border bg-surface-2 hover:bg-surface",
      )}
    >
      <input type="radio" name={name} checked={selected} onChange={onSelect} className="sr-only" />
      <span className={cn("mt-0.5", selected ? "text-accent" : "text-muted")} aria-hidden>
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-ui font-medium text-fg">{title}</span>
        <span className="block text-xs text-muted">{body}</span>
      </span>
    </label>
  );
}

function ThemeStep({ theme, onTheme }: OnboardingProps) {
  const pick = (t: Theme) => {
    applyTheme(t);
    onTheme(t);
  };
  return (
    <fieldset className="grid grid-cols-2 gap-2">
      <legend className="mb-2 text-xs text-muted">
        Smart Dock sits next to Excel. You can switch any time with the sun/moon button in Settings.
      </legend>
      <Choice
        name="theme"
        selected={theme === "dark"}
        onSelect={() => pick("dark")}
        icon={<Moon className="size-4" />}
        title="Dark gray"
        body="Calm on dark desktops."
      />
      <Choice
        name="theme"
        selected={theme === "light"}
        onSelect={() => pick("light")}
        icon={<Sun className="size-4" />}
        title="White"
        body="Matches Excel's default look."
      />
    </fieldset>
  );
}

type Probe = { id: ProviderId; name: string; models: ModelInfo[] };

function BrainStep({
  settings,
  onSettings,
  brain,
  setBrain,
}: OnboardingProps & { brain: Brain; setBrain: (b: Brain) => void }) {
  const [found, setFound] = useState<Probe[] | null>(null);
  const [checks, setChecks] = useState(0);

  useEffect(() => {
    if (brain !== "local") return;
    let live = true;
    setFound(null);
    void (async () => {
      const results: Probe[] = [];
      for (const def of PROVIDER_DEFS.filter((p) => p.probe)) {
        const models = await probeLocal(
          resolveModel({ provider: def.id, model: "" }, settings.providers),
          secretFetch,
        );
        if (models) results.push({ id: def.id, name: def.name, models });
      }
      if (live) setFound(results);
    })();
    return () => {
      live = false;
    };
    // Probe when "local" is picked and on "Check again", not on every settings change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brain, checks]);

  const planner = settings.roles.planner;
  const use = (provider: ProviderId, model: string) =>
    onSettings((s) => ({
      ...s,
      providers: {
        ...s.providers,
        [provider]: {
          ...s.providers[provider],
          baseUrl: s.providers[provider]?.baseUrl ?? providerDef(provider).baseUrl,
          enabled: true,
        },
      },
      roles: { ...s.roles, planner: { provider, model } },
    }));

  return (
    <div className="space-y-2">
      <fieldset className="space-y-2">
        <legend className="sr-only">Where your AI model runs</legend>
        <Choice
          name="brain"
          selected={brain === "local"}
          onSelect={() => setBrain("local")}
          icon={<Cpu className="size-4" />}
          title="Free & private — on this PC"
          body="Ollama, LM Studio or llama.cpp. Nothing leaves your computer."
        />
        <Choice
          name="brain"
          selected={brain === "free"}
          onSelect={() => setBrain("free")}
          icon={<Cloud className="size-4" />}
          title="Free cloud"
          body="A free key from Google Gemini, Groq or OpenRouter. Free tiers may use your prompts for training."
        />
        <Choice
          name="brain"
          selected={brain === "byok"}
          onSelect={() => setBrain("byok")}
          icon={<KeyRound className="size-4" />}
          title="I have an API key"
          body="OpenAI, Anthropic, Mistral, DeepSeek, xAI, Azure or any OpenAI-compatible endpoint."
        />
      </fieldset>

      {brain === "local" && (
        <div aria-live="polite" className="rounded-card border border-border p-3 text-xs">
          {found === null ? (
            <p className="flex items-center gap-2 text-muted">
              <LoaderCircle
                className="size-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
              Looking for a model server on this PC…
            </p>
          ) : found.some((f) => f.models.length) ? (
            <div className="space-y-1">
              <p className="text-muted">Found on this PC — pick the model to plan with:</p>
              {found.flatMap((f) =>
                f.models.slice(0, 8).map((m) => {
                  const on = planner?.provider === f.id && planner.model === m.id;
                  return (
                    <button
                      key={`${f.id}/${m.id}`}
                      type="button"
                      aria-pressed={on}
                      onClick={() => use(f.id, m.id)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-control px-2 py-1 text-left font-mono",
                        "focus-visible:outline-2 focus-visible:outline-accent",
                        on ? "bg-accent-subtle text-accent" : "text-fg hover:bg-surface-2",
                      )}
                    >
                      {on ? <Check className="size-3.5" aria-hidden /> : <span className="w-3.5" />}
                      {m.id}
                      <span className="ml-auto font-sans text-muted">{f.name}</span>
                    </button>
                  );
                }),
              )}
            </div>
          ) : (
            <div className="space-y-1.5 text-muted">
              <p>
                {found.length
                  ? `${found.map((f) => f.name).join(", ")} is running but has no models yet.`
                  : "No local model server found."}{" "}
                To set one up (about 5 GB, one time):
              </p>
              <ol className="list-decimal space-y-0.5 pl-4">
                <li>
                  Install Ollama from{" "}
                  <span className="select-all font-mono text-fg">ollama.com/download</span>
                </li>
                <li>
                  In a terminal run{" "}
                  <span className="select-all font-mono text-fg">
                    ollama pull {RECOMMENDED_LOCAL}
                  </span>
                </li>
              </ol>
              <Button size="sm" variant="secondary" onClick={() => setChecks((c) => c + 1)}>
                Check again
              </Button>
            </div>
          )}
        </div>
      )}
      {brain !== "local" && (
        <p className="text-xs text-muted">
          When you finish, Settings → Models opens so you can paste the key. It's stored in Windows
          Credential Manager, never in a file.
        </p>
      )}
    </div>
  );
}

function VoiceStep({ voiceStatus, download }: OnboardingProps) {
  const [error, setError] = useState<string | null>(null);
  const model = voiceStatus?.models.find((m) => m.id === voiceStatus.activeModel);
  if (!voiceStatus || !model)
    return <p className="text-xs text-muted">Voice is available in the desktop app.</p>;
  const active = download && download.model === model.id && download.stage !== "error";
  const pct = active && download.total ? Math.round((download.received / download.total) * 100) : 0;
  return (
    <div className="space-y-2 text-xs">
      <p className="text-muted">
        Hold <kbd className="font-mono text-fg">{voiceStatus.hotkey}</kbd> and speak; speech is
        turned into text on this PC by {model.name}. It's a one-time download of{" "}
        {Math.round(model.sizeBytes / 1e6)} MB. You can skip this and type instead.
      </p>
      {model.installed ? (
        <p className="flex items-center gap-1.5 text-accent">
          <Check className="size-3.5" aria-hidden /> Speech model installed.
        </p>
      ) : active ? (
        <div className="space-y-1" aria-live="polite">
          <progress
            value={pct}
            max={100}
            aria-label="Speech model download"
            className="h-1.5 w-full accent-[var(--ae-accent)]"
          />
          <p className="text-muted">
            {download.stage === "verifying" ? "Checking the download…" : `Downloading… ${pct}%`} You
            can carry on with setup.
          </p>
        </div>
      ) : (
        <Button
          variant="secondary"
          onClick={() =>
            void voice
              .download(model.id)
              .catch((e) => setError(e instanceof Error ? e.message : String(e)))
          }
        >
          Download speech model
        </Button>
      )}
      {(error || download?.stage === "error") && (
        <p role="alert" className="text-danger">
          {error ?? download?.error}
        </p>
      )}
    </div>
  );
}

function ToolbarStep({ library, onLibrary }: OnboardingProps) {
  const has = (name: string) => library.toolbars.some((t) => t.name === name);
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted">
        One-click buttons next to the text box. Pick as many as you like; you can rearrange them
        later under the blocks icon.
      </p>
      {STARTER_PACKS.map((p) => {
        const installed = has(p.toolbars[0]?.name ?? p.name);
        return (
          <div
            key={p.name}
            className="flex items-center gap-2 rounded-control border border-border bg-surface-2 px-2 py-1.5"
          >
            <div className="min-w-0 flex-1">
              <p className="text-ui text-fg">{p.name}</p>
              <p className="text-[11px] text-muted">{p.description}</p>
            </div>
            {installed ? (
              <span className="flex items-center gap-1 text-xs text-accent">
                <Check className="size-3.5" aria-hidden /> Added
              </span>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Add the ${p.name} toolbar`}
                onClick={() => onLibrary((l) => importPack(l, p).lib)}
              >
                Add
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  title,
  body,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  title: string;
  body: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-control p-1.5 hover:bg-surface-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-[var(--ae-accent)]"
      />
      <span>
        <span className="block text-ui text-fg">{title}</span>
        <span className="block text-xs text-muted">{body}</span>
      </span>
    </label>
  );
}

function PrivacyStep({ settings, onSettings, prefs, onPrefs }: OnboardingProps) {
  const p = settings.privacy;
  const setPrivacy = (patch: Partial<typeof p>) =>
    onSettings((s) => ({ ...s, privacy: { ...s.privacy, ...patch } }));
  return (
    <div className="space-y-1">
      <p className="mb-1 text-xs text-muted">
        Your workbook stays on this PC. A model only ever sees its structure and a few sample rows,
        never the whole sheet. Tighten that further if you like:
      </p>
      <Toggle
        checked={p.localOnly}
        onChange={(v) => setPrivacy({ localOnly: v })}
        title="Local-only mode"
        body="Never contact a cloud model, even if one is set up."
      />
      <Toggle
        checked={p.schemaOnly}
        onChange={(v) => setPrivacy({ schemaOnly: v })}
        title="Schema-only for cloud models"
        body="Send headers, types and at most 5 sample rows."
      />
      <Toggle
        checked={prefs.saveHistory}
        onChange={(v) => onPrefs({ ...prefs, saveHistory: v })}
        title="Remember my request history"
        body="Keeps the History list on this PC between sessions. Off: it's cleared when Smart Dock closes. Your toolbars and buttons are always saved, and Undo works until the workbook closes either way."
      />
      <Toggle
        checked={prefs.updateCheck}
        onChange={(v) => onPrefs({ ...prefs, updateCheck: v })}
        title="Check for updates"
        body="Once a day, ask GitHub Releases whether a newer version exists. No personal data is sent."
      />
      <Toggle
        checked={prefs.crashReports}
        onChange={(v) => onPrefs({ ...prefs, crashReports: v })}
        title="Send crash reports"
        body="Off by default. Reports hold the error and app/Windows version — never workbook data, prompts or keys."
      />
      <p className="pt-1 text-[11px] text-muted">
        Private columns (masked before anything goes to a cloud model) are in Settings → Privacy.
      </p>
    </div>
  );
}

function TryStep({ brain }: { brain: Brain }) {
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "busy" }
    | { kind: "ok"; wb: string }
    | { kind: "error"; text: string }
  >({ kind: "idle" });
  const open = async () => {
    setState({ kind: "busy" });
    try {
      const r = await bridge.call<{ result: { workbook: string } }>("workbook.sample", {});
      setState({ kind: "ok", wb: r.result.workbook });
    } catch (e) {
      const err = e as { kind?: string; message?: string };
      setState({
        kind: "error",
        text:
          err.kind === "excel_not_running"
            ? "Open Excel first (any blank workbook is fine), then try again."
            : (err.message ?? String(e)),
      });
    }
  };
  return (
    <div className="space-y-2 text-xs">
      <p className="text-muted">
        Open a small, messy invoice list in a new workbook (nothing of yours is touched), then try
        these in the box above:
      </p>
      <ul className="space-y-1 font-mono text-fg">
        <li>
          <span className="text-accent">trim</span> — strip stray spaces
        </li>
        <li>
          <span className="text-accent">dedupe by email</span> — remove the repeated invoice
        </li>
        <li>
          <span className="text-accent">text to number amount</span> — fix numbers stored as text
        </li>
        {brain === "local" && (
          <li>
            <span className="text-accent">highlight overdue open invoices in red</span> — the AI
            plans it
          </li>
        )}
      </ul>
      <p className="text-muted">
        Every change is previewed first and <kbd className="font-mono text-fg">Ctrl+Alt+Z</kbd>{" "}
        undoes it.
      </p>
      <Button variant="secondary" onClick={() => void open()} disabled={state.kind === "busy"}>
        {state.kind === "busy" ? "Opening…" : "Open the sample workbook"}
      </Button>
      <p aria-live="polite" className={state.kind === "error" ? "text-danger" : "text-accent"}>
        {state.kind === "ok" && `Opened ${state.wb}.`}
        {state.kind === "error" && state.text}
      </p>
    </div>
  );
}
