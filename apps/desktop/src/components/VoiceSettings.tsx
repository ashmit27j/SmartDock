import { Button, cn } from "@smartdock/ui";
import { Download, LoaderCircle, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { type DownloadProgress, type VoiceStatus, voice } from "../lib/native";
import { saveMicDevice } from "../lib/storage";

const field =
  "h-8 w-full rounded-control border border-border bg-surface-2 px-2 text-ui text-fg outline-none focus:border-accent";

const mb = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

const ENGINE: Record<VoiceStatus["engine"], string> = {
  none: "",
  loading: "Loading into memory…",
  ready: "Ready",
  error: "Couldn't load — try deleting and downloading again",
};

/** Settings → Voice (§7.5): speech model download, microphone, push-to-talk key. */
export function VoiceSettings({
  status,
  download,
  onChanged,
}: {
  status: VoiceStatus | null;
  download: DownloadProgress | null;
  onChanged: () => void;
}) {
  const micId = useId();
  const [error, setError] = useState<string | null>(null);

  if (!status)
    return (
      <p className="text-xs text-muted">Voice input is available in the Smart Dock desktop app.</p>
    );

  const busy = !!status.downloading || (!!download && download.stage !== "error");

  const run = async (f: () => Promise<void>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      onChanged();
    }
  };

  return (
    <div className="space-y-3">
      {status.models.map((m) => {
        const active = download?.model === m.id && download.stage !== "error" ? download : null;
        const pct = active ? Math.floor((active.received * 100) / Math.max(1, active.total)) : 0;
        return (
          <div key={m.id} className="rounded-card border border-border bg-surface-2 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-ui font-medium text-fg">{m.name}</p>
                <p className="mt-0.5 text-xs text-muted">{m.description}</p>
                <p className="mt-0.5 font-mono text-[11px] text-muted">
                  {mb(m.sizeBytes)} · {m.license} · runs on this PC, nothing leaves it
                </p>
              </div>
              {m.installed ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => run(() => voice.deleteModel(m.id))}
                >
                  <Trash2 className="size-3.5" aria-hidden /> Delete
                </Button>
              ) : active ? (
                <Button size="sm" variant="ghost" onClick={() => void voice.cancelDownload()}>
                  Cancel
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => run(() => voice.download(m.id))}
                >
                  <Download className="size-3.5" aria-hidden /> Download
                </Button>
              )}
            </div>
            {active && (
              <div className="mt-2">
                <div
                  role="progressbar"
                  aria-label={`Downloading ${m.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  className="h-1.5 overflow-hidden rounded-full bg-surface"
                >
                  <div
                    className="h-full rounded-full bg-accent transition-[width]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="mt-1 font-mono text-[11px] text-muted">
                  {active.stage === "verifying"
                    ? "Checking the download…"
                    : `${mb(active.received)} of ${mb(active.total)} · ${pct}%`}
                </p>
              </div>
            )}
            {m.installed && m.id === status.activeModel && ENGINE[status.engine] && (
              <p
                className={cn(
                  "mt-2 flex items-center gap-1 text-xs",
                  status.engine === "error" ? "text-warning" : "text-muted",
                )}
              >
                {status.engine === "loading" && (
                  <LoaderCircle className="size-3 animate-spin" aria-hidden />
                )}
                {ENGINE[status.engine]}
              </p>
            )}
          </div>
        );
      })}
      {(error || download?.stage === "error") && (
        <p role="alert" className="text-xs text-warning">
          {error ?? download?.error}
        </p>
      )}

      <div>
        <label htmlFor={micId} className="mb-1 block text-xs text-muted">
          Microphone
        </label>
        <select
          id={micId}
          className={field}
          value={status.device ?? ""}
          onChange={(e) => {
            const id = e.target.value || null;
            saveMicDevice(id);
            void run(() => voice.setDevice(id));
          }}
        >
          <option value="">System default</option>
          {status.devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {d.isDefault ? " (default)" : ""}
            </option>
          ))}
        </select>
      </div>

      <p className="text-xs text-muted">
        Hold{" "}
        <kbd className="rounded border border-border px-1 font-mono text-[11px]">
          {status.hotkey}
        </kbd>{" "}
        anywhere and speak, then let go. Or hold the mic button; a quick tap starts recording and a
        second tap stops it. The mic is never left listening in the background.
      </p>
    </div>
  );
}
