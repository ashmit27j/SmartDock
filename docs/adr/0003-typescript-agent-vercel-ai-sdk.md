# ADR 0003 — Agent loop in TypeScript on the Vercel AI SDK

- Status: Accepted
- Date: 2026-11-21

## Context
Users choose their model: local (Ollama, LM Studio, llama.cpp), free cloud tiers, or their own API keys across many providers. Small local models need narrow tool sets and a prompt-based fallback for tool calling.

## Decision
Implement `packages/agent` in TypeScript, running in the webview, on the **Vercel AI SDK** (`ai`) for one tool-calling interface across every provider. Tool schemas are Zod definitions that map 1:1 to bridge methods and generate both native tool definitions and the prompt-based JSON fallback.

All model HTTP calls go through `tauri-plugin-http`'s Rust-side fetch (passed as the provider's custom `fetch`). The Rust side injects the auth header from the Windows Credential Manager (`keyring`) at request time, so API keys never live in JS state, localStorage or plain JSON.

## Consequences
- One agent loop for all providers; adding a provider is configuration.
- No CORS issues with local servers or providers.
- Agent logic is unit-testable in Node with a mocked bridge.
- A router step picks one tool group per request so small models see 6–12 tools, not ~60.
