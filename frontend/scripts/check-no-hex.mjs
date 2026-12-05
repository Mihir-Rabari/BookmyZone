// Fails when a raw hex color appears outside the token source and generated CSS.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Run from the frontend directory (npm scripts and vitest both do).
const root = process.cwd();
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;
const EXT = /\.(ts|tsx|css|mjs|js|jsx)$/;
const ALLOWED = [
  ["src", "design-system", "tokens"].join(sep) + sep,
  join("src", "styles", "tokens.css"),
  join("src", "styles", "tailwind-theme.css"),
];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (EXT.test(name)) yield p;
  }
}

export function findHexViolations() {
  const out = [];
  for (const file of walk(join(root, "src"))) {
    const rel = relative(root, file);
    if (ALLOWED.some((a) => rel.startsWith(a))) continue;
    const text = readFileSync(file, "utf8");
    text.split("\n").forEach((line, i) => {
      if (HEX.test(line)) out.push(`${rel}:${i + 1}: ${line.trim()}`);
      HEX.lastIndex = 0;
    });
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const v = findHexViolations();
  if (v.length) {
    console.error("Raw hex colors outside src/design-system/tokens:\n" + v.join("\n"));
    process.exit(1);
  }
  console.log("check-no-hex: ok");
}
