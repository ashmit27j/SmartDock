import { describe, expect, it } from "vitest";
import { extractVba, lintVba, MacroError } from "./macro";

describe("macro writer", () => {
  it("extracts VBA from a fenced reply and finds the entry Sub", () => {
    const d = extractVba(
      'Here you go:\n```vba\nOption Explicit\n\nPublic Sub ColourOverdue()\n  Range("A1").Value = 1\nEnd Sub\n```\nEnjoy!',
    );
    expect(d.entry).toBe("ColourOverdue");
    expect(d.code.startsWith("Option Explicit")).toBe(true);
    expect(d.code.endsWith("End Sub")).toBe(true);
    expect(d.warnings).toEqual([]);
  });

  it("flags risky calls in plain words", () => {
    expect(lintVba('Shell "cmd /c del *"')).toContain("This macro starts other programs.");
    expect(lintVba(String.raw`Kill "C:x.txt"`)).toContain("This macro deletes files.");
    expect(lintVba("ws.Rows(3).EntireRow.Delete")).toContain("This macro deletes cells or sheets.");
  });

  it("rejects replies without a runnable Sub", () => {
    expect(() => extractVba("I can't do that.")).toThrow(MacroError);
    expect(() => extractVba("Function F(x)\nF = x\nEnd Function")).toThrow(/no Sub/);
  });
});
