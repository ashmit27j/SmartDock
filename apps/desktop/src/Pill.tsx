import { type AgentSettings, type Snapshot, snapshot } from "@smartdock/agent";
import { type Library, PackError, parseDeepLink, parsePack, toolbarFor } from "@smartdock/recipes";
import {
  applyTheme,
  clearStoredTheme,
  cn,
  IconButton,
  MicButton,
  readStoredTheme,
  systemTheme,
  type Theme,
} from "@smartdock/ui";
import { listen } from "@tauri-apps/api/event";
import { Blocks, GripVertical, History, RefreshCw, Settings2, X } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Feedback } from "./components/Feedback";
import { GoogleSheets } from "./components/GoogleSheets";
import { HistoryView } from "./components/HistoryView";
import { LibraryView } from "./components/LibraryView";
import { Onboarding } from "./components/Onboarding";
import { AboutSettings, PrivacySettings } from "./components/PrivacySettings";
import { RunView } from "./components/RunView";
import { SettingsView } from "./components/SettingsView";
import { CommandList, commandMatches, Toolbar } from "./components/Toolbar";
import { VoiceSettings } from "./components/VoiceSettings";
import {
  bridge,
  crashes,
  inTauri,
  onDeepLink,
  overlay,
  secretFetch,
  shell,
  updates,
} from "./lib/native";
import {
  clearHistory,
  loadLibrary,
  loadPrefs,
  loadSettings,
  type Prefs,
  saveLibrary,
  savePrefs,
  saveSettings,
} from "./lib/storage";
import { useAgent } from "./useAgent";
import { useVoice } from "./useVoice";

const WIDTH = 600;
const PILL_HEIGHT = 60;
const PANEL_HEIGHT = 560;

type View = "run" | "history" | "settings" | "library" | "commands" | "welcome" | null;
type Status = {
  state: "ok" | "noWorkbook" | "noExcel" | "error";
  text: string;
  workbook?: string | null;
  /** "2016" | "2019" | "2021" | "365", probed by the bridge. */
  tier?: string;
};

const STATUS_COLOR: Record<Status["state"], string> = {
  ok: "bg-accent",
  noWorkbook: "bg-warning",
  noExcel: "bg-muted/60",
  error: "bg-danger",
};

