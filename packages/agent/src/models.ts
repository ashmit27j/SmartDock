/**
 * Live model lists and capability badges (§7.5: tools ✓, vision ✓, context size).
 * Each service reports a different subset; anything not reported stays `undefined` ("unknown")
 * rather than guessed. The planner learns tool support at runtime anyway (see planner.ts).
 */
import type { ResolvedModel } from "./registry";

/** A fetch executed outside the webview; the Rust side adds the key named by `secretName`. */
export type SecretFetch = (opts: {
  secretName?: string;
  authHeader?: string;
  timeoutMs?: number;
}) => typeof fetch;

export interface Price {
  /** USD per million input tokens. */
  input: number;
  /** USD per million output tokens. */
  output: number;
}

export interface ModelInfo {
  id: string;
  contextLength?: number;
  tools?: boolean;
  vision?: boolean;
  price?: Price;
}

/** Anthropic first-party list prices (USD / 1M tokens, prompts ≤ 100K for Haiku 5.5), 2026-11. */
export const KNOWN_PRICES: Record<string, Price> = {
  "claude-fable-5-2": { input: 8, output: 40 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-haiku-4-5": { input: 1, output: 5 },
};

export const fetchFor = (m: ResolvedModel, makeFetch: SecretFetch, timeoutMs?: number) =>
  makeFetch({ secretName: m.secretName, authHeader: m.authHeader, timeoutMs });

async function getJson(f: typeof fetch, url: string, init?: RequestInit): Promise<unknown> {
  const res = await f(url, { method: "GET", ...init });
  if (res.status === 401 || res.status === 403)
    throw new Error(`The service rejected the API key (HTTP ${res.status}). Check the key.`);
  if (!res.ok) throw new Error(`Model list failed (HTTP ${res.status}).`);
  return res.json();
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;

/** Parse one entry of an OpenAI-style /models list, reading the extras some services add. */
export function parseModelEntry(raw: Record<string, unknown>): ModelInfo {
  const id = String(raw.id ?? "");
  const info: ModelInfo = { id };
  // OpenRouter: context_length, supported_parameters, architecture.input_modalities, pricing.
  // Groq: context_window. Mistral: max_context_length + capabilities{function_calling, vision}.
  info.contextLength =
    num(raw.context_length) ?? num(raw.context_window) ?? num(raw.max_context_length);
  const params = raw.supported_parameters;
  if (Array.isArray(params)) info.tools = params.includes("tools");
  const caps = raw.capabilities as Record<string, unknown> | undefined;
  if (caps && typeof caps === "object" && !Array.isArray(caps)) {
    if (typeof caps.function_calling === "boolean") info.tools = caps.function_calling;
    if (typeof caps.vision === "boolean") info.vision = caps.vision;
  }
  const arch = raw.architecture as { input_modalities?: unknown } | undefined;
  if (Array.isArray(arch?.input_modalities)) info.vision = arch.input_modalities.includes("image");
  const pricing = raw.pricing as { prompt?: unknown; completion?: unknown } | undefined;
  if (pricing && pricing.prompt !== undefined && pricing.completion !== undefined) {
    const p = Number(pricing.prompt);
    const c = Number(pricing.completion);
    if (Number.isFinite(p) && Number.isFinite(c) && p >= 0 && c >= 0)
      info.price = { input: p * 1e6, output: c * 1e6 };
  }
  if (id.endsWith(":free")) info.price = { input: 0, output: 0 };
  return info;
}

/** Ollama's /api/show: {capabilities:["completion","tools","vision"], model_info:{"x.context_length":n}}. */
export function parseOllamaShow(id: string, raw: Record<string, unknown>): ModelInfo {
  const info: ModelInfo = { id, price: { input: 0, output: 0 } };
  if (Array.isArray(raw.capabilities)) {
    info.tools = raw.capabilities.includes("tools");
    info.vision = raw.capabilities.includes("vision");
  }
  const mi = raw.model_info as Record<string, unknown> | undefined;
  if (mi)
    for (const [k, v] of Object.entries(mi))
      if (k.endsWith(".context_length")) info.contextLength = num(v);
  return info;
}

/** GET the provider's model list with whatever capability data it reports. */
export async function listModels(m: ResolvedModel, makeFetch: SecretFetch): Promise<ModelInfo[]> {
  const f = fetchFor(m, makeFetch, 15_000);
  if (m.api === "anthropic") {
    const body = (await getJson(f, `${m.baseUrl}/models?limit=100`, {
      headers: { "anthropic-version": "2023-06-01" },
    })) as { data?: { id: string; max_input_tokens?: number }[] };
    // Every current Claude model takes tools and images.
    return (body.data ?? []).map((x) => ({
      id: x.id,
      contextLength: num(x.max_input_tokens),
      tools: true,
      vision: true,
      price: KNOWN_PRICES[x.id],
    }));
  }
  const body = (await getJson(f, `${m.baseUrl}/models`)) as { data?: Record<string, unknown>[] };
  let models = (body.data ?? []).map(parseModelEntry).filter((x) => x.id);
  if (m.provider === "ollama") models = await enrichOllama(m, f, models);
  else if (m.provider === "lmstudio" || m.provider === "llamacpp" || m.provider === "local")
    models = models.map((x) => ({ ...x, price: { input: 0, output: 0 } }));
  else models = models.map((x) => ({ ...x, price: x.price ?? KNOWN_PRICES[x.id] }));
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

async function enrichOllama(
  m: ResolvedModel,
  f: typeof fetch,
  models: ModelInfo[],
): Promise<ModelInfo[]> {
  const root = m.baseUrl.replace(/\/v1$/, "");
  return Promise.all(
    models.slice(0, 40).map(async (x) => {
      try {
        const res = await f(`${root}/api/show`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: x.id }),
        });
        if (!res.ok) return { ...x, price: { input: 0, output: 0 } };
        return parseOllamaShow(x.id, (await res.json()) as Record<string, unknown>);
      } catch {
        return { ...x, price: { input: 0, output: 0 } };
      }
    }),
  );
}

/** Probe a keyless local server quickly; returns its models or null if nothing answers. */
export async function probeLocal(
  m: ResolvedModel,
  makeFetch: SecretFetch,
): Promise<ModelInfo[] | null> {
  try {
    const res = await fetchFor(m, makeFetch, 1500)(`${m.baseUrl}/models`, { method: "GET" });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: Record<string, unknown>[] };
    return (body.data ?? []).map(parseModelEntry).filter((x) => x.id);
  } catch {
    return null;
  }
}
