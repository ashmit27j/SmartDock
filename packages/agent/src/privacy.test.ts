import { describe, expect, it } from "vitest";
import {
  assertAllowedUrl,
  defaultPrivacy,
  isLoopbackUrl,
  MASK,
  needsRedaction,
  normalisePrivacy,
  PrivacyError,
  parseColumnList,
  redactSnapshot,
} from "./privacy";
import type { Snapshot } from "./prompt";
import { buildChain, chainRefs, defaultSettings, migrateSettings, modelView } from "./settings";

const snap = (): Snapshot => ({
  workbook: "Customers.xlsx",
  activeSheet: "Sheet1",
  selection: "Sheet1!A1",
  sheets: [{ name: "Sheet1", usedRange: "A1:C9" }],
  names: [{ name: "Rate", refersTo: "=0.21" }],
  extra: { secret: "value" },
  preview: {
    sheet: "Sheet1",
    usedRange: "A1:C9",
    rowCount: 9,
    columnCount: 3,
    headerRow: 1,
    columns: [
      { column: "A", header: "Name", type: "text" },
      { column: "B", header: "Email_Address", type: "text" },
      { column: "C", header: "Amount", type: "number" },
    ],
    sampleRows: Array.from({ length: 8 }, (_, i) => [`N${i}`, `n${i}@x.com`, i * 10]),
  },
});

describe("privacy", () => {
  it("parses and normalises private column lists", () => {
    expect(parseColumnList(" Email, phone ;C\nemail")).toEqual(["Email", "phone", "C", "email"]);
    expect(normalisePrivacy({ privateColumns: ["a", "a", 3, " "] }).privateColumns).toEqual(["a"]);
    expect(normalisePrivacy(null)).toEqual(defaultPrivacy());
  });

  it("masks private columns by header (fuzzy) or letter, without touching the input", () => {
    const s = snap();
    const out = redactSnapshot(s, { ...defaultPrivacy(), privateColumns: ["email address", "C"] });
    expect(out.preview?.sampleRows[0]).toEqual(["N0", MASK, MASK]);
    expect(out.preview?.columns[1]?.type).toBe("text, private");
    expect(out.preview?.sampleRows).toHaveLength(8);
    expect(s.preview?.sampleRows[0]).toEqual(["N0", "n0@x.com", 0]);
  });

  it("schema-only keeps structure and 5 rows, drops named-range values and unknown fields", () => {
    const out = redactSnapshot(snap(), { ...defaultPrivacy(), schemaOnly: true });
    expect(out.preview?.sampleRows).toHaveLength(5);
    expect(out.preview?.columns).toHaveLength(3);
    expect(out.names).toEqual([{ name: "Rate" }]);
    expect(out.extra).toBeUndefined();
    expect(out.sheets).toEqual(snap().sheets);
  });

  it("redacts only when a cloud model is in the chain (unless applyToLocal)", () => {
    const p = { ...defaultPrivacy(), schemaOnly: true };
    const local = [{ provider: "ollama" as const, model: "qwen3:8b" }];
    const cloud = [...local, { provider: "groq" as const, model: "llama" }];
    expect(needsRedaction(p, local)).toBe(false);
    expect(needsRedaction(p, cloud)).toBe(true);
    expect(needsRedaction({ ...p, applyToLocal: true }, local)).toBe(true);
    expect(needsRedaction(defaultPrivacy(), cloud)).toBe(false);
  });

  it("modelView follows the role's chain", () => {
    const s = migrateSettings({
      ...defaultSettings(),
      privacy: { schemaOnly: true },
      fallback: [{ provider: "groq", model: "llama" }],
    });
    expect(modelView(snap(), "planner", s).preview?.sampleRows).toHaveLength(5);
    const localOnly = { ...s, fallback: [] };
    expect(modelView(snap(), "planner", localOnly).preview?.sampleRows).toHaveLength(8);
  });

  it("local-only drops cloud models from every chain and refuses remote URLs", () => {
    const s = migrateSettings({
      ...defaultSettings(),
      providers: { ollama: { baseUrl: "http://localhost:11434/v1", enabled: true } },
      roles: { planner: { provider: "openai", model: "gpt" }, composer: null, explainer: null },
      fallback: [{ provider: "ollama", model: "qwen3:8b" }],
      privacy: { localOnly: true },
    });
    expect(chainRefs("planner", s)).toEqual([{ provider: "ollama", model: "qwen3:8b" }]);
    expect(isLoopbackUrl("http://127.0.0.1:8080/v1")).toBe(true);
    expect(isLoopbackUrl("https://api.openai.com/v1")).toBe(false);
    expect(() => assertAllowedUrl(s.privacy, "https://api.openai.com/v1")).toThrow(PrivacyError);
    expect(() => assertAllowedUrl(s.privacy, "http://localhost:11434/v1/models")).not.toThrow();
  });

  it("local-only with no local model explains why", () => {
    const s = migrateSettings({
      ...defaultSettings(),
      roles: { planner: { provider: "openai", model: "gpt" }, composer: null, explainer: null },
      privacy: { localOnly: true },
    });
    expect(() => buildChain("planner", s, { makeFetch: () => fetch, ledger: [] })).toThrow(
      /Local-only/,
    );
  });
});
