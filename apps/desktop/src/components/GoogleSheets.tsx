/**
 * Settings → Google Sheets (beta). Connect a Google account (browser sign-in, token kept in
 * Windows Credential Manager by Rust), paste a spreadsheet link, and Smart Dock works on that sheet
 * instead of Excel until you switch back. Nothing about the sheet is stored.
 */
import { createSheetsBridge, spreadsheetIdFrom } from "@smartdock/agent";
import { Button } from "@smartdock/ui";
import { useEffect, useId, useState } from "react";
import {
  currentSheetsTarget,
  type GoogleStatus,
  google,
  onTargetChange,
  setSheetsTarget,
  sheetsHttp,
} from "../lib/native";

export function GoogleSheets() {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [link, setLink] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const id = useId();

  useEffect(() => {
    void google
      .status()
      .then(setStatus)
      .catch(() => setStatus({ configured: false, connected: false }));
    const t = currentSheetsTarget();
    if (t) setOpen(t.spreadsheetId);
    return onTargetChange((x) => setOpen(x?.spreadsheetId ?? null));
  }, []);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await f();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const openSheet = () =>
    run(async () => {
      const sid = spreadsheetIdFrom(link);
      if (!sid)
        throw new Error("Paste the link of a Google Sheet (docs.google.com/spreadsheets/d/…).");
      const b = createSheetsBridge(sheetsHttp, sid);
      const s = await b.call<{ workbook: string }>("bridge.status");
      setSheetsTarget(b);
      setLink("");
      setMsg(`Working on “${s.workbook}”. Requests and tools now change this Google Sheet.`);
    });

  if (!status) return null;
  if (!status.configured)
    return (
      <p className="px-1 text-xs text-muted">
        Google Sheets isn't set up in this build. Official releases include it; for your own build,
        see docs/google-sheets.md.
      </p>
    );

  return (
    <div className="space-y-2 px-1">
      {!status.connected ? (
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            disabled={busy}
            onClick={() => void run(async () => setStatus(await google.connect()))}
          >
            {busy ? "Waiting for Google…" : "Connect Google account"}
          </Button>
          <span className="text-[11px] text-muted">
            Opens Google in your browser. Only Sheets access is requested.
          </span>
        </div>
      ) : (
        <>
          {open ? (
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-ui text-fg">
                Working on a Google Sheet
              </span>
              <Button size="sm" variant="secondary" onClick={() => setSheetsTarget(null)}>
                Back to Excel
              </Button>
            </div>
          ) : (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void openSheet();
              }}
            >
              <label htmlFor={id} className="sr-only">
                Google Sheet link
              </label>
              <input
                id={id}
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="Paste a Google Sheet link"
                spellCheck={false}
                className="h-8 min-w-0 flex-1 select-text rounded-control border border-border bg-surface-2 px-2 text-ui text-fg outline-none placeholder:text-muted focus-visible:border-accent"
              />
              <Button size="sm" type="submit" disabled={busy || !link.trim()}>
                Open
              </Button>
            </form>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setSheetsTarget(null);
                setStatus(await google.disconnect());
              })
            }
            className="text-xs text-muted underline-offset-2 hover:text-fg hover:underline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Disconnect Google account
          </button>
        </>
      )}
      <p className="text-[11px] text-muted">
        Beta: writing, formatting, cleaning, sorting, colour-coding and unpivot work in Sheets;
        pivots, charts, tables and macros are Excel-only for now. Undo works for this session;
        Google's version history covers the rest.
      </p>
      {msg && <p className="text-xs text-muted">{msg}</p>}
    </div>
  );
}