const VIEW_LABEL: Record<Exclude<View, null>, string> = {
  run: "Plan and preview",
  history: "History",
  settings: "Settings",
  library: "Toolbars and tools",
  commands: "Commands",
  welcome: "Set up Smart Dock",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function useExcelStatus(): Status {
  const [status, setStatus] = useState<Status>({ state: "noExcel", text: "Checking Excel…" });
  useEffect(() => {
    let alive = true;
    const check = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const s = await bridge.call<{
          excel: string;
          workbook?: string | null;
          app?: string;
          features?: { tier?: string };
        }>("bridge.status");
        if (!alive) return;
        setStatus(
          s.excel !== "running"
            ? { state: "noExcel", text: "Excel isn't running" }
            : s.workbook
              ? {
                  state: "ok",
                  text:
                    s.app === "sheets"
                      ? `Google Sheet: ${s.workbook}`
                      : `Connected to ${s.workbook}${s.features?.tier ? ` · Excel ${s.features.tier}` : ""}`,
                  workbook: s.workbook,
                  tier: s.features?.tier,
                }
              : { state: "noWorkbook", text: "Excel is open, but no workbook" },
        );
      } catch (e) {
        if (alive)
          setStatus({ state: "error", text: e instanceof Error ? e.message : "Bridge error" });
      }
    };
    check();
    const t = window.setInterval(check, 5000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  return status;
}

export function Pill() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [theme, setTheme] = useState<Theme>(() => readStoredTheme() ?? systemTheme());
  const [text, setText] = useState("");
  const [view, setView] = useState<View>(() => (loadPrefs().onboarded ? null : "welcome"));
  const [updateReady, setUpdateReady] = useState<string | null>(null);
  const [settings, setSettings] = useState<AgentSettings>(loadSettings);
  const updateSettings = useCallback((update: (s: AgentSettings) => AgentSettings) => {
    setSettings((s) => {
      const next = update(s);
      saveSettings(next);
      return next;
    });
  }, []);
  const [library, setLibrary] = useState<Library>(loadLibrary);
  const updateLibrary = useCallback((update: (l: Library) => Library) => {
    setLibrary((l) => {
      const next = update(l);
      saveLibrary(next);
      return next;
    });
  }, []);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const updatePrefs = useCallback((p: Prefs) => {
    setPrefs((old) => {
      if (old.saveHistory && !p.saveHistory) clearHistory();
      return p;
    });
    savePrefs(p);
  }, []);
  const agent = useAgent(settings, updateSettings, { library, updateLibrary, prefs });
  const status = useExcelStatus();
  const toolbar = toolbarFor(library, status.workbook);
  const excelTier = status.tier;
  const { phase, undo, reset, showInstall, showError } = agent;
  const [cmdIndex, setCmdIndex] = useState(-1);
  const slash = text.trimStart().startsWith("/") && !agent.busy;
  const commands = useMemo(
    () => (slash ? commandMatches(library, text) : []),
    [slash, library, text],
  );
  const prefetch = useRef<Promise<Snapshot> | null>(null);
  const voiceIn = useVoice({
    // Read the workbook while the user is still talking, so the transcript can be grounded at once.
    onListen: () => {
      const p = snapshot(bridge);
      p.catch(() => {});
      prefetch.current = p;
    },
    onTranscript: (t) => {
      const prefetched = prefetch.current ?? undefined;
      prefetch.current = null;
      void agent.submit(t.text, { source: "voice", prefetched, heardMs: t.processMs });
    },
    onError: (kind, message) => {
      prefetch.current = null;
      if (!agent.busy) agent.showError(kind, message);
    },
  });
  const { mic, levels } = voiceIn;

  const panelOpen = view !== null;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (phase.kind !== "idle") setView("run");
    else setView((v) => (v === "run" ? null : v)); // run finished/undone: close the empty run panel
  }, [phase.kind]);

  // "/" opens the command list; clearing it closes the list.
  useEffect(() => {
    setCmdIndex(-1);
    if (slash) setView((v) => (v === "run" ? v : "commands"));
    else setView((v) => (v === "commands" ? null : v));
  }, [slash]);

  useEffect(() => {
    void overlay.setSize(WIDTH, panelOpen ? PANEL_HEIGHT : PILL_HEIGHT);
  }, [panelOpen]);

  // Daily update check and, when opted in, sending saved crash reports (Phase 6). Once per start.
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  useEffect(() => {
    const p = prefsRef.current;
    const due = !p.lastUpdateCheck || Date.now() - Date.parse(p.lastUpdateCheck) > DAY_MS;
    if (p.updateCheck && due)
      void updates
        .check()
        .then((info) => {
          updatePrefs({ ...prefsRef.current, lastUpdateCheck: new Date().toISOString() });
          if (info?.available) setUpdateReady(info.available);
        })
        .catch(() => {});
    if (p.crashReports)
      void crashes
        .status()
        .then((c) => (c?.canSend && c.pending.length ? crashes.send() : 0))
        .catch(() => {});
  }, [updatePrefs]);

  // Focus the input whenever the overlay gets focus (hotkey, tray, click).
  useEffect(() => {
    const focusInput = () => inputRef.current?.focus();
    focusInput();
    window.addEventListener("focus", focusInput);
    return () => window.removeEventListener("focus", focusInput);
  }, []);

  // smartdock://install?… (website gallery): confirm in the panel before anything changes.
  useEffect(() => {
    const handle = async (link: string) => {
      try {
        const r = parseDeepLink(link);
        if (!r) return;
        if ("pack" in r) {
          showInstall(r.pack, "an install link");
          return;
        }
        const res = await secretFetch({ timeoutMs: 15_000 })(r.url, { method: "GET" });
        if (!res.ok) throw new PackError(`Couldn't download the pack (HTTP ${res.status}).`);
        showInstall(parsePack(await res.text()), new URL(r.url).host);
      } catch (e) {
        showError("pack", e instanceof Error ? e.message : String(e));
      }
    };
    void shell.takeDeepLink().then((l) => {
      if (l) void handle(l);
    });
    return onDeepLink((l) => void handle(l));
  }, [showInstall, showError]);

  const closePanel = useCallback(() => {
    if (agent.busy) return;
    setView(null);
    reset();
  }, [agent.busy, reset]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (voiceIn.mic === "listening") voiceIn.cancel();
      else if (view === "commands") setText("");
      else if (panelOpen && !agent.busy) closePanel();
      else void overlay.hide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelOpen, view, agent.busy, closePanel, voiceIn]);

  // Ctrl+Alt+Z (global, registered in Rust): undo the last AI action.
  useEffect(() => {
    if (!inTauri) return;
    const off = listen("undo-last", () => void undo());
    return () => {
      void off.then((f) => f());
    };
  }, [undo]);

  const chooseCommand = (insert: string) => {
    setText(insert);
    setCmdIndex(-1);
    inputRef.current?.focus();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const picked = cmdIndex >= 0 ? commands[cmdIndex] : undefined;
    if (slash && picked) {
      chooseCommand(picked.insert);
      return;
    }
    if (!text.trim() || agent.busy) return;
    void agent.submit(text);
    setText("");
  };

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (!slash || !commands.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = commands.length;
      setCmdIndex((i) => (e.key === "ArrowDown" ? (i + 1) % n : (i - 1 + n) % n));
    } else if (e.key === "Tab") {
      e.preventDefault();
      chooseCommand((commands[Math.max(0, cmdIndex)] ?? commands[0])?.insert ?? text);
    }
  };

  const heading =
    view === "library"
      ? `Toolbars & tools · ${toolbar.name}`
      : view === "commands"
        ? "Commands · ↑↓ pick · Tab completes · Enter runs"
        : view === "run"
          ? phase.kind === "idle"
            ? ""
            : `“${"request" in phase && phase.request ? phase.request : ""}”`
          : view
            ? VIEW_LABEL[view]
            : "";

  return (
    <div className="flex h-full w-full flex-col p-2">
      <div
        data-tauri-drag-region
        className="flex h-11 w-full shrink-0 items-center gap-1 rounded-full border border-border bg-surface px-1.5 shadow-elevated"
      >
        <GripVertical
          aria-hidden
          className="pointer-events-none size-4 shrink-0 text-muted opacity-60"
        />
        <MicButton
          state={mic}
          disabled={agent.busy && mic === "idle"}
          title={
            mic === "idle"
              ? `Hold to talk (or hold ${voiceIn.status?.hotkey ?? "Ctrl+Alt+Space"})`
              : undefined
          }
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            voiceIn.press();
          }}
          onPointerUp={voiceIn.release}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
              e.preventDefault();
              voiceIn.press();
              voiceIn.release();
            }
          }}
        />

        <form onSubmit={onSubmit} className="flex min-w-0 flex-1">
          {mic !== "idle" ? (
            <VoiceHud mic={mic} levels={levels} hotkey={voiceIn.source === "hotkey"} />
          ) : (
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onInputKey}
              placeholder={
                agent.notice ?? (agent.busy ? "Working…" : "Type a request, or / for commands")
              }
              aria-label="Request for Smart Dock"
              aria-autocomplete="list"
              spellCheck={false}
              disabled={agent.busy}
              className={cn(
                "h-8 min-w-0 flex-1 select-text rounded-control bg-transparent px-2 text-ui text-fg outline-none",
                agent.notice ? "placeholder:text-accent" : "placeholder:text-muted",
              )}
            />
          )}
        </form>

        {agent.recording !== null && (
          <button
            type="button"
            onClick={() => void agent.submit("stop recording")}
            title="Recording steps. Click to stop and save them as a button."
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-danger/40 px-2 text-[11px] font-medium text-danger focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span
              aria-hidden
              className="size-2 animate-pulse rounded-full bg-danger motion-reduce:animate-none"
            />
            REC {agent.recording.length}
          </button>
        )}
        {agent.refreshEvery !== null && (
          <IconButton
            label={`Refreshing every ${agent.refreshEvery} min. Click to stop.`}
            onClick={() => void agent.submit("stop refreshing")}
          >
            <RefreshCw className="size-4 text-accent" aria-hidden />
          </IconButton>
        )}

        <div aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-border" />
        <Toolbar
          lib={library}
          toolbar={toolbar}
          disabled={agent.busy}
          onRun={(t) => void agent.runButton(t)}
        />
        <IconButton
          label="Toolbars & tools"
          active={view === "library"}
          onClick={() => setView(view === "library" ? null : "library")}
        >
          <Blocks className="size-4" aria-hidden />
        </IconButton>
        <div aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-border" />

        <span
          role="img"
          className={cn("mx-1 size-2 shrink-0 rounded-full", STATUS_COLOR[status.state])}
          title={status.text}
          aria-label={status.text}
        />
        <IconButton
          label="History"
          active={view === "history"}
          onClick={() => setView(view === "history" ? null : "history")}
        >
          <History className="size-4" aria-hidden />
        </IconButton>
        <IconButton
          label={updateReady ? `Settings (version ${updateReady} is available)` : "Settings"}
          active={view === "settings"}
          onClick={() => setView(view === "settings" ? null : "settings")}
          className="relative"
        >
          <Settings2 className="size-4" aria-hidden />
          {updateReady && (
            <span aria-hidden className="absolute right-1 top-1 size-1.5 rounded-full bg-accent" />
          )}
        </IconButton>
        <IconButton label="Hide (Esc)" onClick={() => void overlay.hide()}>
          <X className="size-4" aria-hidden />
        </IconButton>
      </div>

      {panelOpen && (
        <section
          aria-label={view ? VIEW_LABEL[view] : undefined}
          className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-elevated"
        >
          <header className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
            <h2 className="truncate text-xs font-medium text-muted">{heading}</h2>
            <div className="flex items-center">
              <IconButton label="Close panel" onClick={closePanel} disabled={agent.busy}>
                <X className="size-4" aria-hidden />
              </IconButton>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {view === "welcome" && (
              <Onboarding
                theme={theme}
                onTheme={setTheme}
                settings={settings}
                onSettings={updateSettings}
                library={library}
                onLibrary={updateLibrary}
                prefs={prefs}
                onPrefs={updatePrefs}
                voiceStatus={voiceIn.status}
                download={voiceIn.download}
                onDone={(openModels) => setView(openModels ? "settings" : null)}
              />
            )}
            {view === "commands" && (
              <CommandList
                items={commands}
                active={cmdIndex}
                onChoose={(c) => chooseCommand(c.insert)}
              />
            )}
            {view === "library" && (
              <LibraryView
                lib={library}
                onChange={updateLibrary}
                workbook={status.workbook ?? null}
                prefs={prefs}
                onPrefs={updatePrefs}
                onRun={(t) => void agent.runButton(t)}
                onInstall={showInstall}
              />
            )}
            {view === "history" && (
              <HistoryView entries={agent.history} onUndo={(id) => void undo(id)} />
            )}
            {view === "settings" && (
              <div className="space-y-5">
                <section aria-labelledby="settings-model">
                  <h3 id="settings-model" className="mb-2 text-xs font-medium text-fg">
                    Models
                  </h3>
                  <SettingsView value={settings} onChange={updateSettings} ledger={agent.ledger} />
                </section>
                <section aria-labelledby="settings-voice">
                  <h3 id="settings-voice" className="mb-2 text-xs font-medium text-fg">
                    Voice
                  </h3>
                  <VoiceSettings
                    status={voiceIn.status}
                    download={voiceIn.download}
                    onChanged={() => void voiceIn.refresh()}
                  />
                </section>
                <section aria-labelledby="settings-sheets">
                  <h3 id="settings-sheets" className="mb-2 text-xs font-medium text-fg">
                    Google Sheets <span className="font-normal text-muted">(beta)</span>
                  </h3>
                  <GoogleSheets />
                </section>
                <section aria-labelledby="settings-privacy">
                  <h3 id="settings-privacy" className="mb-2 text-xs font-medium text-fg">
                    Privacy
                  </h3>
                  <PrivacySettings value={settings} onChange={updateSettings} />
                </section>
                <section aria-labelledby="settings-about">
                  <h3 id="settings-about" className="mb-2 text-xs font-medium text-fg">
                    About &amp; updates
                  </h3>
                  <ThemeChoice
                    theme={theme}
                    onTheme={(t) => {
                      if (t === "system") {
                        clearStoredTheme();
                        const sys = systemTheme();
                        applyTheme(sys, false);
                        setTheme(sys);
                      } else {
                        applyTheme(t);
                        setTheme(t);
                      }
                    }}
                  />
                  <AboutSettings prefs={prefs} onPrefs={updatePrefs} />
                </section>
                <section aria-labelledby="settings-feedback">
                  <h3 id="settings-feedback" className="mb-2 text-xs font-medium text-fg">
                    Send feedback <span className="font-normal text-muted">(beta)</span>
                  </h3>
                  <Feedback excel={status.state === "ok" ? excelTier : undefined} />
                  <button
                    type="button"
                    onClick={() => setView("welcome")}
                    className="mt-2 px-1 text-xs text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    Run first-time setup again
                  </button>
                </section>
              </div>
            )}
            {view === "run" && phase.kind !== "idle" && (
              <RunView
                phase={phase}
                onApply={() => void agent.apply()}
                onConfirm={(spec) => void agent.confirm(spec)}
                onCancel={closePanel}
                onUndo={(id) => void undo(id)}
                onRepair={() => void agent.repair()}
                onOpenSettings={() => setView("settings")}
                actions={{
                  onFix: (f) => void agent.runFix(f),
                  onVars: (v) => void agent.submitVars(v),
                  onWriteMacro: (t) => void agent.writeMacroFromText(t),
                  onRunMacro: () => void agent.runMacro(),
                  onPickMacro: agent.pickMacro,
                  onSaveMacro: agent.saveMacro,
                  onRunChain: () => void agent.runChain(),
                  onInstall: agent.install,
                  onSaveSuggestion: agent.saveSuggestion,
                  onDismissSuggestion: agent.dismissSuggest,
                }}
              />
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/** Voice HUD (§7.1): live input level while listening, then a spinner line while transcribing. */
function VoiceHud({
  mic,
  levels,
  hotkey,
}: {
  mic: "listening" | "processing";
  levels: number[];
  hotkey: boolean;
}) {
  return (
    <div role="status" className="flex h-8 min-w-0 flex-1 items-center gap-2 px-2">
      <div aria-hidden className="flex h-6 shrink-0 items-center gap-[2px]">
        {levels.map((l, i) => (
          <span
            key={i}
            className={cn(
              "w-[3px] rounded-full transition-[height] duration-75 motion-reduce:transition-none",
              mic === "listening" ? "bg-accent" : "bg-muted/40",
            )}
            style={{ height: `${Math.max(3, Math.round(Math.sqrt(l) * 24))}px` }}
          />
        ))}
      </div>
      <span className="truncate text-xs text-muted">
        {mic === "listening"
          ? hotkey
            ? "Listening… let go of the keys to send"
            : "Listening… release (or tap again) to send · Esc cancels"
          : "Transcribing on this PC…"}
      </span>
    </div>
  );
}

/** Appearance (moved out of the pill: the pill keeps only what you use while working). */
function ThemeChoice({ theme, onTheme }: { theme: Theme; onTheme: (t: Theme | "system") => void }) {
  const stored = readStoredTheme();
  const current: Theme | "system" = stored ?? "system";
  const options: { id: Theme | "system"; label: string }[] = [
    { id: "system", label: "Match Windows" },
    { id: "light", label: "Light" },
    { id: "dark", label: "Dark" },
  ];
  return (
    <div role="radiogroup" aria-label="Theme" className="mb-2 flex items-center gap-1 px-1">
      <span className="mr-1 text-ui text-fg">Theme</span>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={current === o.id}
          data-theme-now={theme}
          onClick={() => onTheme(o.id)}
          className={cn(
            "rounded-full border px-2.5 py-0.5 text-xs focus-visible:outline-2 focus-visible:outline-accent",
            current === o.id
              ? "border-accent bg-accent-subtle text-fg"
              : "border-border text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
