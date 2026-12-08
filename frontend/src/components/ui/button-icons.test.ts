import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Guard: every text <Button> in app code carries a left icon (`icon="..."`), or explicitly opts
 * out with `iconless`. Link-style buttons (variant="link") and icon-only buttons (size="icon", or
 * children that are only <Icon/>) are exempt. Fix a failure by adding an icon, not by weakening this.
 */
const SRC = join(__dirname, "..", "..");
const SKIP_DIRS = new Set(["__tests__", "dev"]);
/** The primitive itself renders the <button> element. */
const PRIMITIVE = join(SRC, "components", "ui", "button.tsx");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : sourceFiles(p);
    return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [p] : [];
  });
}

function scan(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    ts.forEachChild(n, visit);
    // Links styled as buttons (className={buttonVariants(...)}) need a leading <Icon /> child.
    const cls = ts.isJsxElement(n)
      ? n.openingElement.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === "className")?.getText() ?? ""
      : "";
    if (ts.isJsxElement(n) && cls.includes("buttonVariants(")) {
      if (/link/.test(cls.split("buttonVariants(")[1] ?? "")) return;
      const first = n.children.find((c) => !(ts.isJsxText(c) && c.getText().trim() === ""));
      if (!(first && ts.isJsxSelfClosingElement(first) && first.tagName.getText() === "Icon")) {
        found.push(`${relative(SRC, file).split(sep).join("/")}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      }
      return;
    }
    let opening: ts.JsxOpeningLikeElement;
    let children: readonly ts.JsxChild[] = [];
    if (ts.isJsxElement(n) && n.openingElement.tagName.getText() === "Button") {
      opening = n.openingElement;
      children = n.children;
    } else if (ts.isJsxSelfClosingElement(n) && n.tagName.getText() === "Button") {
      opening = n;
    } else return;
    const attrs = new Map<string, ts.JsxAttribute>();
    for (const a of opening.attributes.properties) if (ts.isJsxAttribute(a)) attrs.set(a.name.getText(), a);
    if (attrs.has("icon") || attrs.has("iconless")) return;
    if (/link/.test(attrs.get("variant")?.initializer?.getText() ?? "")) return;
    if (/"icon"/.test(attrs.get("size")?.initializer?.getText() ?? "")) return;
    const hasVisibleChild = children.some((c) => {
      if (ts.isJsxText(c)) return c.getText().trim().length > 0;
      if (ts.isJsxSelfClosingElement(c) && c.tagName.getText() === "Icon") return false;
      return true;
    });
    if (!hasVisibleChild) return;
    const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
    found.push(`${relative(SRC, file).split(sep).join("/")}:${line + 1}`);
  };
  visit(sf);
  return found;
}

const offenders = (file: string) => scan(file, readFileSync(file, "utf8"));

describe("Button icon rule", () => {
  it("every text button has an icon (or iconless / link / icon-only)", () => {
    const all = sourceFiles(SRC).filter((f) => f !== PRIMITIVE).flatMap(offenders);
    expect(all, `Buttons with a visible label need icon="..." (see components/ui/button.tsx):\n${all.join("\n")}`).toEqual([]);
  });

  it("the scanner flags a bare text button and accepts the allowed forms", () => {
    const bad = scan("x.tsx", "const a = <Button>Save</Button>;");
    expect(bad).toHaveLength(1);
    const ok = scan(
      "x.tsx",
      `const a = <><Button icon="save">Save</Button><Button iconless>Cash</Button><Button variant="link">View</Button><Button size="icon" aria-label="Add"><Icon name="add" /></Button></>;`,
    );
    expect(ok).toEqual([]);
    expect(scan("x.tsx", "const a = <Link href=\"/x\" className={buttonVariants()}>Go</Link>;")).toHaveLength(1);
    expect(scan("x.tsx", "const a = <Link href=\"/x\" className={buttonVariants()}><Icon name=\"add\" /> Go</Link>;")).toEqual([]);
  });
});
