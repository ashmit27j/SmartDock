import {
  type AgentSettings,
  formatCost,
  isLocal,
  listModels,
  type ModelInfo,
  type ModelRef,
  PROVIDER_DEFS,
  type Price,
  type ProviderDef,
  type ProviderId,
  type ProviderSection,
  priceFor,
  probeLocal,
  providerDef,
  type Role,
  refLabel,
  resolveModel,
  SECTION_LABEL,
  sameRef,
  summarize,
  type ToolMode,
  type UsageEntry,
} from "@smartdock/agent";
import { Button, cn } from "@smartdock/ui";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Eye,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  Wrench,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { secretFetch, secrets } from "../lib/native";

// No class merging in cn(): width lives outside the base so callers can set their own.
const fieldBase =
  "h-8 rounded-control border border-border bg-surface-2 px-2 text-ui text-fg outline-none focus:border-accent";
const field = `${fieldBase} w-full`;
const small = "text-[11px] text-muted";

type Update = (fn: (s: AgentSettings) => AgentSettings) => void;
type Lists = Partial<Record<ProviderId, ModelInfo[]>>;

const ROLE_INFO: Record<Role, { name: string; help: string }> = {
  planner: { name: "Planner", help: "Turns your request into steps. Use your strongest model." },
  composer: {
    name: "Fast model",
    help: "Optional. Quickly picks the tool group when keywords don't. Small and cheap is fine.",
  },
  explainer: { name: "Explainer", help: "Optional. Explains formulas (coming in Phase 5)." },
};

