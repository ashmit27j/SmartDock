import { describe, expect, it } from "vitest";
import { cn } from "./cn";
import { isTheme, resolveTheme } from "./theme";

describe("theme helpers", () => {
  it("accepts only known themes", () => {
    expect(isTheme("dark")).toBe(true);
    expect(isTheme("light")).toBe(true);
    expect(isTheme("system")).toBe(false);
    expect(isTheme(null)).toBe(false);
  });

  it("prefers a stored theme over the fallback", () => {
    expect(resolveTheme("dark", "light")).toBe("dark");
    expect(resolveTheme("light", "dark")).toBe("light");
  });

  it("uses the fallback when nothing valid is stored", () => {
    expect(resolveTheme(null, "dark")).toBe("dark");
    expect(resolveTheme("purple", "light")).toBe("light");
  });
});

describe("cn", () => {
  it("joins truthy classes", () => {
    expect(cn("a", false, undefined, "b", null, "")).toBe("a b");
  });
});
