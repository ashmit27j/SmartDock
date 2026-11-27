import { describe, expect, it } from "vitest";
import {
  addButton,
  bindVars,
  ChainError,
  defaultLibrary,
  dismissSuggestion,
  expandChain,
  exportPack,
  fillTemplate,
  findInvocation,
  globMatch,
  importPack,
  type Library,
  moveButton,
  PackError,
  packLink,
  parseDeepLink,
  parseKeySequence,
  parsePack,
  type Recipe,
  removeRecipe,
  resolveButton,
  STARTER_PACKS,
  serializePack,
  suggestButton,
  toolbarFor,
  upsertRecipe,
} from "./index";

function libWith(...recipes: unknown[]): Library {
  let lib = defaultLibrary();
  for (const r of recipes) lib = upsertRecipe(lib, r).lib;
  return lib;
}

const highlight = {
  id: "highlight-above",
  name: "Highlight above",
  type: "ai",
  aliases: ["above"],
  voiceAliases: ["highlight big ones"],
  body: { prompt: "Highlight values in {column} above {threshold}" },
};

/** The Phase 4 acceptance chain: three steps built from the UI. */
const tidy = {
  id: "tidy-up",
  name: "Tidy up",
  type: "chain",
  aliases: ["tidy"],
  voiceAliases: ["tidy up the sheet"],
  body: { steps: ["tool:trim", "tool:text-to-number", "tool:autofit"] },
};

describe("starter packs", () => {
  it("are valid packs whose buttons all resolve", () => {
    expect(STARTER_PACKS.map((p) => p.name)).toEqual([
      "General",
      "Finance",
      "Data Cleaning",
      "Sales Ops",
    ]);
    for (const p of STARTER_PACKS) {
      const again = parsePack(serializePack(p));
      expect(again).toEqual(p);
      const lib = importPack(defaultLibrary(), p).lib;
      for (const t of lib.toolbars)
        for (const b of t.buttons) expect(resolveButton(lib, b), b).not.toBeNull();
    }
  });
});

describe("invocation", () => {
  const lib = libWith(highlight, tidy);

  it("runs a chain by /name, typed alias and voice alias", () => {
    expect(findInvocation("/tidy-up", lib)?.target.ref).toBe("tidy-up");
    expect(findInvocation("tidy", lib)?.target.ref).toBe("tidy-up");
    expect(findInvocation("Tidy up the sheet.", lib, "voice")?.target.ref).toBe("tidy-up");
    expect(findInvocation("um tidy up the sheet please", lib, "voice")?.target.ref).toBe("tidy-up");
  });

  it("doesn't hijack longer sentences", () => {
    expect(findInvocation("tidy the second sheet and email it", lib)).toBeNull();
    expect(findInvocation("tidy up the sheet and the next one", lib, "voice")).toBeNull();
  });

  it("passes words after a slash command as variables", () => {
    const inv = findInvocation("/above Amount 1000", lib);
    expect(inv?.target.ref).toBe("highlight-above");
    expect(inv?.rest).toBe("Amount 1000");
    const r = (inv?.target as { recipe: Recipe }).recipe;
    const { values, missing } = bindVars(r, { positional: inv?.rest.split(" ") });
    expect(missing).toEqual([]);
    expect(fillTemplate((r as Extract<Recipe, { type: "ai" }>).body.prompt, values)).toBe(
      "Highlight values in Amount above 1000",
    );
    expect(bindVars(r, {}).missing).toEqual(["column", "threshold"]);
  });
});

