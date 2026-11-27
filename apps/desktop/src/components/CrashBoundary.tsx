import { Button } from "@smartdock/ui";
import { TriangleAlert } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { crashes, overlay, shell } from "../lib/native";

/** Window-level errors become crash reports too (saved locally; sent only if opted in). */
export function installCrashHandlers(): void {
  window.addEventListener("error", (e) => {
    const err = e.error instanceof Error ? e.error : null;
    void crashes.record("error", err?.message ?? e.message, err?.stack).catch(() => {});
  });
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    // Expected failures (Excel busy, a model error) are handled in the UI; only real bugs land here.
    if (r && typeof r === "object" && "kind" in r) return;
    const err = r instanceof Error ? r : null;
    void crashes.record("rejection", err?.message ?? String(r), err?.stack).catch(() => {});
  });
}

interface State {
  error: Error | null;
  path: string | null;
}

/** Last-resort error screen: the overlay never goes blank, and the user can reload or hide it. */
export class CrashBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, path: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void overlay.setSize(600, 220);
    void crashes
      .record(
        "render",
        error.message,
        `${error.stack ?? ""}\n\nComponent stack:${info.componentStack ?? ""}`,
      )
      .then((path) => this.setState({ path: path || null }))
      .catch(() => {});
  }

  render() {
    const { error, path } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex h-full w-full p-2">
        <div
          role="alert"
          className="flex flex-1 flex-col gap-2 rounded-panel border border-border bg-surface p-4 shadow-elevated"
        >
          <p className="flex items-center gap-2 text-ui font-medium text-fg">
            <TriangleAlert className="size-4 text-danger" aria-hidden />
            Smart Dock hit a problem and stopped this screen.
          </p>
          <p className="text-xs text-muted">
            Your workbook wasn't changed by this. Reload to carry on; anything already applied can
            still be undone from History.
          </p>
          <p className="truncate font-mono text-xs text-muted" title={error.message}>
            {error.message}
          </p>
          <div className="mt-auto flex gap-2">
            <Button onClick={() => window.location.reload()}>Reload</Button>
            {path && (
              <Button variant="secondary" onClick={() => void shell.reveal(path)}>
                Show crash report
              </Button>
            )}
            <Button variant="ghost" onClick={() => void overlay.hide()}>
              Hide
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
