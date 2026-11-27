/**
 * The user's toolbars and recipes: lookups, per-workbook toolbar rules, invocation by `/name`,
 * typed alias or voice alias, recipe variables, chains, import/export and "save as button"
 * suggestions. Pure functions over plain JSON, so the app persists it as-is.
 */
import { type BuiltinTool, normalise, TOOL_BY_ID } from "@smartdock/commands";
import { z } from "zod";
import {
  type Library,
  LibrarySchema,
  PACK_FORMAT,
  type Pack,
  PackSchema,
  type Recipe,
  RecipeSchema,
  TOOL_PREFIX,
  type Toolbar,
  ToolbarSchema,
} from "./schema";

export type ButtonTarget =
  | { kind: "tool"; ref: string; tool: BuiltinTool }
  | { kind: "recipe"; ref: string; recipe: Recipe };

export function slug(name: string): string {
  const s = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return s || "item";
}

export function uniqueId(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  const root = slug(base);
  if (!set.has(root)) return root;
  for (let i = 2; ; i++) if (!set.has(`${root}-${i}`)) return `${root}-${i}`;
}

export function resolveButton(lib: Library, ref: string): ButtonTarget | null {
  if (ref.startsWith(TOOL_PREFIX)) {
    const tool = TOOL_BY_ID.get(ref.slice(TOOL_PREFIX.length));
    return tool ? { kind: "tool", ref, tool } : null;
  }
  const recipe = lib.recipes.find((r) => r.id === ref);
  return recipe ? { kind: "recipe", ref, recipe } : null;
}

export function buttonLabel(t: ButtonTarget): { name: string; icon: string } {
  return t.kind === "tool"
    ? { name: t.tool.name, icon: t.tool.icon }
    : { name: t.recipe.name, icon: t.recipe.icon };
}

// ---------- per-workbook toolbars ----------

