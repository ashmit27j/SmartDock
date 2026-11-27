import http from "node:http";
import type { AddressInfo } from "node:net";
import { APICallError } from "ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createModeMemory,
  type ModeStats,
  planFromToolCalls,
  planTask,
  planWithFallback,
  withFallback,
} from "./agent";
import { classifyError, createLlm, type Llm, LlmError, type ToolReply } from "./llm";
import { parseModelEntry, parseOllamaShow, type SecretFetch } from "./models";
import { OPS, type OpSpec } from "./ops";
import type { Snapshot } from "./prompt";
import { resolveModel } from "./registry";
import { opsFor, parseGroups, route, routeByKeywords } from "./router";
import { buildChain, chainRefs, defaultSettings, migrateSettings } from "./settings";
import { costOf, overBudget, summarize, type UsageEntry } from "./usage";

const SNAP: Snapshot = {
  workbook: "Book1.xlsx",
  activeSheet: "Sheet1",
  sheets: [{ name: "Sheet1", usedRange: "A1:F200" }],
};
const ALL = OPS as unknown as OpSpec[];

const toolReply = (calls: { name: string; input: unknown }[], text = "Do it."): ToolReply => ({
  text,
  toolCalls: calls,
  inputTokens: 10,
  outputTokens: 5,
});

describe("router", () => {
  it("routes by keywords to one or more groups", () => {
    expect(routeByKeywords("make row 1 bold")).toEqual(["format"]);
    expect(routeByKeywords("make row 1 bold, freeze it and convert A1:F200 to a table")).toEqual([
      "format",
      "structure",
    ]);
    expect(routeByKeywords("remove duplicate emails")).toContain("data");
    expect(routeByKeywords("hmm")).toEqual([]);
  });

  it("narrows the op list to the chosen groups", () => {
    const ops = opsFor(["data"]).map((o) => o.op);
    expect(ops).toContain("clean.dedupe");
    expect(ops).not.toContain("format.font");
    expect(opsFor([])).toHaveLength(ALL.length);
  });

  it("asks the router model only when keywords say nothing, and falls back to everything", async () => {
    const router: Llm = { label: "t/r", generate: async () => ({ text: "Groups: data" }) };
    expect((await route("hmm do the thing", { router })).via).toBe("model");
    const broken: Llm = {
      label: "t/r",
      generate: async () => {
        throw new Error("down");
      },
    };
    const r = await route("hmm", { router: broken });
    expect(r.via).toBe("all");
    expect(r.ops).toHaveLength(ALL.length);
    expect(parseGroups("<think>x</think>format, write")).toEqual(["format", "write"]);
  });
});

describe("native tool calling", () => {
  it("turns tool calls into a validated plan", () => {
    const plan = planFromToolCalls(
      toolReply([
        { name: "format_font", input: { range: "Sheet1!1:1", bold: true } },
        { name: "view_freezePanes", input: { sheet: "Sheet1", mode: "topRow" } },
      ]),
      ALL,
    );
    expect(plan.steps.map((s) => s.op)).toEqual(["format.font", "view.freezePanes"]);
    expect(plan.steps[0]?.label).toBe("Bold Sheet1!1:1");
  });

  it("reads ask_user and text questions", () => {
    expect(
      planFromToolCalls(toolReply([{ name: "ask_user", input: { question: "Which sheet?" } }]), ALL)
        .question,
    ).toBe("Which sheet?");
    expect(planFromToolCalls(toolReply([], "Which column do you mean?"), ALL).question).toBe(
      "Which column do you mean?",
    );
  });

  it("rejects bad arguments like the JSON path does", () => {
    expect(() =>
      planFromToolCalls(toolReply([{ name: "format_fill", input: { range: "A1" } }]), ALL),
    ).toThrow(/format.fill/);
  });

  it("falls back to JSON in the same request and learns after two failures", async () => {
    const stats: ModeStats = {};
    const memory = createModeMemory(stats);
    let toolCalls = 0;
    const llm: Llm = {
      label: "t/small",
      generate: async () => ({
        text: JSON.stringify({
          summary: "s",
          steps: [{ op: "format.font", args: { range: "Sheet1!1:1", bold: true } }],
        }),
      }),
      generateTools: async () => {
        toolCalls++;
        return toolReply([], "I would bold it.");
      },
    };
    const r1 = await planTask(llm, "bold row 1", SNAP, { memory });
    expect(r1.mode).toBe("json");
    await planTask(llm, "bold row 1", SNAP, { memory });
    expect(memory.get("t/small")).toBe("json");
    await planTask(llm, "bold row 1", SNAP, { memory });
    expect(toolCalls).toBe(2); // third request skipped native calling
    expect(stats["t/small"]).toEqual({ ok: 0, fail: 2 });
  });

  it("uses native calls when they work", async () => {
    const llm: Llm = {
      label: "t/big",
      generate: async () => {
        throw new Error("should not be called");
      },
      generateTools: async () =>
        toolReply([{ name: "table_create", input: { range: "Sheet1!A1:F200" } }]),
    };
    const r = await planTask(llm, "make a table", SNAP, { ops: opsFor(["structure"]) });
    expect(r.mode).toBe("tools");
    expect(r.plan.steps[0]?.op).toBe("table.create");
  });
});

