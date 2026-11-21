import { listModels, PROVIDERS, type ProviderKind, type ProviderSettings } from "@autoexcel/agent";
import { Button, cn } from "@autoexcel/ui";
import { Check, KeyRound, LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { secretFetch, secrets } from "../lib/native";

const field =
  "h-8 w-full rounded-control border border-border bg-surface-2 px-2 text-ui text-fg outline-none focus:border-accent";

export function SettingsView({
  value,
  onChange,
}: {
  value: ProviderSettings;
  onChange: (s: ProviderSettings) => void;
}) {
  const ids = { kind: useId(), url: useId(), model: useId(), key: useId(), list: useId() };
  const meta = PROVIDERS[value.kind];
  const secretName = meta.secretName;
  const [models, setModels] = useState<string[]>([]);
  const [test, setTest] = useState<{ state: "idle" | "busy" | "ok" | "fail"; message?: string }>({
    state: "idle",
  });
  const [hasKey, setHasKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");

  useEffect(() => {
    setTest({ state: "idle" });
    setModels([]);
    if (secretName) secrets.has(secretName).then(setHasKey, () => setHasKey(false));
    else setHasKey(false);
  }, [secretName]);

  const pickKind = (kind: ProviderKind) => {
    const d = PROVIDERS[kind];
    onChange({ kind, baseUrl: d.baseUrl, model: d.model, secretName: d.secretName });
  };

  const testConnection = async () => {
    setTest({ state: "busy" });
    try {
      const found = await listModels({ ...value, secretName }, secretFetch);
      setModels(found);
      const hasModel = !value.model || found.includes(value.model);
      setTest(
        hasModel
          ? { state: "ok", message: `Connected — ${found.length} model(s) available.` }
          : {
              state: "fail",
              message: `Connected, but "${value.model}" isn't installed.${value.kind === "ollama" ? ` Run: ollama pull ${value.model}` : ""}`,
            },
      );
    } catch (e) {
      setTest({ state: "fail", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const saveKey = async () => {
    if (!secretName || !keyDraft.trim()) return;
    await secrets.set(secretName, keyDraft);
    setKeyDraft("");
    setHasKey(true);
  };

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={ids.kind} className="mb-1 block text-xs text-muted">
          Model provider
        </label>
        <select
          id={ids.kind}
          className={field}
          value={value.kind}
          onChange={(e) => pickKind(e.target.value as ProviderKind)}
        >
          {(Object.keys(PROVIDERS) as ProviderKind[]).map((k) => (
            <option key={k} value={k}>
              {PROVIDERS[k].name}
            </option>
          ))}
        </select>
        {!meta.local && (
          <p className="mt-1 text-[11px] text-muted">
            Your workbook context (headers + a few sample rows) is sent to this service. Free tiers
            may use prompts for training.
          </p>
        )}
      </div>

      <div>
        <label htmlFor={ids.url} className="mb-1 block text-xs text-muted">
          Server URL
        </label>
        <input
          id={ids.url}
          className={cn(field, "font-mono text-xs")}
          value={value.baseUrl}
          spellCheck={false}
          onChange={(e) => onChange({ ...value, baseUrl: e.target.value })}
        />
      </div>

      <div>
        <label htmlFor={ids.model} className="mb-1 block text-xs text-muted">
          Model
        </label>
        <input
          id={ids.model}
          list={ids.list}
          className={cn(field, "font-mono text-xs")}
          value={value.model}
          spellCheck={false}
          placeholder={
            value.kind === "openrouter" ? "e.g. a model id from Test connection" : "model name"
          }
          onChange={(e) => onChange({ ...value, model: e.target.value })}
        />
        <datalist id={ids.list}>
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </div>

      {secretName && (
        <div>
          <label htmlFor={ids.key} className="mb-1 flex items-center gap-1 text-xs text-muted">
            <KeyRound className="size-3" aria-hidden /> API key{" "}
            {hasKey && <span className="text-accent">· saved in Windows Credential Manager</span>}
          </label>
          <div className="flex gap-2">
            <input
              id={ids.key}
              type="password"
              autoComplete="off"
              className={field}
              value={keyDraft}
              placeholder={hasKey ? "•••••••• (enter a new key to replace)" : "Paste your key"}
              onChange={(e) => setKeyDraft(e.target.value)}
            />
            <Button size="md" variant="secondary" onClick={saveKey} disabled={!keyDraft.trim()}>
              Save
            </Button>
            {hasKey && (
              <Button
                size="md"
                variant="ghost"
                onClick={() => secrets.remove(secretName).then(() => setHasKey(false))}
              >
                Remove
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <Button variant="secondary" onClick={testConnection} disabled={test.state === "busy"}>
          {test.state === "busy" ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="size-4" aria-hidden />
          )}
          Test connection
        </Button>
        {test.message && (
          <p
            role="status"
            className={cn(
              "flex items-center gap-1 text-xs",
              test.state === "ok" ? "text-accent" : "text-warning",
            )}
          >
            {test.state === "ok" && <Check className="size-3.5" aria-hidden />}
            {test.message}
          </p>
        )}
      </div>
    </div>
  );
}
