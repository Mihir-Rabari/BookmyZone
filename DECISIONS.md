# Decisions

* D-001 Next.js 16 App Router, Tailwind v4, radix-ui primitives with shadcn style components customized in `src/components/ui`, Hugeicons `@hugeicons/react` 1.x with `@hugeicons/core-free-icons` 4.x, TanStack Table 8 (v9 avoided for stability).
* D-002 Token pipeline: TypeScript token source, generated CSS committed, drift test in Vitest.
* D-003 Figma values: extraction is not available. Verified: light accent #00C853, dark accent #00FF6E. PROVISIONAL: all neutrals, status hues, chart colors, typography (system font stacks), spacing unit, radii, shadows, motion, layout sizes and the semantic mapping. `color.brand.lightText` (#007A33) and `color.brand.onBrand` exist because the pure accent fails text contrast on white. Fidelity to Figma is not claimed.
* D-004 One ApiClient over a Transport. HTTP and mock transports share it, so the mock cannot drift from client shapes. Mock enforces Idempotency-Key and expectedVersion.
* D-005 Mock guard: runtime check on `NODE_ENV`, dead-code elimination of the dynamic import, and `next.config.ts` refusing mock mode in `PHASE_PRODUCTION_BUILD`. E2E uses `next dev`.
* D-006 Roles owner, manager, operator and their permissions are PROVISIONAL (`src/lib/permissions`). Backend is authoritative.
* D-007 MFA: challenge page built. Enrollment UI waits for the Better Auth two-factor contract.
* D-008 Auth endpoints use Better Auth style paths under `/api/auth` (PROVISIONAL until OpenAPI exists).
* D-009 `openapi-typescript` is run through `npx` because its peer range excludes TypeScript 6.
* D-010 Pending policy decisions (membership stacking precedence, exact grace defaults) are not hardcoded. Mock config values are fictional dev data.
