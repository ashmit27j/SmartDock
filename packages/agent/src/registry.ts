/**
 * Provider registry (§7.5). Adding a provider is configuration: almost every service speaks the
 * OpenAI chat-completions dialect; Anthropic uses its own adapter. Keys never appear here — only
 * the name of the Credential Manager entry the Rust side reads when it sends the request.
 */

export type ProviderId =
  | "ollama"
  | "lmstudio"
  | "llamacpp"
  | "local"
  | "gemini"
  | "groq"
  | "openrouter"
  | "cerebras"
  | "mistral"
  | "openai"
  | "anthropic"
  | "deepseek"
  | "xai"
  | "azure"
  | "custom";

export type ProviderSection = "local" | "free" | "byok";

/** Wire dialect: decides which AI SDK adapter and model-list format to use. */
export type ProviderApi = "openai" | "anthropic";

export interface ProviderDef {
  id: ProviderId;
  name: string;
  section: ProviderSection;
  api: ProviderApi;
  /** Default base URL. `{resource}` in Azure's is replaced by the user. */
  baseUrl: string;
  /** Credential Manager entry for the API key; absent for keyless local servers. */
  secretName?: string;
  /** Header the key goes in, when not `Authorization: Bearer`. */
  authHeader?: string;
  /** Suggested models per role (empty: pick from the live list after Test connection). */
  defaults: { planner?: string; composer?: string };
  /** Where to get a key (free tiers) — opened in the user's browser. */
  keyUrl?: string;
  /** User must edit the URL before it works (Azure resource, custom endpoints). */
  editableUrl?: boolean;
  /** Default port probed by local auto-detection. */
  probe?: boolean;
  hint?: string;
}

const d = (def: ProviderDef): ProviderDef => def;

export const PROVIDER_DEFS: readonly ProviderDef[] = [
  // ---- On this PC ----
  d({
    id: "ollama",
    name: "Ollama",
    section: "local",
    api: "openai",
    baseUrl: "http://localhost:11434/v1",
    defaults: { planner: "qwen3:8b", composer: "qwen3:8b" },
    probe: true,
    hint: "Install from ollama.com, then run: ollama pull qwen3:8b",
  }),
  d({
    id: "lmstudio",
    name: "LM Studio",
    section: "local",
    api: "openai",
    baseUrl: "http://localhost:1234/v1",
    defaults: {},
    probe: true,
    hint: "Start the local server in LM Studio's Developer tab.",
  }),
  d({
    id: "llamacpp",
    name: "llama.cpp server",
    section: "local",
    api: "openai",
    baseUrl: "http://localhost:8080/v1",
    defaults: {},
    probe: true,
    hint: "Run llama-server with --jinja so tool calling works.",
  }),
  d({
    id: "local",
    name: "Other local server",
    section: "local",
    api: "openai",
    baseUrl: "http://localhost:8000/v1",
    defaults: {},
    editableUrl: true,
    hint: "Any OpenAI-compatible server on this PC (vLLM, Jan, KoboldCpp…).",
  }),
  // ---- Free cloud ----
  d({
    id: "gemini",
    name: "Google Gemini",
    section: "free",
    api: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    secretName: "gemini",
    defaults: {},
    keyUrl: "https://aistudio.google.com/apikey",
    hint: "Free tier with a Google account; a paid key works the same way.",
  }),
  d({
    id: "groq",
    name: "Groq",
    section: "free",
    api: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    secretName: "groq",
    defaults: {},
    keyUrl: "https://console.groq.com/keys",
  }),
  d({
    id: "openrouter",
    name: "OpenRouter",
    section: "free",
    api: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    secretName: "openrouter",
    defaults: {},
    keyUrl: "https://openrouter.ai/keys",
    hint: 'Models ending in ":free" cost nothing; others bill your OpenRouter credit.',
  }),
  d({
    id: "cerebras",
    name: "Cerebras",
    section: "free",
    api: "openai",
    baseUrl: "https://api.cerebras.ai/v1",
    secretName: "cerebras",
    defaults: {},
    keyUrl: "https://cloud.cerebras.ai",
  }),
  d({
    id: "mistral",
    name: "Mistral",
    section: "free",
    api: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    secretName: "mistral",
    defaults: {},
    keyUrl: "https://console.mistral.ai/api-keys",
    hint: "The free Experiment plan may use prompts for training; paid plans don't.",
  }),
  // ---- Your API keys ----
  d({
    id: "openai",
    name: "OpenAI",
    section: "byok",
    api: "openai",
    baseUrl: "https://api.openai.com/v1",
    secretName: "openai",
    defaults: {},
  }),
  d({
    id: "anthropic",
    name: "Anthropic",
    section: "byok",
    api: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    secretName: "anthropic",
    authHeader: "x-api-key",
    defaults: { planner: "claude-opus-5-5", composer: "claude-haiku-5-5" },
  }),
  d({
    id: "deepseek",
    name: "DeepSeek",
    section: "byok",
    api: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    secretName: "deepseek",
    defaults: {},
  }),
  d({
    id: "xai",
    name: "xAI",
    section: "byok",
    api: "openai",
    baseUrl: "https://api.x.ai/v1",
    secretName: "xai",
    defaults: {},
  }),
  d({
    id: "azure",
    name: "Azure OpenAI",
    section: "byok",
    api: "openai",
    baseUrl: "https://{resource}.openai.azure.com/openai/v1",
    secretName: "azure",
    authHeader: "api-key",
    defaults: {},
    editableUrl: true,
    hint: "Replace {resource} with your resource name; the model is your deployment name.",
  }),
  d({
    id: "custom",
    name: "Custom OpenAI-compatible",
    section: "byok",
    api: "openai",
    baseUrl: "https://example.com/v1",
    secretName: "custom",
    defaults: {},
    editableUrl: true,
  }),
];

export const PROVIDER_BY_ID: ReadonlyMap<ProviderId, ProviderDef> = new Map(
  PROVIDER_DEFS.map((p) => [p.id, p]),
);

export function providerDef(id: ProviderId): ProviderDef {
  const def = PROVIDER_BY_ID.get(id);
  if (!def) throw new Error(`Unknown provider "${id}".`);
  return def;
}

export const SECTION_LABEL: Record<ProviderSection, string> = {
  local: "On this PC",
  free: "Free cloud",
  byok: "Your API keys",
};

/** Per-provider user settings (non-secret). */
export interface ProviderConfig {
  baseUrl: string;
  enabled: boolean;
}

/** One concrete model on one provider: what a role or a fallback-chain slot points to. */
export interface ModelRef {
  provider: ProviderId;
  model: string;
}

export const refLabel = (r: ModelRef): string => `${r.provider}/${r.model}`;
export const sameRef = (a: ModelRef, b: ModelRef): boolean =>
  a.provider === b.provider && a.model === b.model;

export function isLocal(id: ProviderId): boolean {
  return providerDef(id).section === "local";
}

/** Anything a request can be resolved against: one provider's full connection settings. */
export interface ResolvedModel extends ModelRef {
  api: ProviderApi;
  baseUrl: string;
  secretName?: string;
  authHeader?: string;
}

export function resolveModel(
  ref: ModelRef,
  configs: Partial<Record<ProviderId, ProviderConfig>>,
): ResolvedModel {
  const def = providerDef(ref.provider);
  return {
    ...ref,
    api: def.api,
    baseUrl: (configs[ref.provider]?.baseUrl || def.baseUrl).replace(/\/+$/, ""),
    secretName: def.secretName,
    authHeader: def.authHeader,
  };
}
