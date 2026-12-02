import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { exerciseAllEndpoints } from "@/test/exercise";
import { createApiClient } from "./client";
import { createMockTransport } from "./mock";
import type { Transport, TransportRequest } from "./transport";
import { locateSpec } from "../../../scripts/locate-spec";

/**
 * Drift check. When the backend publishes its OpenAPI document (see scripts/api-generate.ts),
 * every request the client can make must exist in the spec. Skipped until then.
 */
const specPath = locateSpec();

describe.skipIf(!specPath || !/\.json$/.test(specPath ?? ""))("OpenAPI contract", () => {
  it("every client endpoint exists in the backend OpenAPI paths", async () => {
    const spec = JSON.parse(readFileSync(specPath as string, "utf8")) as { paths: Record<string, Record<string, unknown>> };
    const seen = new Set<string>();
    const inner = createMockTransport({ authenticated: true });
    const spy: Transport = {
      async request(req: TransportRequest) {
        seen.add(`${req.method.toLowerCase()} ${req.path.replace(/^\/api\/v1/, "")}`);
        return inner.request(req);
      },
    };
    await exerciseAllEndpoints(createApiClient(spy));
    const normalize = (p: string) => p.replace(/\{[^}]+\}/g, "{}");
    const specKeys = new Set(Object.entries(spec.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m} ${normalize(p)}`)));
    const toTemplate = (p: string) =>
      p
        .replace(/\/venues\/[^/]+/, "/venues/{}")
        .replace(/\/(\d{4}-\d{2}-\d{2})(\/|$)/, "/{}$2")
        .split("/")
        .map((seg, i, a) => (/^[a-z]+-\d+$/.test(seg) || /^(bk|c|st|g|se|att|pay|cm|exp|plan)-/.test(seg) ? "{}" : seg === a[i] ? seg : seg))
        .join("/");
    const missing = [...seen].map((s) => { const [m, p] = s.split(" "); return `${m} ${toTemplate(p.split("?")[0])}`; }).filter((k) => !specKeys.has(k) && !k.includes("/api/auth"));
    expect(missing).toEqual([]);
  });
});

describe("contract tooling", () => {
  it("api-generate script is present", () => {
    expect(existsSync(resolve(__dirname, "../../../scripts/api-generate.ts"))).toBe(true);
  });
});