/** Case-insensitive filename glob: * and ? only. */
export function globMatch(pattern: string, name: string): boolean {
  const rx = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${rx}$`, "i").test(name.trim());
}

/** The toolbar a workbook auto-selects (first matching rule), else the active one. */
export function toolbarFor(lib: Library, workbook?: string | null): Toolbar {
  if (workbook) {
    const hit = lib.toolbars.find((t) => t.match.some((p) => globMatch(p, workbook)));
    if (hit) return hit;
  }
  return lib.toolbars.find((t) => t.id === lib.active) ?? (lib.toolbars[0] as Toolbar);
}

// ---------- variables ----------

export function templateVars(template: string): string[] {
  return [
    ...new Set([...template.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1] as string)),
  ];
}

export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name: string) =>
    values[name] !== undefined && values[name] !== "" ? values[name] : all,
  );
}

/** Variables a recipe needs: declared params plus any {name} in its template. */
export function recipeVars(
  r: Recipe,
): { name: string; label: string; source: "selection" | "ask"; default?: string }[] {
  const text = r.type === "ai" ? r.body.prompt : r.type === "builtin" ? r.body.args : "";
  const names = new Set([...r.params.map((p) => p.name), ...templateVars(text)]);
  return [...names].map((name) => {
    const p = r.params.find((x) => x.name === name);
    return {
      name,
      label: p?.label ?? name,
      source: p?.source ?? (name === "selection" ? "selection" : "ask"),
      ...(p?.default !== undefined ? { default: p.default } : {}),
    };
  });
}

/**
 * Fill variables: explicit values, then positional words from the command line, then the
 * selection for selection-sourced ones, then defaults. Returns what is still missing.
 */
export function bindVars(
  r: Recipe,
  opts: { positional?: string[]; values?: Record<string, string>; selection?: string | null },
): { values: Record<string, string>; missing: string[] } {
  const values: Record<string, string> = { ...(opts.values ?? {}) };
  const positional = [...(opts.positional ?? [])];
  const vars = recipeVars(r);
  for (const v of vars) {
    if (values[v.name]) continue;
    if (v.source === "selection" && opts.selection) values[v.name] = opts.selection;
    else if (positional.length) values[v.name] = positional.shift() as string;
    else if (v.default !== undefined) values[v.name] = v.default;
  }
  // Extra words go to the last variable ("above {threshold}" ← "1000 dollars").
  const last = vars.filter((v) => v.source === "ask").at(-1);
  if (positional.length && last && values[last.name])
    values[last.name] += ` ${positional.join(" ")}`;
  return { values, missing: vars.filter((v) => !values[v.name]).map((v) => v.name) };
}

// ---------- invocation ----------

export interface Invocation {
  target: ButtonTarget;
  /** Words after the command name. */
  rest: string;
  via: "slash" | "alias" | "voice" | "name";
}

const stripVoice = (s: string) =>
  normalise(s)
    .replace(/[,;:"“”]/g, "")
    .replace(/^(please|ok|okay|hey|um+|uh+)\s+/g, "")
    .replace(/\s+(please|now)$/g, "")
    .trim();

/**
 * Find the recipe a typed or spoken line invokes. Slash commands and typed aliases match as a
 * prefix (arguments may follow); voice aliases must match the whole utterance, so a sentence
 * that merely starts with a recipe's words still goes to the AI.
 */
export function findInvocation(
  text: string,
  lib: Library,
  source: "text" | "voice" = "text",
): Invocation | null {
  const slash = text.trim().startsWith("/");
  const t = source === "voice" ? stripVoice(text) : normalise(text);
  if (!t) return null;
  const candidates: { phrase: string; recipe: Recipe; via: Invocation["via"] }[] = [];
  for (const r of lib.recipes) {
    candidates.push({ phrase: r.id.replace(/-/g, " "), recipe: r, via: "slash" });
    candidates.push({ phrase: r.id, recipe: r, via: "slash" });
    candidates.push({ phrase: normalise(r.name), recipe: r, via: "name" });
    for (const a of r.aliases) candidates.push({ phrase: normalise(a), recipe: r, via: "alias" });
    for (const a of r.voiceAliases)
      candidates.push({ phrase: normalise(a), recipe: r, via: "voice" });
  }
  candidates.sort((a, b) => b.phrase.length - a.phrase.length);
  for (const c of candidates) {
    if (!c.phrase) continue;
    if (source === "voice") {
      if (c.via === "slash") continue;
      if (t === c.phrase || t === stripVoice(c.phrase))
        return {
          target: { kind: "recipe", ref: c.recipe.id, recipe: c.recipe },
          rest: "",
          via: "voice",
        };
      continue;
    }
    // Typed: slash commands take arguments; bare names/aliases only when typed exactly.
    const prefix = t === c.phrase || t.startsWith(`${c.phrase} `);
    if (!prefix) continue;
    const wantsArgs = recipeVars(c.recipe).some((v) => v.source === "ask");
    if (!slash && t !== c.phrase && !wantsArgs) continue;
    if (!slash && c.via === "slash" && c.phrase.includes("-")) continue;
    const rest = text.trim().replace(/^\//, "").slice(c.phrase.length).trim();
    return {
      target: { kind: "recipe", ref: c.recipe.id, recipe: c.recipe },
      rest,
      via: slash ? "slash" : c.via,
    };
  }
  return null;
}

// ---------- chains ----------

export class ChainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChainError";
  }
}

/** Expand a chain into button targets (nested chains are flattened; cycles are errors). */
export function expandChain(lib: Library, recipe: Recipe, seen: string[] = []): ButtonTarget[] {
  if (recipe.type !== "chain") return [{ kind: "recipe", ref: recipe.id, recipe }];
  if (seen.includes(recipe.id))
    throw new ChainError(`“${recipe.name}” runs itself (${[...seen, recipe.id].join(" → ")}).`);
  const out: ButtonTarget[] = [];
  for (const ref of recipe.body.steps) {
    const t = resolveButton(lib, ref);
    if (!t) throw new ChainError(`“${recipe.name}” uses a missing step: ${ref}.`);
    if (t.kind === "recipe" && t.recipe.type === "chain")
      out.push(...expandChain(lib, t.recipe, [...seen, recipe.id]));
    else out.push(t);
  }
  return out;
}

// ---------- edits ----------

export function upsertRecipe(lib: Library, input: unknown): { lib: Library; recipe: Recipe } {
  const recipe = RecipeSchema.parse(input);
  const others = lib.recipes.filter((r) => r.id !== recipe.id);
  if (recipe.type === "chain") expandChain({ ...lib, recipes: [...others, recipe] }, recipe);
  return { lib: { ...lib, recipes: [...others, recipe] }, recipe };
}

export function removeRecipe(lib: Library, id: string): Library {
  return {
    ...lib,
    recipes: lib.recipes
      .filter((r) => r.id !== id)
      .map((r) =>
        r.type === "chain"
          ? { ...r, body: { ...r.body, steps: r.body.steps.filter((s) => s !== id) } }
          : r,
      )
      .filter((r) => r.type !== "chain" || r.body.steps.length > 0),
    toolbars: lib.toolbars.map((t) => ({ ...t, buttons: t.buttons.filter((b) => b !== id) })),
  };
}

export function updateToolbar(lib: Library, id: string, update: (t: Toolbar) => Toolbar): Library {
  return {
    ...lib,
    toolbars: lib.toolbars.map((t) => (t.id === id ? ToolbarSchema.parse(update(t)) : t)),
  };
}

export function addButton(lib: Library, toolbarId: string, ref: string): Library {
  return updateToolbar(lib, toolbarId, (t) =>
    t.buttons.includes(ref) ? t : { ...t, buttons: [...t.buttons, ref] },
  );
}

export function moveButton(lib: Library, toolbarId: string, from: number, to: number): Library {
  return updateToolbar(lib, toolbarId, (t) => {
    const b = [...t.buttons];
    const [x] = b.splice(from, 1);
    if (x === undefined) return t;
    b.splice(Math.max(0, Math.min(to, b.length)), 0, x);
    return { ...t, buttons: b };
  });
}

export function addToolbar(lib: Library, name: string): { lib: Library; id: string } {
  const id = uniqueId(
    name,
    lib.toolbars.map((t) => t.id),
  );
  return {
    lib: { ...lib, toolbars: [...lib.toolbars, { id, name, buttons: [], match: [] }], active: id },
    id,
  };
}

export function removeToolbar(lib: Library, id: string): Library {
  if (lib.toolbars.length <= 1) return lib;
  const toolbars = lib.toolbars.filter((t) => t.id !== id);
  return { ...lib, toolbars, active: lib.active === id ? (toolbars[0]?.id ?? "") : lib.active };
}

// ---------- packs ----------

/** Everything a set of toolbars needs (recipes on them and inside their chains). */
export function exportPack(
  lib: Library,
  toolbarIds: string[],
  meta: { name: string; description?: string; author?: string },
): Pack {
  const toolbars = lib.toolbars.filter((t) => toolbarIds.includes(t.id));
  const need = new Set<string>();
  const visit = (ref: string) => {
    if (ref.startsWith(TOOL_PREFIX) || need.has(ref)) return;
    const r = lib.recipes.find((x) => x.id === ref);
    if (!r) return;
    need.add(ref);
    if (r.type === "chain") r.body.steps.forEach(visit);
  };
  for (const t of toolbars) t.buttons.forEach(visit);
  return PackSchema.parse({
    format: PACK_FORMAT,
    version: 1,
    ...meta,
    toolbars,
    recipes: lib.recipes.filter((r) => need.has(r.id)),
  });
}

export function serializePack(p: Pack): string {
  return `${JSON.stringify(p, null, 2)}\n`;
}

export class PackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackError";
  }
}

export function parsePack(text: string): Pack {
  if (text.length > 2_000_000) throw new PackError("That pack is too large (2 MB max).");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new PackError("That file isn't a toolbar pack (not JSON).");
  }
  const r = PackSchema.safeParse(raw);
  if (!r.success)
    throw new PackError(
      `That toolbar pack isn't valid: ${z.prettifyError(r.error).split("\n")[0]}`,
    );
  for (const t of r.data.toolbars)
    for (const b of t.buttons)
      if (
        b.startsWith(TOOL_PREFIX)
          ? !TOOL_BY_ID.has(b.slice(TOOL_PREFIX.length))
          : !r.data.recipes.some((x) => x.id === b)
      )
        throw new PackError(`Toolbar “${t.name}” uses a button that isn't in the pack: ${b}.`);
  return r.data;
}

