import {
  applyTheme,
  cn,
  IconButton,
  MicButton,
  readStoredTheme,
  systemTheme,
  type Theme,
} from "@autoexcel/ui";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  CopyMinus,
  GripVertical,
  Moon,
  MoveHorizontal,
  Snowflake,
  Sun,
  Table2,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

/** Placeholder slots; real, customisable toolbars arrive in Phase 4. */
const STARTER_SLOTS = [
  { id: "dedupe", label: "Remove duplicates", icon: CopyMinus },
  { id: "freeze", label: "Freeze headers", icon: Snowflake },
  { id: "table", label: "Convert to table", icon: Table2 },
  { id: "autofit", label: "Autofit columns", icon: MoveHorizontal },
] as const;

async function hideOverlay() {
  if (isTauri()) await getCurrentWindow().hide();
}

export function Pill() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [theme, setTheme] = useState<Theme>(() => readStoredTheme() ?? systemTheme());
  const [text, setText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Focus the input whenever the overlay is shown via the global hotkey or tray.
  useEffect(() => {
    const focusInput = () => inputRef.current?.focus();
    focusInput();
    window.addEventListener("focus", focusInput);
    return () => window.removeEventListener("focus", focusInput);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void hideOverlay();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    setTheme(next);
  }, [theme]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    // Phase 1 wires this to the Prompt Composer + agent loop.
    setNotice("Not connected to Excel yet");
    setText("");
    window.setTimeout(() => setNotice(null), 2500);
  };

  return (
    <div className="flex h-full w-full items-center p-2">
      <div
        data-tauri-drag-region
        className={cn(
          "flex h-11 w-full items-center gap-1 rounded-full border border-border px-1.5",
          // Opaque until Mica/Acrylic (window-vibrancy) lands; 92% without blur lets text bleed through.
          "bg-surface shadow-elevated",
        )}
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
            placeholder={notice ?? "Ask AutoExcel, or type a /command"}
            aria-label="Request for AutoExcel"
            spellCheck={false}
            className={cn(
              "h-8 min-w-0 flex-1 select-text rounded-control bg-transparent px-2 text-ui text-fg outline-none",
              notice ? "placeholder:text-warning" : "placeholder:text-muted",
            )}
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
          className="mx-1 size-2 shrink-0 rounded-full bg-muted/60"
          title="Not connected to Excel"
          aria-label="Not connected to Excel"
        />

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

        <IconButton label="Hide (Esc)" onClick={() => void hideOverlay()}>
          <X className="size-4" aria-hidden />
        </IconButton>
      </div>
    </div>
  );
}
