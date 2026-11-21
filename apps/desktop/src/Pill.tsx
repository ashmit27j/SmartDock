import type { ProviderSettings } from "@autoexcel/agent";
import {
  applyTheme,
  cn,
  IconButton,
  MicButton,
  readStoredTheme,
  systemTheme,
  type Theme,
} from "@autoexcel/ui";
import { listen } from "@tauri-apps/api/event";
import {
  CopyMinus,
  GripVertical,
  History,
  Moon,
  Settings2,
  Snowflake,
  Sun,
  Table2,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { HistoryView } from "./components/HistoryView";
import { RunView } from "./components/RunView";
import { SettingsView } from "./components/SettingsView";
import { bridge, inTauri, overlay } from "./lib/native";
import { loadProvider, saveProvider } from "./lib/storage";
import { useAgent } from "./useAgent";

/** Placeholder slots; customisable toolbars arrive in Phase 4. */
const STARTER_SLOTS = [
  { id: "dedupe", label: "Remove duplicates", icon: CopyMinus },
  { id: "freeze", label: "Freeze headers", icon: Snowflake },
  { id: "table", label: "Convert to table", icon: Table2 },
] as const;

const WIDTH = 560;
const PILL_HEIGHT = 60;
const PANEL_HEIGHT = 560;

type View = "run" | "history" | "settings" | null;
type Status = { state: "ok" | "noWorkbook" | "noExcel" | "error"; text: string };

const STATUS_COLOR: Record<Status["state"], string> = {
  ok: "bg-accent",
  noWorkbook: "bg-warning",
  noExcel: "bg-muted/60",
  error: "bg-danger",
};

function useExcelStatus(): Status {
  const [status, setStatus] = useState<Status>({ state: "noExcel", text: "Checking Excel…" });
  useEffect(() => {
    let alive = true;
    const check = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const s = await bridge.call<{ excel: string; workbook?: string | null }>("bridge.status");
        if (!alive) return;
        setStatus(
          s.excel !== "running"
            ? { state: "noExcel", text: "Excel isn't running" }
            : s.workbook
              ? { state: "ok", text: `Connected to ${s.workbook}` }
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
  const [view, setView] = useState<View>(null);
  const [provider, setProvider] = useState<ProviderSettings>(loadProvider);
  const agent = useAgent(provider);
  const status = useExcelStatus();
  const { phase, undo, reset } = agent;

  const panelOpen = view !== null;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (phase.kind !== "idle") setView("run");
    else setView((v) => (v === "run" ? null : v)); // run finished/undone: close the empty run panel
  }, [phase.kind]);

  useEffect(() => {
    void overlay.setSize(WIDTH, panelOpen ? PANEL_HEIGHT : PILL_HEIGHT);
  }, [panelOpen]);

  // Focus the input whenever the overlay gets focus (hotkey, tray, click).
  useEffect(() => {
    const focusInput = () => inputRef.current?.focus();
    focusInput();
    window.addEventListener("focus", focusInput);
    return () => window.removeEventListener("focus", focusInput);
  }, []);

  const closePanel = useCallback(() => {
    if (agent.busy) return;
    setView(null);
    reset();
  }, [agent.busy, reset]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (panelOpen && !agent.busy) closePanel();
      else void overlay.hide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelOpen, agent.busy, closePanel]);

  // Ctrl+Alt+Z (global, registered in Rust): undo the last AI action.
  useEffect(() => {
    if (!inTauri) return;
    const off = listen("undo-last", () => void undo());
    return () => {
      void off.then((f) => f());
    };
  }, [undo]);

  const updateProvider = (s: ProviderSettings) => {
    setProvider(s);
    saveProvider(s);
  };

  const toggleTheme = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    setTheme(next);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || agent.busy) return;
    void agent.submit(text);
    setText("");
  };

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
        <MicButton state="idle" disabled title="Voice input arrives in Phase 2" />

        <form onSubmit={onSubmit} className="flex min-w-0 flex-1">
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={agent.busy ? "Working…" : "Ask AutoExcel to change this workbook"}
            aria-label="Request for AutoExcel"
            spellCheck={false}
            disabled={agent.busy}
            className="h-8 min-w-0 flex-1 select-text rounded-control bg-transparent px-2 text-ui text-fg outline-none placeholder:text-muted"
          />
        </form>

        <div aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-border" />
        <div role="toolbar" aria-label="Quick tools" className="flex items-center">
          {STARTER_SLOTS.map(({ id, label, icon: Icon }) => (
            <IconButton key={id} label={`${label} (coming soon)`} disabled>
              <Icon className="size-4" aria-hidden />
            </IconButton>
          ))}
        </div>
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
          label="Model settings"
          active={view === "settings"}
          onClick={() => setView(view === "settings" ? null : "settings")}
        >
          <Settings2 className="size-4" aria-hidden />
        </IconButton>
        <IconButton label="Hide (Esc)" onClick={() => void overlay.hide()}>
          <X className="size-4" aria-hidden />
        </IconButton>
      </div>

      {panelOpen && (
        <section
          aria-label={
            view === "history" ? "History" : view === "settings" ? "Settings" : "Plan and preview"
          }
          className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-elevated"
        >
          <header className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
            <h2 className="text-xs font-medium text-muted">
              {view === "history"
                ? "History"
                : view === "settings"
                  ? "Settings"
                  : phase.kind === "idle"
                    ? ""
                    : `“${"request" in phase && phase.request ? phase.request : ""}”`}
            </h2>
            <div className="flex items-center">
              {view === "settings" && (
                <IconButton
                  label={theme === "dark" ? "Switch to white theme" : "Switch to dark gray theme"}
                  onClick={toggleTheme}
                >
                  {theme === "dark" ? (
                    <Sun className="size-4" aria-hidden />
                  ) : (
                    <Moon className="size-4" aria-hidden />
                  )}
                </IconButton>
              )}
              <IconButton label="Close panel" onClick={closePanel} disabled={agent.busy}>
                <X className="size-4" aria-hidden />
              </IconButton>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {view === "history" && (
              <HistoryView entries={agent.history} onUndo={(id) => void undo(id)} />
            )}
            {view === "settings" && <SettingsView value={provider} onChange={updateProvider} />}
            {view === "run" && phase.kind !== "idle" && (
              <RunView
                phase={phase}
                onApply={() => void agent.apply()}
                onCancel={closePanel}
                onUndo={(id) => void undo(id)}
                onRepair={() => void agent.repair()}
                onOpenSettings={() => setView("settings")}
              />
            )}
          </div>
        </section>
      )}
    </div>
  );
}
