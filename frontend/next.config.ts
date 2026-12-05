import { PHASE_PRODUCTION_BUILD } from "next/constants";
import type { NextConfig } from "next";

export default function config(phase: string): NextConfig {
  // BMZ_E2E=1 selects the e2e build: production compile, mock adapter, separate dist dir.
  // It exists so Playwright can test the optimized bundle without a backend. Never deploy it.
  const e2e = process.env.BMZ_E2E === "1";
  // The in-memory mock adapter must never ship. Refuse to build with it unless this is the e2e build.
  if (phase === PHASE_PRODUCTION_BUILD && process.env.NEXT_PUBLIC_API_MODE === "mock" && !e2e) {
    throw new Error(
      "NEXT_PUBLIC_API_MODE=mock is not allowed in a production build. Unset it and build again (or use `npm run build:e2e` for the e2e build).",
    );
  }
  if (phase === PHASE_PRODUCTION_BUILD && e2e && process.env.NEXT_PUBLIC_API_MODE !== "mock") {
    throw new Error("BMZ_E2E=1 requires NEXT_PUBLIC_API_MODE=mock.");
  }
  return {
    // Keeps the e2e artifacts away from `.next`, which `npm run check:bundle` inspects.
    // BMZ_FULLSTACK=1 builds the real-adapter bundle that the fullstack Playwright project drives.
    distDir: e2e ? ".next-e2e" : process.env.BMZ_FULLSTACK === "1" ? ".next-fullstack" : ".next",
    // BMZ_STANDALONE=1 is set by the Dockerfile: a self contained server in .next/standalone.
    ...(process.env.BMZ_STANDALONE === "1" ? { output: "standalone" as const } : {}),
    env: { NEXT_PUBLIC_BMZ_E2E: e2e ? "1" : "0" },
    reactStrictMode: true,
    poweredByHeader: false,
    // Real backend is same-origin /api/v1 and /api/auth. In dev without the mock,
    // set BMZ_BACKEND_URL to proxy to a running backend.
    async rewrites() {
      const target = process.env.BMZ_BACKEND_URL;
      if (!target) return [];
      return [
        { source: "/api/v1/:path*", destination: `${target}/api/v1/:path*` },
        { source: "/api/auth/:path*", destination: `${target}/api/auth/:path*` },
      ];
    },
  };
}
