/**
 * Model settings (§7.5): enabled providers, role routing, fallback chain, tool-calling mode and
 * budget, plus the runtime glue that turns them into a ready-to-call chain of models.
 * Settings are plain JSON (no secrets) so the app can persist them and switch without a restart.
 */
import type { ModeStats, ToolMode } from "./agent";
import { createLlm, type Llm, LlmError, type LlmReply } from "./llm";
import type { Price, SecretFetch } from "./models";
import {
  assertAllowedUrl,
  defaultPrivacy,
  needsRedaction,
  normalisePrivacy,
  type PrivacySettings,
  redactSnapshot,
} from "./privacy";
import type { Snapshot } from "./prompt";
import {
  isLocal,
  type ModelRef,
  type ProviderConfig,
  type ProviderId,
  providerDef,
  refLabel,
  resolveModel,
  sameRef,
} from "./registry";
import { costOf, overBudget, priceFor, type Role, type UsageEntry } from "./usage";

export interface AgentSettings {
  version: 3;
  providers: Partial<Record<ProviderId, ProviderConfig>>;
  roles: Record<Role, ModelRef | null>;
  /** Tried in order after the role's own model on rate limits, outages or a stop by the budget. */
  fallback: ModelRef[];
  toolMode: ToolMode;
  budget: { monthlyUsd: number | null };
  /** USD per 1M tokens by "provider/model": discovered list prices and user overrides. */
  prices: Record<string, Price>;
  /** Learned native tool-calling success per model (auto mode). */
  modeStats: ModeStats;
  /** Local-only, schema-only and private columns (Phase 6). */
  privacy: PrivacySettings;
}

export function defaultSettings(): AgentSettings {
  return {
    version: 3,
    providers: { ollama: { baseUrl: providerDef("ollama").baseUrl, enabled: true } },
    roles: { planner: { provider: "ollama", model: "qwen3:8b" }, composer: null, explainer: null },
    fallback: [],
    toolMode: "auto",
    budget: { monthlyUsd: null },
    prices: {},
    modeStats: {},
    privacy: defaultPrivacy(),
  };
}

/** Phase 1–2 stored one provider: {kind, baseUrl, model}. Carry it over as the planner. */
export function migrateSettings(raw: unknown): AgentSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  if (r.version === 3) {
    const s = raw as AgentSettings;
    return {
      ...base,
      ...s,
      roles: { ...base.roles, ...s.roles },
      budget: { ...base.budget, ...s.budget },
      privacy: normalisePrivacy(s.privacy),
    };
  }
  const legacy: Record<string, ProviderId> = {
    ollama: "ollama",
    lmstudio: "lmstudio",
    openrouter: "openrouter",
    custom: "custom",
  };
  const id = legacy[String(r.kind)];
  if (!id || typeof r.model !== "string") return base;
  const baseUrl = typeof r.baseUrl === "string" ? r.baseUrl : providerDef(id).baseUrl;
  return {
    ...base,
    providers: { ...base.providers, [id]: { baseUrl, enabled: true } },
    roles: { ...base.roles, planner: r.model ? { provider: id, model: r.model } : null },
  };
}

/** The models to try for a role, in order: the role's model (or the planner's), then the chain. */
export function chainRefs(role: Role, s: AgentSettings): ModelRef[] {
  const first = s.roles[role] ?? s.roles.planner;
  const out: ModelRef[] = [];
  for (const ref of [first, ...s.fallback]) {
    if (!ref?.model) continue;
    if (s.providers[ref.provider]?.enabled === false) continue;
    if (s.privacy?.localOnly && !isLocal(ref.provider)) continue;
    if (!out.some((r) => sameRef(r, ref))) out.push(ref);
  }
  return out;
}

/** Known to cost nothing: local servers and models priced at $0 (e.g. OpenRouter ":free"). */
export function knownFree(ref: ModelRef, s: AgentSettings): boolean {
  const p = priceFor(ref, s.prices);
  return isLocal(ref.provider) || (p !== undefined && p.input === 0 && p.output === 0);
}

/** Wrap an Llm so every call lands in the usage ledger with an estimated cost. */
export function metered(
  llm: Llm,
  ref: ModelRef,
  role: Role,
  price: Price | undefined,
  onUsage: (e: UsageEntry) => void,
): Llm {
  const log = <R extends LlmReply>(r: R): R => {
    const input = r.inputTokens ?? 0;
    const output = r.outputTokens ?? 0;
    onUsage({
      at: new Date().toISOString(),
      provider: ref.provider,
      model: ref.model,
      role,
      inputTokens: input,
      outputTokens: output,
      cost: costOf(price, input, output),
    });
    return r;
  };
  const out: Llm = {
    label: llm.label,
    generate: async (req) => log(await llm.generate(req)),
  };
  const gt = llm.generateTools;
  if (gt) out.generateTools = async (req) => log(await gt(req));
  return out;
}

export interface ChainContext {
  makeFetch: SecretFetch;
  ledger: readonly UsageEntry[];
  onUsage?: (e: UsageEntry) => void;
}

/**
 * Ready-to-call models for a role. Once this month's estimated spend reaches the budget cap, only
 * models known to be free stay in the chain; if none are left the call stops with a budget error.
 */
export function buildChain(role: Role, s: AgentSettings, ctx: ChainContext): Llm[] {
  const refs = chainRefs(role, s);
  const capped = overBudget(ctx.ledger, s.budget.monthlyUsd);
  const usable = capped ? refs.filter((r) => knownFree(r, s)) : refs;
  if (!usable.length) {
    if (capped && refs.length)
      throw new LlmError(
        "budget",
        `This month's model budget ($${s.budget.monthlyUsd}) is used up. Add a local or free model to the fallback chain, or raise the cap in Settings.`,
      );
    if (s.privacy?.localOnly)
      throw new LlmError(
        "error",
        "Local-only mode is on and no model on this PC is set up. Pick an Ollama, LM Studio or llama.cpp model in Settings → Models.",
      );
    throw new LlmError("error", "No model is set up. Open Settings → Models to pick one.");
  }
  const privacy = s.privacy ?? defaultPrivacy();
  const makeFetch: SecretFetch = (o) => {
    const f = ctx.makeFetch(o);
    return (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      assertAllowedUrl(privacy, url);
      return f(input, init);
    };
  };
  return usable.map((ref) => {
    const llm = createLlm(resolveModel(ref, s.providers), makeFetch, {
      maxRetries: usable.length > 1 ? 0 : 1,
      effort: role === "composer" ? "low" : undefined,
    });
    return ctx.onUsage ? metered(llm, ref, role, priceFor(ref, s.prices), ctx.onUsage) : llm;
  });
}

export { refLabel };

/**
 * The workbook context the models of a role may see: redacted (schema-only, private columns) when
 * a cloud model is in the role's chain. The composer and built-in tools keep the full snapshot.
 */
export function modelView(snap: Snapshot, role: Role, s: AgentSettings): Snapshot {
  const p = s.privacy ?? defaultPrivacy();
  return needsRedaction(p, chainRefs(role, s)) ? redactSnapshot(snap, p) : snap;
}
