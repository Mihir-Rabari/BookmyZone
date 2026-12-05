/**
 * Generates typed API definitions from the backend OpenAPI document.
 *
 * Locating the spec (read-only access to the backend repo):
 *   1. BMZ_OPENAPI_PATH env var, or
 *   2. a line "OpenAPI: <path>" in ../../bmz-backend/IMPLEMENTATION_PROGRESS.md
 * When no spec is published yet this prints a notice and exits 0 (use --require to fail).
 * Output: src/lib/api/generated/schema.d.ts (committed). The hand-typed zod schemas in
 * src/lib/api/schemas.ts stay authoritative at runtime until the switch is made;
 * src/lib/api/contract.test.ts checks every client endpoint against the spec when present.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { locateSpec } from "./locate-spec";
import { dirname, resolve } from "node:path";

const root = resolve(__dirname, "..");
const require_ = process.argv.includes("--require");

function main() {
  const spec = locateSpec();
  if (!spec) {
    console.log("api:generate: no OpenAPI document published yet; nothing generated.");
    process.exit(require_ ? 1 : 0);
  }
  const out = resolve(root, "src/lib/api/generated/schema.d.ts");
  mkdirSync(dirname(out), { recursive: true });
  // openapi-typescript is run through npx (its peer range does not cover TypeScript 6 yet).
  execFileSync("npx", ["--yes", "openapi-typescript", spec, "-o", out], { stdio: "inherit" });
  writeFileSync(out, `/* GENERATED from ${spec} by npm run api:generate. DO NOT EDIT. */\n${readFileSync(out, "utf8")}`);
  console.log(`api:generate: wrote ${out}`);
}

main();
