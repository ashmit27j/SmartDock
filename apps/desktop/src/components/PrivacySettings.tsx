/**
 * Settings → Privacy (§5): local-only, schema-only, private columns; and → About: version,
 * updates, crash reports (opt-in).
 */
import {
  type AgentSettings,
  isLocal,
  type PrivacySettings as Privacy,
  parseColumnList,
  SCHEMA_ONLY_ROWS,
} from "@smartdock/agent";
import { Button } from "@smartdock/ui";
import { useEffect, useId, useState } from "react";
import { type CrashStatus, crashes, shell, type UpdateInfo, updates } from "../lib/native";
import type { Prefs } from "../lib/storage";

function Check({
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
    <label className="flex cursor-pointer items-start gap-2.5 rounded-control p-1 hover:bg-surface-2">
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

export function PrivacySettings({
  value,
  onChange,
}: {
  value: AgentSettings;
  onChange: (update: (s: AgentSettings) => AgentSettings) => void;
}) {
  const p = value.privacy;
  const set = (patch: Partial<Privacy>) =>
    onChange((s) => ({ ...s, privacy: { ...s.privacy, ...patch } }));
  const [cols, setCols] = useState(p.privateColumns.join(", "));
  const colsId = useId();
  const cloudInUse = [
    value.roles.planner,
    value.roles.composer,
    value.roles.explainer,
    ...value.fallback,
  ]
    .filter((r) => r !== null)
    .some((r) => !isLocal(r.provider));

  return (
    <div className="space-y-1">
      <Check
        checked={p.localOnly}
        onChange={(v) => set({ localOnly: v })}
        title="Local-only mode"
        body="Only models on this PC are used; requests to any other address are refused before they leave."
      />
      {p.localOnly && cloudInUse && (
        <p className="ml-7 text-xs text-warning">
          Some roles or fallback slots use cloud models; they're skipped while this is on.
        </p>
      )}
      <Check
        checked={p.schemaOnly}
        onChange={(v) => set({ schemaOnly: v })}
        title="Schema-only"
        body={`Models see sheet, table and column names, types and at most ${SCHEMA_ONLY_ROWS} sample rows.`}
      />
      <div className="space-y-1 p-1">
        <label htmlFor={colsId} className="block text-ui text-fg">
          Private columns
        </label>
        <p className="text-xs text-muted">
          Header names or letters, separated by commas. Their values are replaced with ‹private›
          before anything goes to a cloud model; the model can still refer to the column by name.
        </p>
        <input
          id={colsId}
          value={cols}
          onChange={(e) => setCols(e.target.value)}
          onBlur={() => {
            const list = parseColumnList(cols);
            set({ privateColumns: list });
            setCols(list.join(", "));
          }}
          placeholder="Email, Phone, Salary, C"
          spellCheck={false}
          className="h-8 w-full rounded-control border border-border bg-bg px-2 font-mono text-xs text-fg outline-none focus-visible:outline-2 focus-visible:outline-accent"
        />
      </div>
      <Check
        checked={p.applyToLocal}
        onChange={(v) => set({ applyToLocal: v })}
        title="Apply to local models too"
        body="By default schema-only and private columns apply when a cloud model is in use; local models see the usual sample."
      />
    </div>
  );
}

export function AboutSettings({ prefs, onPrefs }: { prefs: Prefs; onPrefs: (p: Prefs) => void }) {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [crash, setCrash] = useState<CrashStatus | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void crashes
      .status()
      .then(setCrash)
      .catch(() => {});
  }, []);

  const check = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const i = await updates.check();
      setInfo(i);
      onPrefs({ ...prefs, lastUpdateCheck: new Date().toISOString() });
      if (i && !i.configured) setMsg("Updates aren't set up in this build.");
      else if (i && !i.available) setMsg(`You have the latest version (${i.current}).`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    setBusy(true);
    setMsg("Downloading the update… Smart Dock restarts when it's installed.");
    try {
      await updates.install();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const sendNow = async () => {
    try {
      const n = await crashes.send();
      setMsg(`Sent ${n} crash report${n === 1 ? "" : "s"}. Thank you.`);
      setCrash(await crashes.status());
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 px-1">
        <span className="text-ui text-fg">Version {info?.current ?? __APP_VERSION__}</span>
        {info?.available ? (
          <Button size="sm" onClick={() => void install()} disabled={busy}>
            Install {info.available}
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => void check()} disabled={busy}>
            {busy ? "Checking…" : "Check for updates"}
          </Button>
        )}
      </div>
      {info?.notes && (
        <p className="whitespace-pre-line px-1 text-xs text-muted">{info.notes.slice(0, 600)}</p>
      )}
      <Check
        checked={prefs.saveHistory}
        onChange={(v) => onPrefs({ ...prefs, saveHistory: v })}
        title="Remember my request history"
        body="Keep the History list on this PC between sessions. Turning it off deletes what's saved. Nothing is ever sent anywhere."
      />
      <Check
        checked={prefs.updateCheck}
        onChange={(v) => onPrefs({ ...prefs, updateCheck: v })}
        title="Check for updates automatically"
        body="Once a day. Asks GitHub Releases for the latest version; no personal data is sent."
      />
      <Check
        checked={prefs.crashReports}
        onChange={(v) => onPrefs({ ...prefs, crashReports: v })}
        title="Send crash reports"
        body={
          crash && !crash.canSend
            ? "This build keeps crash reports on this PC only."
            : "Error message, stack and app/Windows version. Never workbook data, prompts or keys."
        }
      />
      {crash && crash.pending.length > 0 && (
        <div className="space-y-1 px-1 text-xs text-muted">
          <p>
            {crash.pending.length} saved crash report{crash.pending.length === 1 ? "" : "s"} on this
            PC.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void shell.reveal(crash.pending.at(-1)?.path ?? crash.dir)}
            >
              Show
            </Button>
            {crash.canSend && prefs.crashReports && (
              <Button size="sm" variant="secondary" onClick={() => void sendNow()}>
                Send now
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void crashes
                  .clear()
                  .then(crashes.status)
                  .then(setCrash)
                  .catch(() => {})
              }
            >
              Delete
            </Button>
          </div>
        </div>
      )}
      {msg && (
        <p role="status" className="px-1 text-xs text-muted">
          {msg}
        </p>
      )}
    </div>
  );
}