describe("fallback chain", () => {
  const ok = (label: string): Llm => ({
    label,
    generate: async () => ({
      text: JSON.stringify({
        summary: "s",
        steps: [{ op: "format.font", args: { range: "Sheet1!1:1", bold: true } }],
      }),
    }),
  });
  const failing = (label: string, kind: "rate_limit" | "bad_request"): Llm => ({
    label,
    generate: async () => {
      throw new LlmError(kind, `${label} ${kind}`, label);
    },
  });

  it("hops on rate limits and reports the hop", async () => {
    const r = await planWithFallback(
      [failing("a/x", "rate_limit"), ok("b/y")],
      "bold row 1",
      SNAP,
      { mode: "json" },
    );
    expect(r.model).toBe("b/y");
    expect(r.hops).toEqual([{ model: "a/x", reason: "a/x rate_limit" }]);
  });

  it("does not hop on a bad request", async () => {
    await expect(
      withFallback([failing("a/x", "bad_request"), ok("b/y")], (l) => l.generate({} as never)),
    ).rejects.toThrow(/bad_request/);
  });

  it("explains when every model failed", async () => {
    await expect(
      withFallback([failing("a/x", "rate_limit"), failing("b/y", "rate_limit")], (l) =>
        l.generate({} as never),
      ),
    ).rejects.toThrow(/Every model in the fallback chain failed/);
  });

  it("classifies HTTP errors", () => {
    const err = (statusCode: number, body = "") =>
      new APICallError({
        message: "x",
        url: "u",
        requestBodyValues: {},
        statusCode,
        responseBody: body,
      });
    expect(classifyError(err(429), "a").kind).toBe("rate_limit");
    expect(classifyError(err(401), "a").kind).toBe("auth");
    expect(classifyError(err(503), "a").kind).toBe("unavailable");
    expect(classifyError(err(400, "model does not support tools"), "a").kind).toBe("no_tools");
    expect(classifyError(new Error("Could not connect to http://x"), "a").hop).toBe(true);
  });
});

describe("usage and budget", () => {
  const now = new Date(2026, 10, 27, 12);
  const entry = (at: Date, cost: number | null): UsageEntry => ({
    at: at.toISOString(),
    provider: "anthropic",
    model: "claude-opus-5-5",
    role: "planner",
    inputTokens: 1000,
    outputTokens: 100,
    cost,
  });

  it("prices tokens per million", () => {
    expect(costOf({ input: 4, output: 20 }, 1_000_000, 100_000)).toBeCloseTo(6);
    expect(costOf(undefined, 1, 1)).toBeNull();
  });

  it("totals today and this month, ignoring last month", () => {
    const s = summarize(
      [
        entry(now, 0.5),
        entry(new Date(2026, 10, 3), 1),
        entry(new Date(2026, 9, 30), 9),
        entry(now, null),
      ],
      now,
    );
    expect(s.today.calls).toBe(2);
    expect(s.month.cost).toBeCloseTo(1.5);
    expect(s.month.unpriced).toBe(1);
  });

  it("keeps only free models once the cap is reached", () => {
    const s = defaultSettings();
    s.roles.planner = { provider: "anthropic", model: "claude-opus-5-5" };
    s.fallback = [{ provider: "ollama", model: "qwen3:8b" }];
    s.budget.monthlyUsd = 1;
    const ledger = [entry(now, 2)];
    expect(overBudget(ledger, 1)).toBe(true);
    const fetchStub: SecretFetch = () => fetch;
    const chain = buildChain("planner", s, { makeFetch: fetchStub, ledger });
    expect(chain.map((l) => l.label)).toEqual(["ollama/qwen3:8b"]);
    s.fallback = [];
    expect(() => buildChain("planner", s, { makeFetch: fetchStub, ledger })).toThrow(/budget/);
  });
});

describe("settings", () => {
  it("migrates the Phase 1 single-provider setting", () => {
    const s = migrateSettings({
      kind: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "x/y:free",
    });
    expect(s.roles.planner).toEqual({ provider: "openrouter", model: "x/y:free" });
    expect(s.providers.openrouter?.enabled).toBe(true);
  });

  it("builds role chains: role model, then the fallback list, skipping disabled providers", () => {
    const s = defaultSettings();
    s.roles.composer = { provider: "groq", model: "fast" };
    s.fallback = [
      { provider: "ollama", model: "qwen3:8b" },
      { provider: "gemini", model: "g" },
    ];
    s.providers.gemini = { baseUrl: "", enabled: false };
    expect(chainRefs("composer", s).map((r) => r.provider)).toEqual(["groq", "ollama"]);
    expect(chainRefs("explainer", s).map((r) => r.provider)).toEqual(["ollama"]);
  });
});

