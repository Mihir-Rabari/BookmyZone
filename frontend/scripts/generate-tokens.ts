import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { generateCss } from "../src/design-system/tokens/generate";
import { tokenSource } from "../src/design-system/tokens";

const root = resolve(__dirname, "..");
const { tokensCss, tailwindThemeCss } = generateCss(tokenSource);
for (const [file, body] of [
  ["src/styles/tokens.css", tokensCss],
  ["src/styles/tailwind-theme.css", tailwindThemeCss],
] as const) {
  const target = resolve(root, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, body);
  console.log(`wrote ${file}`);
}
