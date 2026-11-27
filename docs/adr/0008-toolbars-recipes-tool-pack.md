# ADR 0008 — Toolbars, recipes, one-word commands and the tool pack

- Status: Accepted (Phases 4–5, 2026-11-27)

## Context
§7.2–7.4 ask for one-click buttons and one-word commands that need no model call, customisable toolbars of five button types (built-in tool, AI recipe, macro, key sequence, chain), shareable packs, and a library of deterministic tools for Excel's common pain points (§3).

## Decision
- **Two new packages.** `packages/commands` holds the Tool Library (about 55 built-in tools) and the command grammar. `packages/recipes` holds the recipe, toolbar and pack schema (Zod), invocation, chains, packs, deep links and starter packs. Both are pure TypeScript with no I/O, so they're unit-tested without Excel.
- **A built-in tool is a plan builder.** It turns the context snapshot (selection, used range, headers) into a short list of bridge ops and validates it through the same `validatePlan` the AI path uses. Tools that need judgement (explain a formula, a lookup, a pivot from a sentence) hand a focused prompt to the planner instead.
- **Command grammar.** `<command> [target] [args]` is matched longest-alias-first. Words after the command are read as header names, sort order and numbers. If any words are left over that the tool can't take, the text goes to the AI instead, so "sort by date then colour overdue rows" is never half-done by a button. Voice aliases must match the whole utterance. Typed names match as a prefix only when the recipe takes arguments.
- **Order of handling for typed or spoken text:** recipe (slash command, name, alias, voice phrase) → built-in command → AI. A leading `/` that matches nothing is an error, not an AI request.
- **Safe auto-apply.** A built-in plan whose steps are all `safe` (formatting, freeze, read-only checks) is applied without a preview. This is on by default and can be switched off. Anything that modifies or removes data shows the usual preview first.
- **Chains** run as one journal run, so a single Undo reverts the whole chain. Every step reads a fresh snapshot. AI steps plan without a preview because the user confirmed the chain card, which lists every step and shows the code of any macro steps.
- **Macros never run without review.** `vba.run`/`vba.runCode` require a single-use, two-minute `confirmToken` from `vba.prepare`, bound to the exact macro name or code. The UI asks for a token only after the user has seen the code. Plain-language warnings flag risky calls (Shell, file deletion, internet, registry, Declare, …). A checkpoint (`SaveCopyAs`) is saved before every macro, because Excel can't undo one. The planner's op catalogue never contains `vba.*`.
- **Key sequences** are parsed and validated in TypeScript and sent by Rust with `SendInput` after Excel is brought to the front. Win+L is refused.
- **Packs and deep links.** A `.aetoolbar` file (`format: "autoexcel-toolbar"`) carries toolbars and the recipes they use. On import, identical recipes are reused, clashing ids are renamed, and every reference is rewritten. `autoexcel://install?pack=<base64url>` or `?url=https://…` always opens a confirm card that shows macro code and key sequences. Nothing is installed or run from a link without a click. The scheme is registered per user (HKCU) at start-up.
- **Safe Import** reads the CSV itself instead of letting Excel guess types. A column becomes numbers only if every value is a plain number with ≤ 15 digits and no leading zero. ISO dates become dates. Everything else is written into cells already formatted as Text.

## Consequences
- Toolbars and recipes live in webview `localStorage` next to the other settings (moving them to a store file is Phase 6).
- Toolbar auto-selection uses filename globs only; rules by path or sheet content can come later.
- Combine Files reads CSV only (no `.xlsx` from a folder: opening workbooks in the user's Excel is too intrusive).
- Unpivot, Scheduled Refresh, Record Steps → Recipe and Trace Precedents are not built yet. Unpivot and the like still work through the AI where the existing ops can express them.
- Data validation undo removes the dropdown. It can't bring back a different validation rule that was replaced (the preview says so).
- `evals/tool-pack.mjs` is the Phase 5 acceptance test: every tool against live Excel, each followed by undo, plus the lossless 16-digit-ID / leading-zero CSV import. Like the other live tests, it needs a machine with Excel.