describe("chains", () => {
  it("expand nested chains and refuse cycles", () => {
    let lib = libWith(tidy);
    lib = upsertRecipe(lib, {
      id: "outer",
      name: "Outer",
      type: "chain",
      body: { steps: ["tidy-up", "tool:freeze"] },
    }).lib;
    const outer = lib.recipes.find((r) => r.id === "outer") as Recipe;
    expect(expandChain(lib, outer).map((t) => t.ref)).toEqual([
      "tool:trim",
      "tool:text-to-number",
      "tool:autofit",
      "tool:freeze",
    ]);
    expect(() =>
      upsertRecipe(lib, {
        id: "tidy-up",
        name: "Tidy up",
        type: "chain",
        body: { steps: ["outer"] },
      }),
    ).toThrow(ChainError);
  });

  it("removing a recipe drops it from toolbars and chains", () => {
    let lib = libWith(highlight, tidy);
    lib = addButton(lib, lib.active, "highlight-above");
    lib = upsertRecipe(lib, {
      id: "c2",
      name: "C2",
      type: "chain",
      body: { steps: ["highlight-above", "tool:trim"] },
    }).lib;
    lib = removeRecipe(lib, "highlight-above");
    expect(lib.toolbars[0]?.buttons).not.toContain("highlight-above");
    expect(
      (lib.recipes.find((r) => r.id === "c2") as Extract<Recipe, { type: "chain" }>).body.steps,
    ).toEqual(["tool:trim"]);
  });
});

describe("toolbars", () => {
  it("reorder buttons", () => {
    const lib = defaultLibrary();
    const moved = moveButton(lib, lib.active, 0, 2);
    expect(moved.toolbars[0]?.buttons.slice(0, 3)).toEqual([
      "tool:freeze",
      "tool:table",
      "tool:dedupe",
    ]);
  });

  it("pick a toolbar per workbook by filename pattern", () => {
    const lib = importPack(defaultLibrary(), STARTER_PACKS[1]!).lib;
    expect(toolbarFor(lib, "2026 Budget v3.xlsx").name).toBe("Finance");
    expect(toolbarFor({ ...lib, active: "general" }, "notes.xlsx").name).toBe("General");
    expect(globMatch("*.csv", "Export.CSV")).toBe(true);
    expect(globMatch("q?.xlsx", "q12.xlsx")).toBe(false);
  });
});

