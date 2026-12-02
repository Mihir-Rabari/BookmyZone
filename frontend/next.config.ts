import { PHASE_PRODUCTION_BUILD } from "next/constants";
import type { NextConfig } from "next";

export default function config(phase: string): NextConfig {
  // The in-memory mock adapter must never ship. Refuse to build with it enabled.
  if (phase === PHASE_PRODUCTION_BUILD && process.env.NEXT_PUBLIC_API_MODE === "mock") {
    throw new Error(
      "NEXT_PUBLIC_API_MODE=mock is not allowed in a production build. Unset it and build again.",
    );
  }
  return {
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
