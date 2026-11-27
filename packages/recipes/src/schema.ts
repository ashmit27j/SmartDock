/**
 * Recipe & toolbar schema (§7.2, §11): `{id, name, icon, aliases[], voiceAliases[],
 * type: builtin|ai|macro|keys|chain, params[], body, version}`. Toolbars hold button refs:
 * "tool:<builtin id>" for Tool Library tools, or a recipe id. Packs (.aetoolbar) carry toolbars
 * plus the recipes they use, so an export imports cleanly on another PC.
 */
import { z } from "zod";

export const ID = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-]*$/, "lower-case letters, digits and dashes");

const alias = z.string().trim().min(1).max(60);

export const ParamSchema = z.object({
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  label: z.string().max(60).optional(),
  /** "selection": filled from the current selection; "ask": asked inline when missing. */
  source: z.enum(["selection", "ask"]).default("ask"),
  default: z.string().max(200).optional(),
});

const base = {
  id: ID,
  name: z.string().trim().min(1).max(60),
  icon: z.string().max(40).default("sparkles"),
  description: z.string().max(300).optional(),
  /** Typed command names ("/dedupe-emails" or "dedupe emails"). */
  aliases: z.array(alias).max(10).default([]),
  /** Phrases that trigger it from push-to-talk. */
  voiceAliases: z.array(alias).max(10).default([]),
  params: z.array(ParamSchema).max(10).default([]),
  hotkey: z.string().max(40).optional(),
  version: z.literal(1).default(1),
};

export const RecipeSchema = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("builtin"),
    /** A Tool Library command, e.g. "dedupe by email" or "format currency {column}". */
    body: z.object({ tool: z.string().min(1), args: z.string().max(500).default("") }),
  }),
  z.object({
    ...base,
    type: z.literal("ai"),
    /** Prompt template with {variables}. */
    body: z.object({ prompt: z.string().trim().min(1).max(4000) }),
  }),
  z.object({
    ...base,
    type: z.literal("macro"),
    /** A macro in an open workbook / Personal.xlsb, or VBA code stored with the recipe. */
    body: z
      .object({ macro: z.string().max(300).optional(), code: z.string().max(50_000).optional() })
      .refine((b) => !!b.macro !== !!b.code, "give either macro or code"),
  }),
  z.object({
    ...base,
    type: z.literal("keys"),
    /** Excel keyboard shortcut or ribbon accelerators, e.g. "Alt,H,O,I" or "Ctrl+Shift+L". */
    body: z.object({ keys: z.string().trim().min(1).max(200) }),
  }),
  z.object({
    ...base,
    type: z.literal("chain"),
    body: z.object({
      /** Button refs run in order: "tool:<id>" or recipe ids. */
      steps: z.array(z.string().min(1)).min(1).max(20),
      stopOnError: z.boolean().default(true),
    }),
  }),
]);

export type Recipe = z.infer<typeof RecipeSchema>;
export type RecipeType = Recipe["type"];
export type RecipeInput = z.input<typeof RecipeSchema>;

export const ToolbarSchema = z.object({
  id: ID,
  name: z.string().trim().min(1).max(40),
  /** Button refs: "tool:<builtin id>" or a recipe id. */
  buttons: z.array(z.string().min(1)).max(24).default([]),
  /** Workbook filename patterns (e.g. "*budget*.xlsx") that select this toolbar automatically. */
  match: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
});
export type Toolbar = z.infer<typeof ToolbarSchema>;

export const LibrarySchema = z.object({
  version: z.literal(1).default(1),
  recipes: z.array(RecipeSchema).max(500).default([]),
  toolbars: z.array(ToolbarSchema).min(1).max(30),
  active: z.string(),
  /** Requests already offered as buttons (don't ask twice). */
  dismissedSuggestions: z.array(z.string()).max(200).default([]),
});
export type Library = z.infer<typeof LibrarySchema>;

export const PACK_FORMAT = "autoexcel-toolbar";

export const PackSchema = z.object({
  format: z.literal(PACK_FORMAT),
  version: z.literal(1),
  name: z.string().trim().min(1).max(60),
  description: z.string().max(500).optional(),
  author: z.string().max(60).optional(),
  toolbars: z.array(ToolbarSchema).min(1).max(30),
  recipes: z.array(RecipeSchema).max(500).default([]),
});
export type Pack = z.infer<typeof PackSchema>;

export const TOOL_PREFIX = "tool:";