describe("model lists", () => {
  it("reads OpenRouter capability and price fields", () => {
    const m = parseModelEntry({
      id: "a/b",
      context_length: 131072,
      supported_parameters: ["tools", "temperature"],
      architecture: { input_modalities: ["text", "image"] },
      pricing: { prompt: "0.000002", completion: "0.00001" },
    });
    expect(m).toMatchObject({ contextLength: 131072, tools: true, vision: true });
    expect(m.price?.input).toBeCloseTo(2);
    expect(parseModelEntry({ id: "x:free" }).price).toEqual({ input: 0, output: 0 });
  });

  it("reads Ollama /api/show capabilities", () => {
    expect(
      parseOllamaShow("qwen3:8b", {
        capabilities: ["completion", "tools"],
        model_info: { "qwen3.context_length": 40960 },
      }),
    ).toMatchObject({ tools: true, vision: false, contextLength: 40960 });
  });
});

// ---- real HTTP through the AI SDK adapters, against a local fake server ----

describe("adapters over HTTP", () => {
  let server: http.Server;
  let base = "";
  const seen: { url: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> }[] =
    [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => {
        raw += c;
      });
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) : {};
        seen.push({ url: req.url ?? "", headers: req.headers, body });
        res.setHeader("content-type", "application/json");
        if (req.url?.includes("/limited/")) {
          res.statusCode = 429;
          res.end(JSON.stringify({ error: { message: "slow down" } }));
        } else if (req.url?.endsWith("/v1/messages")) {
          res.end(
            JSON.stringify({
              id: "msg_1",
              type: "message",
              role: "assistant",
              model: body.model,
              content: [
                { type: "text", text: "Bold the header." },
                {
                  type: "tool_use",
                  id: "tu_1",
                  name: "format_font",
                  input: { range: "Sheet1!1:1", bold: true },
                },
              ],
              stop_reason: "tool_use",
              usage: { input_tokens: 50, output_tokens: 12 },
            }),
          );
        } else {
          res.end(
            JSON.stringify({
              id: "c1",
              object: "chat.completion",
              created: 1,
              model: body.model,
              choices: [
                {
                  index: 0,
                  message: {
                    role: "assistant",
                    content: "",
                    tool_calls: [
                      {
                        id: "call_1",
                        type: "function",
                        function: {
                          name: "table_create",
                          arguments: '{"range":"Sheet1!A1:F200"}',
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
              usage: { prompt_tokens: 40, completion_tokens: 9 },
            }),
          );
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });

  const plainFetch: SecretFetch = () => fetch;

  it("plans with OpenAI-style native tool calls", async () => {
    const llm = createLlm(
      { provider: "groq", model: "m", api: "openai", baseUrl: `${base}/v1` },
      plainFetch,
    );
    const r = await planTask(llm, "make a table", SNAP, { ops: opsFor(["structure"]) });
    expect(r.mode).toBe("tools");
    expect(r.plan.steps[0]?.op).toBe("table.create");
    const req = seen.at(-1);
    expect(req?.body.temperature).toBe(0);
    expect((req?.body.tools as unknown[]).length).toBe(opsFor(["structure"]).length + 1);
  });

  it("plans through the Anthropic adapter without sampling params or a real key", async () => {
    const s = defaultSettings();
    s.providers.anthropic = { baseUrl: `${base}/v1`, enabled: true };
    const llm = createLlm(
      resolveModel({ provider: "anthropic", model: "claude-opus-5-5" }, s.providers),
      plainFetch,
    );
    const r = await planTask(llm, "bold row 1", SNAP, { ops: opsFor(["format"]) });
    expect(r.plan.steps[0]?.label).toBe("Bold Sheet1!1:1");
    expect(r.usage.inputTokens).toBe(50);
    const req = seen.at(-1);
    expect(req?.url).toBe("/v1/messages");
    expect(req?.body.temperature).toBeUndefined();
    expect(req?.headers["x-api-key"]).toBe("set-by-host"); // replaced on the Rust side
  });

  it("maps a 429 to a hop and moves to the next model", async () => {
    const limited = createLlm(
      { provider: "gemini", model: "g", api: "openai", baseUrl: `${base}/limited/v1` },
      plainFetch,
      { maxRetries: 0 },
    );
    const local = createLlm(
      { provider: "ollama", model: "q", api: "openai", baseUrl: `${base}/v1` },
      plainFetch,
    );
    const r = await planWithFallback([limited, local], "make a table", SNAP);
    expect(r.model).toBe("ollama/q");
    expect(r.hops?.[0]?.reason).toMatch(/429/);
  });
});

describe("router (Phase 5 groups)", () => {
  it("keeps date display in format and date repair in data", () => {
    expect(routeByKeywords("InvoiceDate shows numbers, make it show as dates")).toContain("format");
    expect(routeByKeywords("fix dates in column D")).toContain("data");
    expect(routeByKeywords("make a pivot of sales by region")).toEqual(["analysis"]);
    expect(routeByKeywords("run a health check")).toEqual(["workbook"]);
  });
});
