import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, generateText, type LanguageModel, type Tool, tool } from "ai";
import type { z } from "zod";
import { fetchFor, type SecretFetch } from "./models";
import { type ResolvedModel, refLabel } from "./registry";

export interface LlmReply {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface ToolSpec {
  description: string;
  inputSchema: z.ZodType;
}

export interface ToolReply extends LlmReply {
  toolCalls: { name: string; input: unknown }[];
}

export interface Llm {
  /** "provider/model" for history, the usage meter and the model badge. */
  label: string;
  generate(req: { instructions: string; prompt: string }): Promise<LlmReply>;
  /** Native function calling. Absent when the model is known not to support it. */
  generateTools?(req: {
    instructions: string;
    prompt: string;
    tools: Record<string, ToolSpec>;
  }): Promise<ToolReply>;
}

export type LlmErrorKind =
  | "rate_limit"
  | "unavailable"
  | "auth"
  | "no_tools"
  | "budget"
  | "bad_request"
  | "error";

/** A model call failure with a stable kind; `hop` means the next model in the chain should try. */
export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    readonly label?: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LlmError";
  }
  get hop(): boolean {
    return ["rate_limit", "unavailable", "auth", "budget"].includes(this.kind);
  }
}

const TOOLS_UNSUPPORTED =
  /does not support tools|tool[s_ ]*(use|calling|choice)?[^.]{0,40}not supported|unsupported.{0,20}tool|no endpoints found that support tool/i;

export function classifyError(e: unknown, label?: string): LlmError {
  if (e instanceof LlmError) return e;
  if (APICallError.isInstance(e)) {
    const s = e.statusCode;
    const body = `${e.message} ${e.responseBody ?? ""}`;
    if (s === 429)
      return new LlmError("rate_limit", `${label} is rate-limited (HTTP 429).`, label, s);
    if (s === 401 || s === 403)
      return new LlmError("auth", `${label} rejected the API key (HTTP ${s}).`, label, s);
    if (TOOLS_UNSUPPORTED.test(body))
      return new LlmError("no_tools", `${label} does not support tool calling.`, label, s);
    if (s === undefined || s === 408 || s >= 500)
      return new LlmError(
        "unavailable",
        `${label} is unavailable${s ? ` (HTTP ${s})` : ""}.`,
        label,
        s,
      );
    if (s === 404)
      return new LlmError("bad_request", `${label}: model not found (HTTP 404).`, label, s);
    return new LlmError("bad_request", `${label}: ${e.message}`, label, s);
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/could not connect|took too long|failed to fetch|network/i.test(msg))
    return new LlmError("unavailable", msg, label);
  return new LlmError("error", msg, label);
}

export interface LlmOptions {
  /** Anthropic effort; a quick router call uses "low". */
  effort?: "low" | "medium" | "high";
  /** SDK-level retries on the same model (0 inside a fallback chain: hop instead). */
  maxRetries?: number;
  /** Set when the model has failed native tool calls before. */
  noTools?: boolean;
}

function languageModel(m: ResolvedModel, makeFetch: SecretFetch): LanguageModel {
  const f = fetchFor(m, makeFetch);
  if (m.api === "anthropic")
    // The real key is added on the Rust side (x-api-key); this placeholder satisfies the SDK
    // and is stripped before the request leaves the machine.
    return createAnthropic({ baseURL: m.baseUrl, apiKey: "set-by-host", fetch: f })(m.model);
  return createOpenAICompatible({
    name: m.provider,
    baseURL: m.baseUrl,
    fetch: f,
    headers: m.provider === "openrouter" ? { "X-Title": "Smart Dock" } : undefined,
  })(m.model);
}

/** Qwen3 reasons at length by default; planning doesn't need it and it's much slower locally. */
const noThink = (m: ResolvedModel, prompt: string) =>
  /qwen3/i.test(m.model) ? `${prompt}\n/no_think` : prompt;

export function createLlm(m: ResolvedModel, makeFetch: SecretFetch, opts: LlmOptions = {}): Llm {
  const label = refLabel(m);
  const model = languageModel(m, makeFetch);
  // Current Claude models reject sampling parameters; everything else plans at temperature 0.
  const sampling = m.api === "anthropic" ? {} : { temperature: 0 };
  const providerOptions =
    m.api === "anthropic" && opts.effort ? { anthropic: { effort: opts.effort } } : undefined;
  const common = { model, maxRetries: opts.maxRetries ?? 1, providerOptions, ...sampling };

  const llm: Llm = {
    label,
    async generate({ instructions, prompt }) {
      try {
        const res = await generateText({ ...common, instructions, prompt: noThink(m, prompt) });
        return {
          text: res.text,
          inputTokens: res.usage.inputTokens,
          outputTokens: res.usage.outputTokens,
        };
      } catch (e) {
        throw classifyError(e, label);
      }
    },
  };
  if (!opts.noTools)
    llm.generateTools = async ({ instructions, prompt, tools }) => {
      const defs: Record<string, Tool> = {};
      for (const [name, t] of Object.entries(tools))
        defs[name] = tool({ description: t.description, inputSchema: t.inputSchema });
      try {
        const res = await generateText({
          ...common,
          instructions,
          prompt: noThink(m, prompt),
          tools: defs,
          toolChoice: "auto",
        });
        return {
          text: res.text,
          toolCalls: res.toolCalls.map((c) => ({ name: c.toolName, input: c.input })),
          inputTokens: res.usage.inputTokens,
          outputTokens: res.usage.outputTokens,
        };
      } catch (e) {
        throw classifyError(e, label);
      }
    };
  return llm;
}
