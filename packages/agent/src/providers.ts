import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";
import type { Llm } from "./agent";

/**
 * Phase 1 providers: Ollama (local, free) and OpenRouter (BYOK / free models). LM Studio and
 * any OpenAI-compatible server work through "custom". Phase 3 adds the full registry.
 */
export type ProviderKind = "ollama" | "openrouter" | "lmstudio" | "custom";

export interface ProviderSettings {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  /** Credential Manager entry holding the API key (never the key itself). */
  secretName?: string;
}

export const PROVIDERS: Record<
  ProviderKind,
  { name: string; baseUrl: string; model: string; secretName?: string; local: boolean }
> = {
  ollama: {
    name: "Ollama (on this PC)",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen3:8b",
    local: true,
  },
  lmstudio: {
    name: "LM Studio (on this PC)",
    baseUrl: "http://localhost:1234/v1",
    model: "",
    local: true,
  },
  openrouter: {
    name: "OpenRouter (your key)",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "",
    secretName: "openrouter",
    local: false,
  },
  custom: {
    name: "OpenAI-compatible URL",
    baseUrl: "http://localhost:8080/v1",
    model: "",
    secretName: "custom",
    local: false,
  },
};

/** A fetch whose credentials are added outside the webview (see apps/desktop llm_fetch). */
export type SecretFetch = (secretName: string | undefined) => typeof fetch;

export function createLlm(settings: ProviderSettings, makeFetch: SecretFetch): Llm {
  const provider = createOpenAICompatible({
    name: settings.kind,
    baseURL: settings.baseUrl.replace(/\/+$/, ""),
    fetch: makeFetch(settings.secretName),
    headers: settings.kind === "openrouter" ? { "X-Title": "AutoExcel" } : undefined,
  });
  return {
    label: `${settings.kind}/${settings.model}`,
    async generate({ instructions, prompt }) {
      const res = await generateText({
        model: provider(settings.model),
        instructions,
        // Qwen3 reasons at length by default; planning doesn't need it and it's much slower locally.
        prompt: /qwen3/i.test(settings.model) ? `${prompt}\n/no_think` : prompt,
        temperature: 0,
        maxRetries: 1,
      });
      return {
        text: res.text,
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
      };
    },
  };
}

/** List models from GET {baseUrl}/models (works for Ollama, LM Studio, OpenRouter). */
export async function listModels(
  settings: ProviderSettings,
  makeFetch: SecretFetch,
): Promise<string[]> {
  const res = await makeFetch(settings.secretName)(
    `${settings.baseUrl.replace(/\/+$/, "")}/models`,
    { method: "GET" },
  );
  if (!res.ok) throw new Error(`Model list failed (HTTP ${res.status}).`);
  const body = (await res.json()) as { data?: { id: string }[] };
  return (body.data ?? []).map((m) => m.id).sort();
}
