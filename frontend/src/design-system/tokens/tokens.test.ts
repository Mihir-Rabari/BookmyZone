import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { tokenSource } from "./index";
import { generateCss } from "./generate";
import { cssName, parseRef, refToVar, resolvePrimitive, validateTokens } from "./resolve";
import type { TokenSource } from "./types";

const base: TokenSource = {
  version: "t",
  verified: [],
  primitives: { "color.a": "#111111", "color.b": "#222222" },
  semantic: { fg: { light: "{color.a}", dark: "{color.b}" } },
  components: { "button.bg": "{fg}", "button.pad": "4px" },
};

describe("token resolution", () => {
  it("parses references", () => {
    expect(parseRef("{color.a}")).toBe("color.a");
    expect(parseRef("#fff")).toBeNull();
  });
  it("resolves primitives and semantic references to CSS variables", () => {
    expect(resolvePrimitive("color.a", base)).toBe("#111111");
    expect(refToVar("color.a", base)).toBe("var(--p-color-a)");
    expect(refToVar("fg", base)).toBe("var(--c-fg)");
    expect(refToVar("nope", base)).toBeNull();
    expect(cssName("cmp", "button.height.md")).toBe("--cmp-button-height-md");
  });
  it("accepts the real token source", () => {
    expect(validateTokens(tokenSource)).toEqual([]);
  });
  it("detects a missing reference in the semantic layer", () => {
    const bad = { ...base, semantic: { fg: { light: "{color.zzz}", dark: "{color.b}" } } };
    expect(validateTokens(bad)).toContainEqual(expect.objectContaining({ kind: "missing-reference", key: "fg.light", detail: "color.zzz" }));
  });
  it("detects a missing reference in the component layer", () => {
    const bad = { ...base, components: { "button.bg": "{missing}" } };
    expect(validateTokens(bad).map((i) => i.kind)).toContain("missing-reference");
  });
  it("rejects raw literals in the semantic layer", () => {
    const bad = { ...base, semantic: { fg: { light: "#fff", dark: "{color.b}" } } };
    expect(validateTokens(bad).map((i) => i.kind)).toContain("literal-in-semantic");
  });
  it("refuses to generate CSS from invalid tokens", () => {
    const bad = { ...base, semantic: { fg: { light: "{color.zzz}", dark: "{color.b}" } } };
    expect(() => generateCss(bad)).toThrow(/missing-reference/);
  });
});

describe("generated CSS", () => {
  it("defines light and dark values per semantic role", () => {
    const { tokensCss } = generateCss(base);
    expect(tokensCss).toMatch(/:root \{[\s\S]*--c-fg: var\(--p-color-a\);/);
    expect(tokensCss).toMatch(/\.dark \{[\s\S]*--c-fg: var\(--p-color-b\);/);
    expect(tokensCss).toContain("--cmp-button-bg: var(--c-fg);");
  });
  it("uses the verified brand accents", () => {
    expect(tokenSource.primitives["color.brand.light"]).toBe("#00C853");
    expect(tokenSource.primitives["color.brand.dark"]).toBe("#00FF6E");
    expect(tokenSource.semantic.primary).toEqual({ light: "{color.brand.light}", dark: "{color.brand.dark}" });
    expect(tokenSource.verified).toEqual(["color.brand.light", "color.brand.dark"]);
  });
  it("committed generated files match the token source (run `npm run tokens`)", () => {
    const { tokensCss, tailwindThemeCss } = generateCss(tokenSource);
    const root = resolve(__dirname, "../../..");
    expect(readFileSync(resolve(root, "src/styles/tokens.css"), "utf8")).toBe(tokensCss);
    expect(readFileSync(resolve(root, "src/styles/tailwind-theme.css"), "utf8")).toBe(tailwindThemeCss);
  });
});
