import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Feature code must use shared primitives, not Radix or Hugeicons directly.
    files: ["src/features/**/*.{ts,tsx}", "src/app/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "radix-ui", message: "Use components from @/components/ui." },
            { name: "@hugeicons/react", message: "Use the icon registry in @/design-system/icons." },
            { name: "@hugeicons/core-free-icons", message: "Register icons in @/design-system/icons." },
            { name: "recharts", message: "Use chart wrappers from @/components/ui/chart." },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", ".next-e2e/**", ".next-fullstack/**", "docs/fullstack-screenshots/**", "out/**", "build/**", "next-env.d.ts", "playwright-report/**", "test-results/**", "e2e/screenshots/**"]),
]);
