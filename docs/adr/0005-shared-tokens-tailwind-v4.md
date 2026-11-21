# ADR 0005 — One token source, Tailwind v4 CSS-first "preset"

- Status: Accepted
- Date: 2026-11-21

## Context
The plan asks for design tokens as CSS variables plus a Tailwind preset consumed by both the desktop app and the website. Tailwind v4 replaced JS presets with CSS-first configuration (`@theme`).

## Decision
`packages/ui` ships:
- `tokens.css` — raw `--ae-*` CSS variables for both themes, selected by `data-theme="dark" | "light"` on `<html>`.
- `theme.css` — the Tailwind v4 preset: an `@theme inline` block mapping tokens to utilities (`bg-surface`, `text-fg`, `text-muted`, `bg-accent`, `text-on-accent`, `rounded-card`, `shadow-elevated`, …) and a `dark:` variant bound to `data-theme`.
- Shared React components (Button, IconButton, MicButton) and theme helpers, consumed as TypeScript source.

Each app does `@import "tailwindcss"; @import "@autoexcel/ui/tokens.css"; @import "@autoexcel/ui/theme.css";`.

## Consequences
- Changing a colour in `tokens.css` updates the app and site together.
- `on-accent` encodes the contrast rule from §8: white label on the light-theme green, dark label on the dark-theme green.
- Dark theme `shadow-elevated` resolves to `none` (elevation by surface colour), per §8.
