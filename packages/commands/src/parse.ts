/**
 * One-word command grammar (§7.3): `<command> [target] [args]`, e.g. `dedupe by email`,
 * `freeze headers`, `sort by date desc`, `top 10 amount`. A local parser handles these; anything
 * it can't fully account for falls through to the AI, so "sort by date then colour overdue rows"
 * is never half-done by a button.
 */
import type { Snapshot } from "@smartdock/agent";
import { matchColumn } from "./target";
import { BUILTIN_TOOLS, type BuiltinTool, type ToolArgs } from "./tools";

export interface ParsedCommand {
  tool: BuiltinTool;
  args: ToolArgs;
  /** The alias that matched. */
  alias: string;
  /** Typed with a leading "/" (show errors instead of falling through to the AI). */
  explicit: boolean;
}

const FILLER = new Set([
  "the",
  "a",
  "an",
  "by",
  "on",
  "in",
  "of",
  "for",
  "to",
  "and",
  "then",
  "column",
  "columns",
  "col",
  "cols",
  "values",
  "all",
  "my",
  "this",
  "these",
  "selection",
  "selected",
  "cells",
  "rows",
  "data",
  "please",
  "now",
  "here",
  "it",
  "sheet",
]);

const ORDER: Record<string, "asc" | "desc"> = {
  asc: "asc",
  ascending: "asc",
  "a-z": "asc",
  "a to z": "asc",
  oldest: "asc",
  smallest: "asc",
  lowest: "asc",
  desc: "desc",
  descending: "desc",
  "z-a": "desc",
  "z to a": "desc",
  newest: "desc",
  latest: "desc",
  largest: "desc",
  biggest: "desc",
  highest: "desc",
};

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twenty: 20,
  fifty: 50,
  hundred: 100,
};

export function normalise(text: string): string {
  return text
    .trim()
    .replace(/^\//, "")
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** Aliases sorted longest first, so "remove blank rows" wins over "remove". */
function aliasIndex(tools: readonly BuiltinTool[]): { alias: string; tool: BuiltinTool }[] {
  return tools
    .flatMap((tool) => tool.aliases.map((alias) => ({ alias: alias.toLowerCase(), tool })))
    .sort((a, b) => b.alias.length - a.alias.length);
}

const INDEX = new WeakMap<readonly BuiltinTool[], { alias: string; tool: BuiltinTool }[]>();

/**
 * Parse the words after a command. Returns null when words are left over that the tool can't
 * take (the request is more than this command: let the AI have it).
 */
export function parseArgs(raw: string, tool: BuiltinTool, snap?: Snapshot): ToolArgs | null {
  const accepts = tool.accepts ?? {};
  const args: ToolArgs = { columns: [], raw: raw.trim() };
  if (!raw.trim()) return args;
  if (accepts.text && !accepts.columns && !accepts.order && !accepts.number) return args;

  const words = raw
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[,;"'“”]+|[,;"'“”]+$/g, ""))
    .filter(Boolean);
  const leftover: string[] = [];
  for (let i = 0; i < words.length; ) {
    const w = (words[i] as string).toLowerCase();
    // Order: one or three words ("a to z").
    const three = words
      .slice(i, i + 3)
      .join(" ")
      .toLowerCase();
    if (accepts.order && ORDER[three]) {
      args.order = ORDER[three];
      i += 3;
      continue;
    }
    if (accepts.order && ORDER[w]) {
      args.order = ORDER[w];
      i++;
      continue;
    }
    const n = /^\d+%?$/.test(w) ? Number.parseInt(w, 10) : NUMBER_WORDS[w];
    if (accepts.number && n !== undefined && args.number === undefined) {
      args.number = n;
      i++;
      continue;
    }
    // Column names: longest phrase first (headers can be several words).
    let matched = false;
    if (accepts.columns && snap && args.columns.length < accepts.columns) {
      for (let len = Math.min(4, words.length - i); len >= 1; len--) {
        const phrase = words.slice(i, i + len).join(" ");
        if (len === 1 && FILLER.has(w)) break;
        const col = matchColumn(phrase, snap);
        if (col) {
          if (!args.columns.includes(col)) args.columns.push(col);
          i += len;
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;
    if (!FILLER.has(w)) leftover.push(words[i] as string);
    i++;
  }
  if (leftover.length && !accepts.text) return null;
  return args;
}

/**
 * Match typed or spoken text against the built-in tools. Null when it isn't a command (the AI
 * takes it). With a leading "/", unknown commands also return null and the caller says so.
 */
export function parseCommand(
  text: string,
  snap?: Snapshot,
  tools: readonly BuiltinTool[] = BUILTIN_TOOLS,
): ParsedCommand | null {
  const explicit = text.trim().startsWith("/");
  const t = normalise(text);
  if (!t) return null;
  let index = INDEX.get(tools);
  if (!index) {
    index = aliasIndex(tools);
    INDEX.set(tools, index);
  }
  for (const { alias, tool } of index) {
    if (t !== alias && !t.startsWith(`${alias} `)) continue;
    // Keep the original casing for free text (file paths, replace strings, dropdown items).
    const original = text
      .trim()
      .replace(/^\//, "")
      .replace(/[.!?]+$/, "");
    const rest = original.slice(alias.length).trim();
    const args = parseArgs(rest, tool, snap);
    if (!args) continue;
    // Bare AI tools ("highlight", "formula") with nothing after them are not commands.
    if (tool.action.kind === "ai" && !args.raw && !explicit && tool.accepts?.text) continue;
    return { tool, args: { ...args, alias }, alias, explicit };
  }
  return null;
}

/** Fuzzy search for the command palette: name, aliases and description. */
export function searchTools(
  query: string,
  tools: readonly BuiltinTool[] = BUILTIN_TOOLS,
  limit = 8,
): BuiltinTool[] {
  const q = normalise(query);
  if (!q) return tools.slice(0, limit);
  const words = q.split(" ");
  const scored = tools
    .map((tool) => {
      const hay = [tool.name, ...tool.aliases, tool.description].join(" ").toLowerCase();
      let score = 0;
      if (tool.aliases.some((a) => a.startsWith(q))) score += 10;
      if (tool.name.toLowerCase().startsWith(q)) score += 8;
      for (const w of words) if (hay.includes(w)) score += 2;
      return { tool, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.tool);
}
