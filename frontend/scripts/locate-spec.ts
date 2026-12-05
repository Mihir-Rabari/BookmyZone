import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = resolve(__dirname, "..");

export function locateSpec(): string | null {
  const env = process.env.BMZ_OPENAPI_PATH;
  if (env && existsSync(env)) return env;
  // Vendored copy of the published contract (copied read-only from bmz-backend/contracts/openapi.json).
  const vendored = resolve(root, "contracts/openapi.json");
  if (existsSync(vendored)) return vendored;
  const progress = resolve(root, "../../bmz-backend/IMPLEMENTATION_PROGRESS.md");
  if (existsSync(progress)) {
    const m = /^OpenAPI:\s*(\S+)/m.exec(readFileSync(progress, "utf8"));
    if (m) {
      const p = resolve(dirname(progress), m[1]);
      if (existsSync(p)) return p;
    }
  }
  return null;
}
