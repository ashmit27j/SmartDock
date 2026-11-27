import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_BY_ID } from "@smartdock/commands";
import {
  type Pack,
  packLink,
  parsePack,
  STARTER_PACKS,
  slug,
  TOOL_PREFIX,
} from "@smartdock/recipes";

export interface GalleryPack {
  slug: string;
  pack: Pack;
  source: "starter" | "community";
  /** `smartdock://install?pack=…` — opens the app, which asks before installing. */
  link: string;
  /** Button labels in toolbar order. */
  buttons: string[];
  /** Uses macros or key sequences (shown as a warning). */
  sensitive: boolean;
}

const DIR = join(process.cwd(), "gallery");

function label(pack: Pack, ref: string): string {
  if (ref.startsWith(TOOL_PREFIX))
    return TOOL_BY_ID.get(ref.slice(TOOL_PREFIX.length))?.name ?? ref;
  return pack.recipes.find((r) => r.id === ref)?.name ?? ref;
}

function entry(pack: Pack, source: GalleryPack["source"], s = slug(pack.name)): GalleryPack {
  // Every tool a pack points at must exist, or the build fails here instead of in the app.
  for (const tb of pack.toolbars)
    for (const ref of tb.buttons)
      if (ref.startsWith(TOOL_PREFIX) && !TOOL_BY_ID.has(ref.slice(TOOL_PREFIX.length)))
        throw new Error(`Gallery pack "${pack.name}": unknown tool ${ref}`);
  return {
    slug: s,
    pack,
    source,
    link: packLink(pack),
    buttons: pack.toolbars.flatMap((t) => t.buttons.map((b) => label(pack, b))),
    sensitive: pack.recipes.some((r) => r.type === "macro" || r.type === "keys"),
  };
}

/** Starter packs (shipped in the app) + community packs from apps/website/gallery. */
export function galleryPacks(): GalleryPack[] {
  const community = readdirSync(DIR)
    .filter((f) => f.endsWith(".sdtoolbar"))
    .sort()
    .map((f) => {
      try {
        return entry(
          parsePack(readFileSync(join(DIR, f), "utf8")),
          "community",
          f.replace(/\.sdtoolbar$/, ""),
        );
      } catch (e) {
        throw new Error(`gallery/${f}: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  const starters = STARTER_PACKS.map((p) => entry(p, "starter", `starter-${slug(p.name)}`));
  return [...starters, ...community];
}

export function galleryPack(s: string): GalleryPack | undefined {
  return galleryPacks().find((p) => p.slug === s);
}