describe("packs", () => {
  it("export → import on a clean profile reproduces the chain", () => {
    let lib = libWith(tidy);
    lib = addButton(lib, lib.active, "tidy-up");
    const pack = exportPack(lib, [lib.active], { name: "Mine" });
    expect(pack.recipes.map((r) => r.id)).toEqual(["tidy-up"]);

    const clean = {
      ...defaultLibrary(),
      toolbars: [{ id: "x", name: "X", buttons: [], match: [] }],
      active: "x",
    };
    const res = importPack(clean, parsePack(serializePack(pack)));
    const tb = res.lib.toolbars.find((t) => t.name === "General");
    expect(tb?.buttons).toContain("tidy-up");
    const chain = res.lib.recipes.find((r) => r.id === "tidy-up") as Recipe;
    expect(expandChain(res.lib, chain)).toHaveLength(3);
  });

  it("renames clashing recipes and rewrites references", () => {
    let lib = libWith({ ...tidy, name: "My own tidy", body: { steps: ["tool:freeze"] } });
    const pack = exportPack(addButton(libWith(tidy), "general", "tidy-up"), ["general"], {
      name: "P",
    });
    const res = importPack(lib, pack);
    lib = res.lib;
    expect(lib.recipes.map((r) => r.id).sort()).toEqual(["tidy-up", "tidy-up-2"]);
    const imported = lib.toolbars.at(-1);
    expect(imported?.buttons).toContain("tidy-up-2");
    expect(imported?.id).toBe("general-2");
  });

  it("rejects broken packs and reports macro/keys recipes before install", () => {
    expect(() => parsePack("nope")).toThrow(PackError);
    expect(() =>
      parsePack(
        JSON.stringify({
          format: "smartdock-toolbar",
          version: 1,
          name: "x",
          toolbars: [{ id: "a", name: "A", buttons: ["missing"] }],
        }),
      ),
    ).toThrow(/isn't in the pack/);
    const macroPack = {
      format: "smartdock-toolbar",
      version: 1,
      name: "M",
      toolbars: [{ id: "m", name: "M", buttons: ["m1"] }],
      recipes: [{ id: "m1", name: "Macro", type: "macro", body: { code: "Sub A()\nEnd Sub" } }],
    };
    expect(
      importPack(defaultLibrary(), parsePack(JSON.stringify(macroPack))).sensitive,
    ).toHaveLength(1);
  });

  it("deep links round-trip and only allow https URLs", () => {
    const pack = STARTER_PACKS[2]!;
    const link = packLink(pack);
    expect(link.startsWith("smartdock://install?pack=")).toBe(true);
    expect(parseDeepLink(link)).toEqual({ pack });
    expect(parseDeepLink("smartdock://install?url=https://example.com/a.sdtoolbar")).toEqual({
      url: "https://example.com/a.sdtoolbar",
    });
    expect(() => parseDeepLink("smartdock://install?url=http://example.com/a")).toThrow(PackError);
    expect(parseDeepLink("https://example.com")).toBeNull();
  });
});

describe("save-as-button suggestions", () => {
  const h = (request: string, status = "applied") => ({ request, status });

  it("offer after the third run, once", () => {
    const lib = defaultLibrary();
    const hist = [h("Bold the totals row"), h("bold the totals row."), h("Bold the totals row")];
    expect(suggestButton(hist.slice(0, 2), lib, "Bold the totals row")).toBeNull();
    expect(suggestButton(hist, lib, "Bold the totals row")).toBe("Bold the totals row");
    expect(
      suggestButton(hist, dismissSuggestion(lib, "Bold the totals row"), "Bold the totals row"),
    ).toBeNull();
    expect(
      suggestButton(
        [...hist.slice(0, 2), h("Bold the totals row", "undone")],
        lib,
        "Bold the totals row",
      ),
    ).toBeNull();
  });
});

describe("key sequences", () => {
  it("parse accelerators and chords", () => {
    expect(parseKeySequence("Alt,H,O,I")).toHaveLength(4);
    expect(parseKeySequence("Ctrl+Shift+L")).toEqual([
      { ctrl: true, shift: true, alt: false, win: false, key: "L" },
    ]);
    expect(parseKeySequence("F2 then Enter").map((c) => c.key)).toEqual(["F2", "Enter"]);
    expect(() => parseKeySequence("Ctrl+Banana")).toThrow(/Unknown key/);
    expect(() => parseKeySequence("Win+L")).toThrow(/locks/);
  });
});

describe("record steps → chain", () => {
  it("turns a recording into a chain button with step recipes", async () => {
    const { chainFromRecording, defaultLibrary, expandChain } = await import("./index");
    const lib = defaultLibrary();
    const { lib: next, recipe } = chainFromRecording(
      lib,
      [
        { kind: "tool", tool: "trim", args: "", label: "Trim" },
        { kind: "tool", tool: "dedupe", args: "by email", label: "dedupe by email" },
        { kind: "ai", prompt: "highlight overdue invoices in red", label: "highlight overdue" },
      ],
      "Month-end clean",
    );
    expect(recipe.type).toBe("chain");
    expect(recipe.name).toBe("Month-end clean");
    const steps = expandChain(next, recipe);
    expect(steps).toHaveLength(3);
    expect(steps[0]?.kind).toBe("tool");
    expect(steps[1]?.kind === "recipe" && steps[1].recipe.type).toBe("builtin");
    expect(steps[2]?.kind === "recipe" && steps[2].recipe.type).toBe("ai");
    expect(next.toolbars.find((t) => t.id === next.active)?.buttons).toContain(recipe.id);
  });

  it("refuses an empty recording", async () => {
    const { chainFromRecording, defaultLibrary } = await import("./index");
    expect(() => chainFromRecording(defaultLibrary(), [])).toThrow(/Nothing was recorded/);
  });
});
