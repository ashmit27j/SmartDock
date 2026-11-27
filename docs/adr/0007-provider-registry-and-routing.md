# ADR 0007 — Provider registry, role routing and fallback

- Status: Accepted (Phase 3, 2026-11-27)

## Context
§7.5 asks for local servers, free cloud tiers and the user's own API keys behind one settings screen, with role-based routing, a fallback chain that hops on HTTP 429, a usage meter with a budget cap, and (§5) a prompt-based tool-calling fallback for small models.

## Decision
- **Registry as data** (`packages/agent/src/registry.ts`). Every provider except Anthropic speaks the OpenAI chat-completions dialect and uses `@ai-sdk/openai-compatible` (Gemini through its `/v1beta/openai` endpoint, Azure through `/openai/v1` with an `api-key` header). Anthropic uses `@ai-sdk/anthropic`. Adding a provider means adding a registry entry.
- **Keys stay in Rust.** The webview passes only the Credential Manager entry name and the header name. `llm_fetch` drops any credential header the webview sets (`authorization`, `x-api-key`, `api-key`, `x-goog-api-key`), including the AI SDK's placeholder key, and adds the stored key itself.
- **Roles.** `planner` (strongest), `composer` (fast; used for routing when keywords can't decide), `explainer` (stored now, used once Phase 5 ships explain-formula). A role with no model of its own uses the planner's.
- **Router.** Keyword groups first (format / write / structure / data). The fast model is asked only when no keyword matches and a fast model is set. Otherwise the planner sees every op. The JSON repair round always sees every op, so a narrow route can't strand a request.
- **Tool calling.** `auto` mode tries native function calling (one tool per op plus `ask_user`). If that call fails or returns nothing usable, the same request is planned again with JSON in the prompt. After 2 native failures and no success, a model is switched to JSON mode, and the switch is remembered in settings. Both paths share `validatePlan`.
- **Fallback chain.** The role's model is tried first, then the chain in order. The chain hops on 429, 5xx, connection errors and rejected keys. Any other error (an unusable plan, a 400) is the answer and does not hop. Retries inside the SDK are off when a chain exists, so it hops instead of waiting.
- **Usage meter.** Every call is logged with estimated cost. Prices come from, in order: user overrides, list prices discovered from `/models` (OpenRouter), built-in Anthropic list prices, and $0 for local servers. When this month's spend reaches the cap, only models known to be free stay in the chain.

## Consequences
- Switching provider or model takes effect on the next request; no restart.
- Costs are estimates. A model with an unknown price is counted as "unpriced" and is treated as paid once the cap is reached.
- Settings and the usage ledger still live in webview `localStorage` (non-secret). Moving them to `tauri-plugin-store` / SQLite is deferred to Phase 6 packaging.
- `packages/agent/eval/model-eval.eval.ts` holds the 20-task acceptance eval. CI runs it against golden plans, which checks the harness only. Real pass rates need a real model and are run by hand.
- First real-model result (2026-11-27, RTX 3060, Ollama 0.40.18): `qwen3:8b` passed 20/20 in auto mode (median 4.9 s per task, ~2.4K tokens) and 20/20 in JSON-only mode (median 5.4 s, ~1.4K tokens), against a 65% floor. In an earlier auto run it passed 19/20: one task fell back from native tools to JSON and still passed, and one correct answer (`=SUM(Invoices!E2:E480)`) failed only because the check was too strict, which is now fixed. The ≥ 85% target for a strong paid model is still unmeasured.