export interface ImportResult {
  lib: Library;
  toolbars: string[];
  recipes: string[];
  /** Recipes in the pack that use macros or key sequences (shown before installing). */
  sensitive: Recipe[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Merge a pack into the library. Identical recipes are reused; id clashes get a new id and every
 * reference in the pack is rewritten. Imported toolbars are added (never overwrite existing ones).
 */
export function importPack(lib: Library, pack: Pack): ImportResult {
  const rename = new Map<string, string>();
  const taken = new Set(lib.recipes.map((r) => r.id));
  const added: Recipe[] = [];
  for (const r of pack.recipes) {
    const existing = lib.recipes.find((x) => x.id === r.id);
    if (existing && same(existing, r)) continue;
    const id = existing ? uniqueId(r.id, taken) : r.id;
    taken.add(id);
    if (id !== r.id) rename.set(r.id, id);
    added.push({ ...r, id });
  }
  const remap = (ref: string) => rename.get(ref) ?? ref;
  const recipes = added.map((r) =>
    r.type === "chain" ? { ...r, body: { ...r.body, steps: r.body.steps.map(remap) } } : r,
  );
  const tbTaken = new Set(lib.toolbars.map((t) => t.id));
  const toolbars = pack.toolbars.map((t) => {
    const id = uniqueId(t.id, tbTaken);
    tbTaken.add(id);
    return { ...t, id, buttons: t.buttons.map(remap) };
  });
  const next = LibrarySchema.parse({
    ...lib,
    recipes: [...lib.recipes, ...recipes],
    toolbars: [...lib.toolbars, ...toolbars],
    active: toolbars[0]?.id ?? lib.active,
  });
  return {
    lib: next,
    toolbars: toolbars.map((t) => t.name),
    recipes: recipes.map((r) => r.name),
    sensitive: recipes.filter((r) => r.type === "macro" || r.type === "keys"),
  };
}

// ---------- deep links ----------

/**
 * `smartdock://install?pack=<base64url JSON>` or `smartdock://install?url=https://…/x.sdtoolbar`.
 * Returns what to install; nothing is installed without the user confirming in the app.
 */
export function parseDeepLink(link: string): { pack: Pack } | { url: string } | null {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  if (u.protocol !== "smartdock:") return null;
  const action = (u.hostname || u.pathname.replace(/^\/+/, "")).toLowerCase();
  if (action !== "install") return null;
  const url = u.searchParams.get("url");
  if (url) {
    const target = new URL(url);
    if (target.protocol !== "https:")
      throw new PackError("Packs can only be installed from https:// links.");
    return { url: target.href };
  }
  const data = u.searchParams.get("pack");
  if (!data) return null;
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const text = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  return { pack: parsePack(text) };
}

export function packLink(p: Pack): string {
  const bytes = new TextEncoder().encode(JSON.stringify(p));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `smartdock://install?pack=${btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

// ---------- "save as button?" ----------

export interface RunRecord {
  request: string;
  status: string;
}

/**
 * §7.2: the same request applied 3+ times → offer a one-click button. Returns the request text
 * to offer, or null.
 */
export function suggestButton(
  history: readonly RunRecord[],
  lib: Library,
  latest: string,
): string | null {
  const key = normalise(latest);
  if (!key || key.length < 4 || lib.dismissedSuggestions.includes(key)) return null;
  const runs = history.filter((h) => h.status !== "undone" && normalise(h.request) === key).length;
  if (runs < 3) return null;
  const exists = lib.recipes.some((r) => r.type === "ai" && normalise(r.body.prompt) === key);
  return exists ? null : latest.trim();
}

export function dismissSuggestion(lib: Library, request: string): Library {
  return {
    ...lib,
    dismissedSuggestions: [...lib.dismissedSuggestions, normalise(request)].slice(-200),
  };
}

/** A one-click AI button from a request that keeps coming back. */
export function recipeFromRequest(lib: Library, request: string, name?: string): Recipe {
  const title = (name ?? request).trim().replace(/\s+/g, " ").slice(0, 60);
  return RecipeSchema.parse({
    id: uniqueId(
      title,
      lib.recipes.map((r) => r.id),
    ),
    name: title,
    icon: "sparkles",
    type: "ai",
    body: { prompt: request.trim() },
  });
}

// ---------- Record Steps → Recipe ----------

/** One thing the user ran while recording. */
export type RecordedStep =
  | { kind: "tool"; tool: string; args: string; label: string }
  | { kind: "recipe"; id: string; label: string }
  | { kind: "ai"; prompt: string; label: string };

/**
 * Turn a recording into a chain button on the active toolbar. Tools run with arguments and AI
 * requests become their own small recipes (the chain refers to them), plain tools and existing
 * recipes are referenced directly. One Undo still reverts the whole chain when it runs.
 */
export function chainFromRecording(
  lib: Library,
  steps: readonly RecordedStep[],
  name?: string,
): { lib: Library; recipe: Recipe } {
  if (!steps.length) throw new ChainError("Nothing was recorded.");
  if (steps.length > 20) throw new ChainError("A chain can have at most 20 steps.");
  const title = (name ?? `Recorded: ${steps.map((s) => s.label).join(" → ")}`).trim().slice(0, 60);
  const chainId = uniqueId(
    title,
    lib.recipes.map((r) => r.id),
  );
  let next = lib;
  const refs: string[] = [];
  steps.forEach((s, i) => {
    if (s.kind === "recipe") {
      refs.push(s.id);
      return;
    }
    if (s.kind === "tool" && !s.args.trim()) {
      refs.push(`${TOOL_PREFIX}${s.tool}`);
      return;
    }
    const id = uniqueId(
      `${chainId}-${i + 1}`,
      next.recipes.map((r) => r.id),
    );
    const stepName = `${title.slice(0, 40)} · ${i + 1}`;
    const input =
      s.kind === "tool"
        ? {
            id,
            name: stepName,
            icon: "wrench",
            type: "builtin",
            body: { tool: s.tool, args: s.args.trim() },
          }
        : { id, name: stepName, icon: "sparkles", type: "ai", body: { prompt: s.prompt.trim() } };
    next = upsertRecipe(next, input).lib;
    refs.push(id);
  });
  const res = upsertRecipe(next, {
    id: chainId,
    name: title,
    icon: "list-checks",
    type: "chain",
    description:
      `Recorded ${new Date().toISOString().slice(0, 10)}: ${steps.map((s) => s.label).join(" → ")}`.slice(
        0,
        300,
      ),
    body: { steps: refs, stopOnError: true },
  });
  return { lib: addButton(res.lib, res.lib.active, res.recipe.id), recipe: res.recipe };
}