export function SettingsView({
  value,
  onChange,
  ledger,
}: {
  value: AgentSettings;
  onChange: Update;
  ledger: readonly UsageEntry[];
}) {
  const [lists, setLists] = useState<Lists>({});
  const [running, setRunning] = useState<Partial<Record<ProviderId, boolean>>>({});

  // Auto-detect local servers on their default ports (§7.5 "On this PC").
  useEffect(() => {
    let live = true;
    for (const def of PROVIDER_DEFS.filter((p) => p.probe)) {
      void probeLocal(
        resolveModel({ provider: def.id, model: "" }, value.providers),
        secretFetch,
      ).then((models) => {
        if (!live) return;
        setRunning((r) => ({ ...r, [def.id]: models !== null }));
        if (models) setLists((l) => ({ ...l, [def.id]: l[def.id] ?? models }));
      });
    }
    return () => {
      live = false;
    };
    // Probe once per opening of Settings; URL edits re-probe through Test connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gotList = useCallback(
    (id: ProviderId, models: ModelInfo[]) => {
      setLists((l) => ({ ...l, [id]: models }));
      // Remember list prices for the usage meter (user overrides win; see priceFor).
      const found: Record<string, Price> = {};
      for (const m of models) if (m.price) found[refLabel({ provider: id, model: m.id })] = m.price;
      if (Object.keys(found).length) onChange((s) => ({ ...s, prices: { ...found, ...s.prices } }));
    },
    [onChange],
  );

  return (
    <div className="space-y-5">
      <RolesSection value={value} onChange={onChange} lists={lists} />
      <FallbackSection value={value} onChange={onChange} lists={lists} />
      {(["local", "free", "byok"] as ProviderSection[]).map((section) => (
        <section key={section} aria-label={SECTION_LABEL[section]}>
          <h4 className="mb-1.5 text-xs font-medium text-fg">{SECTION_LABEL[section]}</h4>
          {section === "free" && (
            <p className={cn(small, "mb-1.5")}>
              Free tiers may use your prompts (workbook headers and a few sample rows) for training.
              Check each service's terms.
            </p>
          )}
          <ul className="divide-y divide-border rounded-control border border-border">
            {PROVIDER_DEFS.filter((p) => p.section === section).map((def) => (
              <ProviderRow
                key={def.id}
                def={def}
                value={value}
                onChange={onChange}
                running={running[def.id]}
                models={lists[def.id]}
                onModels={(m) => gotList(def.id, m)}
              />
            ))}
          </ul>
        </section>
      ))}
      <ToolModeSection value={value} onChange={onChange} />
      <UsageSection value={value} onChange={onChange} ledger={ledger} />
    </div>
  );
}

// ---------- roles ----------

function RefPicker({
  value,
  onPick,
  lists,
  settings,
  allowNone,
  label,
}: {
  value: ModelRef | null;
  onPick: (r: ModelRef | null) => void;
  lists: Lists;
  settings: AgentSettings;
  allowNone?: boolean;
  label: string;
}) {
  const ids = { provider: useId(), model: useId(), list: useId() };
  const provider = value?.provider ?? "";
  const options = provider ? (lists[provider] ?? []) : [];
  const enabled = PROVIDER_DEFS.filter(
    (p) => settings.providers[p.id]?.enabled !== false || p.id === provider,
  );
  return (
    <div className="flex gap-2">
      <select
        id={ids.provider}
        aria-label={`${label} provider`}
        className={cn(fieldBase, "w-40 shrink-0")}
        value={provider}
        onChange={(e) => {
          const id = e.target.value as ProviderId | "";
          if (!id) return onPick(null);
          const def = providerDef(id);
          onPick({ provider: id, model: def.defaults.planner ?? "" });
        }}
      >
        {allowNone && <option value="">Same as planner</option>}
        {!allowNone && !provider && <option value="">Choose…</option>}
        {enabled.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <input
        id={ids.model}
        aria-label={`${label}: model id`}
        list={ids.list}
        disabled={!value}
        className={cn(fieldBase, "min-w-0 flex-1 font-mono text-xs")}
        value={value?.model ?? ""}
        spellCheck={false}
        placeholder={value ? "model id (Test connection lists them)" : ""}
        onChange={(e) => value && onPick({ ...value, model: e.target.value })}
      />
      <datalist id={ids.list}>
        {options.map((m) => (
          <option key={m.id} value={m.id} />
        ))}
      </datalist>
    </div>
  );
}

function RolesSection({
  value,
  onChange,
  lists,
}: {
  value: AgentSettings;
  onChange: Update;
  lists: Lists;
}) {
  return (
    <section aria-labelledby="roles-h" className="space-y-2">
      <h4 id="roles-h" className="text-xs font-medium text-fg">
        Which model does what
      </h4>
      {(["planner", "composer", "explainer"] as Role[]).map((role) => (
        <div key={role}>
          <p className="mb-1 text-xs text-fg">
            {ROLE_INFO[role].name} <span className={small}>— {ROLE_INFO[role].help}</span>
          </p>
          <RefPicker
            label={ROLE_INFO[role].name}
            value={value.roles[role]}
            allowNone={role !== "planner"}
            lists={lists}
            settings={value}
            onPick={(r) => onChange((s) => ({ ...s, roles: { ...s.roles, [role]: r } }))}
          />
        </div>
      ))}
    </section>
  );
}

// ---------- fallback chain ----------

function FallbackSection({
  value,
  onChange,
  lists,
}: {
  value: AgentSettings;
  onChange: Update;
  lists: Lists;
}) {
  const [draft, setDraft] = useState<ModelRef | null>(null);
  const move = (i: number, d: -1 | 1) =>
    onChange((s) => {
      const f = [...s.fallback];
      const j = i + d;
      if (j < 0 || j >= f.length) return s;
      [f[i], f[j]] = [f[j] as ModelRef, f[i] as ModelRef];
      return { ...s, fallback: f };
    });
  return (
    <section aria-labelledby="fallback-h" className="space-y-1.5">
      <h4 id="fallback-h" className="text-xs font-medium text-fg">
        Fallback chain
      </h4>
      <p className={small}>
        If the planner is rate-limited (HTTP 429), offline or its key fails, these are tried in
        order. Example: Ollama → Gemini free → OpenRouter free.
      </p>
      {value.fallback.length > 0 && (
        <ol className="space-y-1">
          {value.fallback.map((r, i) => (
            <li
              key={refLabel(r)}
              className="flex items-center gap-1 rounded-control border border-border bg-surface-2 px-2 py-1"
            >
              <span className="w-4 text-xs text-muted">{i + 1}.</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{refLabel(r)}</span>
              <IconBtn label="Move up" onClick={() => move(i, -1)} disabled={i === 0}>
                <ArrowUp className="size-3.5" aria-hidden />
              </IconBtn>
              <IconBtn
                label="Move down"
                onClick={() => move(i, 1)}
                disabled={i === value.fallback.length - 1}
              >
                <ArrowDown className="size-3.5" aria-hidden />
              </IconBtn>
              <IconBtn
                label={`Remove ${refLabel(r)}`}
                onClick={() =>
                  onChange((s) => ({ ...s, fallback: s.fallback.filter((x) => !sameRef(x, r)) }))
                }
              >
                <X className="size-3.5" aria-hidden />
              </IconBtn>
            </li>
          ))}
        </ol>
      )}
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <RefPicker
            label="Fallback"
            value={draft}
            onPick={setDraft}
            lists={lists}
            settings={value}
          />
        </div>
        <Button
          variant="secondary"
          disabled={!draft?.model}
          onClick={() => {
            if (!draft?.model) return;
            onChange((s) =>
              s.fallback.some((x) => sameRef(x, draft))
                ? s
                : { ...s, fallback: [...s.fallback, draft] },
            );
            setDraft(null);
          }}
        >
          <Plus className="size-4" aria-hidden /> Add
        </Button>
      </div>
    </section>
  );
}

function IconBtn({
  label,
  children,
  ...props
}: { label: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="grid size-6 place-items-center rounded text-muted hover:bg-surface hover:text-fg disabled:opacity-30"
      {...props}
    >
      {children}
    </button>
  );
}

// ---------- providers ----------

function ProviderRow({
  def,
  value,
  onChange,
  running,
  models,
  onModels,
}: {
  def: ProviderDef;
  value: AgentSettings;
  onChange: Update;
  running?: boolean;
  models?: ModelInfo[];
  onModels: (m: ModelInfo[]) => void;
}) {
  const ids = { url: useId(), key: useId() };
  const [open, setOpen] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [test, setTest] = useState<{ state: "idle" | "busy" | "ok" | "fail"; message?: string }>({
    state: "idle",
  });
  const cfg = value.providers[def.id];
  const baseUrl = cfg?.baseUrl || def.baseUrl;
  const enabled = cfg?.enabled !== false;
  const used = [value.roles.planner, value.roles.composer, value.roles.explainer, ...value.fallback]
    .filter((r): r is ModelRef => !!r)
    .some((r) => r.provider === def.id);

  useEffect(() => {
    if (def.secretName) secrets.has(def.secretName).then(setHasKey, () => setHasKey(false));
  }, [def.secretName]);

  const setCfg = (patch: Partial<{ baseUrl: string; enabled: boolean }>) =>
    onChange((s) => ({
      ...s,
      providers: {
        ...s.providers,
        [def.id]: { baseUrl, enabled, ...s.providers[def.id], ...patch },
      },
    }));

  const testConnection = async () => {
    setTest({ state: "busy" });
    try {
      const found = await listModels(
        resolveModel({ provider: def.id, model: "" }, value.providers),
        secretFetch,
      );
      onModels(found);
      setTest({ state: "ok", message: `Connected — ${found.length} model(s).` });
    } catch (e) {
      setTest({ state: "fail", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const saveKey = async () => {
    if (!def.secretName || !keyDraft.trim()) return;
    try {
      await secrets.set(def.secretName, keyDraft);
      setKeyDraft("");
      setHasKey(true);
    } catch (e) {
      setTest({ state: "fail", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const status = running
    ? "Running"
    : hasKey
      ? "Key saved"
      : def.section === "local"
        ? def.probe
          ? "Not detected"
          : ""
        : "No key";

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-surface"
      >
        <ChevronRight
          className={cn("size-3.5 text-muted transition-transform", open && "rotate-90")}
          aria-hidden
        />
        <span className={cn("flex-1 text-ui", !enabled && "text-muted line-through")}>
          {def.name}
        </span>
        {used && <span className="text-[11px] text-accent">in use</span>}
        {status && (
          <span className={cn("text-[11px]", running || hasKey ? "text-accent" : "text-muted")}>
            {status}
          </span>
        )}
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-3 pt-1">
          {def.hint && <p className={small}>{def.hint}</p>}
          {def.keyUrl && (
            <p className={small}>
              Get a free key: <span className="select-all font-mono text-fg">{def.keyUrl}</span>
            </p>
          )}
          <div>
            <label htmlFor={ids.url} className="mb-1 block text-xs text-muted">
              Server URL
            </label>
            <input
              id={ids.url}
              className={cn(field, "font-mono text-xs")}
              value={baseUrl}
              spellCheck={false}
              onChange={(e) => setCfg({ baseUrl: e.target.value })}
            />
          </div>
          {def.secretName && (
            <div>
              <label htmlFor={ids.key} className="mb-1 flex items-center gap-1 text-xs text-muted">
                <KeyRound className="size-3" aria-hidden /> API key
                {hasKey && (
                  <span className="text-accent">· saved in Windows Credential Manager</span>
                )}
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
                <Button variant="secondary" onClick={saveKey} disabled={!keyDraft.trim()}>
                  Save
                </Button>
                {hasKey && def.secretName && (
                  <Button
                    variant="ghost"
                    onClick={() =>
                      def.secretName && secrets.remove(def.secretName).then(() => setHasKey(false))
                    }
                  >
                    Remove
                  </Button>
                )}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={testConnection} disabled={test.state === "busy"}>
              {test.state === "busy" ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="size-4" aria-hidden />
              )}
              Test connection
            </Button>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setCfg({ enabled: e.target.checked })}
              />
              Use this provider
            </label>
            {test.message && (
              <p
                role="status"
                className={cn(
                  "flex w-full items-center gap-1 text-xs",
                  test.state === "ok" ? "text-accent" : "text-warning",
                )}
              >
                {test.state === "ok" && <Check className="size-3.5" aria-hidden />}
                {test.message}
              </p>
            )}
          </div>
          {models && models.length > 0 && (
            <ModelList
              provider={def.id}
              models={models}
              settings={value}
              onUse={(ref, as) =>
                onChange((s) =>
                  as === "fallback"
                    ? s.fallback.some((x) => sameRef(x, ref))
                      ? s
                      : { ...s, fallback: [...s.fallback, ref] }
                    : { ...s, roles: { ...s.roles, [as]: ref } },
                )
              }
            />
          )}
        </div>
      )}
    </li>
  );
}

function ModelList({
  provider,
  models,
  settings,
  onUse,
}: {
  provider: ProviderId;
  models: ModelInfo[];
  settings: AgentSettings;
  onUse: (ref: ModelRef, as: Role | "fallback") => void;
}) {
  const [filter, setFilter] = useState("");
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (f ? models.filter((m) => m.id.toLowerCase().includes(f)) : models).slice(0, 60);
  }, [models, filter]);
  return (
    <div className="space-y-1">
      {models.length > 8 && (
        <input
          aria-label="Filter models"
          className={cn(field, "h-7 text-xs")}
          placeholder={`Filter ${models.length} models (try ":free")`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <ul className="max-h-48 space-y-0.5 overflow-y-auto">
        {shown.map((m) => {
          const ref = { provider, model: m.id };
          const isPlanner = settings.roles.planner && sameRef(settings.roles.planner, ref);
          return (
            <li
              key={m.id}
              className="flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-surface"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={m.id}>
                {m.id}
              </span>
              <Badges m={m} />
              {isPlanner ? (
                <span className="text-[11px] text-accent">planner</span>
              ) : (
                <button
                  type="button"
                  className="text-[11px] text-accent hover:underline"
                  onClick={() => onUse(ref, "planner")}
                >
                  Use
                </button>
              )}
              <button
                type="button"
                className="text-[11px] text-muted hover:text-fg hover:underline"
                onClick={() => onUse(ref, "fallback")}
                title="Add to the fallback chain"
              >
                +chain
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Badges({ m }: { m: ModelInfo }) {
  const ctx = m.contextLength
    ? m.contextLength >= 1_000_000
      ? `${Math.round(m.contextLength / 1_000_000)}M`
      : `${Math.round(m.contextLength / 1000)}K`
    : null;
  return (
    <span className="flex shrink-0 items-center gap-1 text-[10px] text-muted">
      {m.tools === true && (
        <span title="Supports tool calling" className="flex items-center text-accent">
          <Wrench className="size-3" aria-hidden />
          <span className="sr-only">tools</span>
        </span>
      )}
      {m.tools === false && (
        <span title="No native tool calling (JSON mode is used)">no tools</span>
      )}
      {m.vision && (
        <span title="Accepts images" className="flex items-center">
          <Eye className="size-3" aria-hidden />
          <span className="sr-only">vision</span>
        </span>
      )}
      {ctx && <span title="Context window">{ctx}</span>}
      {m.price && (
        <span title="USD per million input / output tokens">
          {m.price.input === 0 && m.price.output === 0
            ? "free"
            : `$${trim(m.price.input)}/$${trim(m.price.output)}`}
        </span>
      )}
    </span>
  );
}

const trim = (n: number) => (n >= 1 ? n.toFixed(2) : n.toPrecision(2)).replace(/\.?0+$/, "");

// ---------- tool calling ----------

function ToolModeSection({ value, onChange }: { value: AgentSettings; onChange: Update }) {
  const id = useId();
  const learned = Object.entries(value.modeStats).filter(([, s]) => s.fail >= 2 && s.ok === 0);
  return (
    <section aria-labelledby={`${id}-h`} className="space-y-1">
      <h4 id={`${id}-h`} className="text-xs font-medium text-fg">
        Tool calling
      </h4>
      <select
        aria-label="Tool calling mode"
        className={field}
        value={value.toolMode}
        onChange={(e) => onChange((s) => ({ ...s, toolMode: e.target.value as ToolMode }))}
      >
        <option value="auto">Automatic (native, switch to JSON for models that fail)</option>
        <option value="tools">Always native function calling</option>
        <option value="json">Always JSON in the prompt (often better for small models)</option>
      </select>
      {learned.length > 0 && (
        <p className={small}>
          Using JSON for: {learned.map(([l]) => l).join(", ")}.{" "}
          <button
            type="button"
            className="text-accent hover:underline"
            onClick={() => onChange((s) => ({ ...s, modeStats: {} }))}
          >
            Reset
          </button>
        </p>
      )}
    </section>
  );
}

// ---------- usage ----------

function UsageSection({
  value,
  onChange,
  ledger,
}: {
  value: AgentSettings;
  onChange: Update;
  ledger: readonly UsageEntry[];
}) {
  const ids = { budget: useId(), pin: useId(), pout: useId() };
  const { today, month } = summarize(ledger);
  const planner = value.roles.planner;
  const plannerPrice = planner ? priceFor(planner, value.prices) : undefined;
  const fmtTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));
  const row = (name: string, t: typeof today) => (
    <tr>
      <th scope="row" className="py-0.5 pr-3 text-left font-normal text-muted">
        {name}
      </th>
      <td className="pr-3">{t.calls} calls</td>
      <td className="pr-3">
        {fmtTok(t.inputTokens)} in · {fmtTok(t.outputTokens)} out
      </td>
      <td>
        {formatCost(t.cost)}
        {t.unpriced > 0 && <span className="text-muted"> + {t.unpriced} unpriced</span>}
      </td>
    </tr>
  );
  const setPrice = (k: "input" | "output", v: string) => {
    if (!planner) return;
    const n = Number(v);
    onChange((s) => {
      const label = refLabel(planner);
      const cur = s.prices[label] ?? { input: 0, output: 0 };
      return {
        ...s,
        prices: { ...s.prices, [label]: { ...cur, [k]: Number.isFinite(n) ? n : 0 } },
      };
    });
  };
  return (
    <section aria-labelledby="usage-h" className="space-y-2">
      <h4 id="usage-h" className="text-xs font-medium text-fg">
        Usage (estimated)
      </h4>
      <table className="text-xs">
        <tbody>
          {row("Today", today)}
          {row("This month", month)}
        </tbody>
      </table>
      <div className="flex items-center gap-2">
        <label htmlFor={ids.budget} className="text-xs text-muted">
          Monthly budget for paid models (USD)
        </label>
        <input
          id={ids.budget}
          type="number"
          min={0}
          step={1}
          className={cn(fieldBase, "w-24")}
          placeholder="no cap"
          value={value.budget.monthlyUsd ?? ""}
          onChange={(e) =>
            onChange((s) => ({
              ...s,
              budget: {
                monthlyUsd: e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
              },
            }))
          }
        />
      </div>
      <p className={small}>
        At the cap, only local and free models in the chain are used. Costs are estimates from list
        prices; check your provider's billing page for the real figure.
      </p>
      {planner && !isLocal(planner.provider) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>
            Price for <span className="font-mono">{refLabel(planner)}</span> ($ per 1M tokens):
          </span>
          <label htmlFor={ids.pin}>in</label>
          <input
            id={ids.pin}
            type="number"
            min={0}
            step="0.01"
            className={cn(fieldBase, "w-20")}
            placeholder="?"
            value={plannerPrice?.input ?? ""}
            onChange={(e) => setPrice("input", e.target.value)}
          />
          <label htmlFor={ids.pout}>out</label>
          <input
            id={ids.pout}
            type="number"
            min={0}
            step="0.01"
            className={cn(fieldBase, "w-20")}
            placeholder="?"
            value={plannerPrice?.output ?? ""}
            onChange={(e) => setPrice("output", e.target.value)}
          />
        </div>
      )}
    </section>
  );
}
