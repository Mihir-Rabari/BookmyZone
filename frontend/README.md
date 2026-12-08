# BookMyZone admin frontend

Admin-only Next.js (App Router) app. Specs: `../docs/frontend/*.md`. Backend contract: `bmz-backend/docs/backend/api-contracts.md` (read only).

## Commands

| Command | Purpose |
|---|---|
| `npm install` | Install. Then `npx playwright install chromium` for e2e. |
| `npm run dev` | Dev server. Add `NEXT_PUBLIC_API_MODE=mock` to use the in-memory mock API. |
| `npm run lint` | ESLint plus the no-raw-hex check. |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run test` | Vitest unit, component and mock contract tests. |
| `npm run test:e2e` | Playwright, `--project=chromium` only (builds the mock e2e target with `next build` and serves it with `next start` on port 3100). Screenshots go to `e2e/screenshots/`. |
| `npx playwright test --project=fullstack` (or `npm run test:fullstack`) | Real backend run (D-022): copies `../backend` (or `$BMZ_BACKEND_DIR`), starts PostgreSQL and Redis, enrolls MFA through the UI and drives every workflow in light and dark. Writes `docs/fullstack-evidence.md` and `docs/fullstack-screenshots/`. Needs `npm ci` in the backend first. |
| `docker build -t bmz-admin-frontend frontend` | Multi-stage image (standalone output, non root). Never built where it was written, see BLOCKERS B-014. |
| `npm run build` | Regenerates tokens, then `next build`. Fails if `NEXT_PUBLIC_API_MODE=mock`. |
| `npm run tokens` | Regenerate `src/styles/*.css` from `src/design-system/tokens`. Commit the output. |
| `npm run api:generate` | Generate types from the backend OpenAPI file when published (see below). |

Mock sign in (dev/test only): `admin@bookmyzone.test` / `demo-password`, MFA code `123456`.

## Ownership rules for parallel work

* Each screen owner edits only `src/features/<domain>/` for their routes. `src/app/(admin)/**/page.tsx` files already import the screen components and should not change.
* Shared code (`src/components/ui`, `src/design-system`, `src/lib`) changes only for real shared needs. Add, do not rename or change signatures.
* ESLint forbids importing `radix-ui`, `@hugeicons/*` and `recharts` inside `src/features` and `src/app`. Use the shared wrappers.
* No hex colors outside `src/design-system/tokens` (checked by `npm run lint` and a unit test).

## Screens

`src/lib/routes.ts` is the registry for sidebar, breadcrumbs and titles. Every route renders `<ScreenFrame path="/x" />` (`components/layout/screen-frame.tsx`): PageHeader, render-error boundary and, until the owner passes children, a visible "not available yet" state. Screen component files:

`overview, live-floor, calendar, attention, bookings (BookingsListScreen, BookingWizardScreen, BookingDetailScreen), sessions, customers (CustomersListScreen, CustomerProfileScreen), memberships (MembershipsListScreen, MembershipDetailScreen), loyalty, stations, station-types, games, accessories, inventory, maintenance, payments, refunds, expenses, daily-closing, reports, pricing, working-hours, settings, audit`, each as `src/features/<dir>/<Name>Screen.tsx`. Detail screens receive `id`.

## Design system

Layers in `src/design-system/tokens`: `primitives.ts` (raw values), `semantic.ts` (roles with light and dark references), `components.ts` (component variant tokens). `npm run tokens` validates references (missing references fail) and writes `src/styles/tokens.css` (CSS variables: `--p-*` primitives, `--c-*` semantic, `--cmp-*` component) and `src/styles/tailwind-theme.css` (Tailwind v4 `@theme inline`). Use Tailwind utilities such as `bg-surface`, `text-foreground-muted`, `border-border`, `bg-primary`, `text-tone-danger-fg`. Charts use `var(--c-chart-N)`.

Only `#00C853` (light accent) and `#00FF6E` (dark accent) are verified. Everything else is PROVISIONAL (see `../DECISIONS.md`); no Figma fidelity is claimed.

Themes: `next-themes`, class strategy, storage key `bmz-theme`, values light, dark, system. `ThemeToggle` is in the header and on auth pages. Icons: `Icon` from `@/design-system/icons` by registry name; sizes `action` 20, `metric` 24, `empty` 44. Status mapping: `StatusBadge kind value` (`design-system/patterns/status.ts`), always text plus icon plus tone.

Component reference: run `npm run dev` and open `/dev/showcase` (404 in production).

## Shared components (`src/components/ui`)

Button (variants primary, secondary, ghost, destructive, link; sizes sm, md, lg, icon; `loading` blocks clicks and sets `aria-busy`), Input, Textarea, Label, FormField (wires label, help, error, aria), Select (`options`, sentinel value instead of empty string), Checkbox, Switch, Dialog, Sheet (side right or left), AlertDialog, ConfirmDialog (`requireReason`), DetailPanel (deep-linkable side sheet), Tabs, Tooltip, Popover, Toast (`useToast`), Table, DataTable (TanStack, loading, error, empty, cursor pagination props), Badge, StatusBadge, Calendar, DatePicker (value `YYYY-MM-DD`), Skeleton, EmptyState, ErrorState, ForbiddenState, LoadingState, BarChartCard and LineChartCard (themed Recharts with a screen reader table), PageHeader, FilterBar, StatCard, Card. Layout: `AppShell`, `SidebarNav`, `Breadcrumbs`, `ScreenFrame`, `FeatureBoundary`.

## API layer (`src/lib/api`)

* `getApiClient()` returns the typed `ApiClient` (`client.ts`): one method per endpoint of api-contracts.md. Responses are validated with zod (`schemas.ts`); a mismatch throws `CONTRACT_MISMATCH`.
* Money is `{amountMinor: string, currency}`; format with `formatMoney`. Lists are `{items, nextCursor}`. Errors are `ApiError {status, code, message, fieldErrors, correlationId, retryAfterSeconds}`; `describeError(e)` gives actionable text per catalog code.
* Mutations take `{idempotencyKey, expectedVersion?}`. Use `useVenueMutation` (below), which keeps the key stable for the same payload and issues a new key when it changes.
* Transports: `createHttpTransport` (same-origin `/api/v1` and `/api/auth`, cookies, no tokens in JS) and the mock (`src/lib/api/mock`). The mock enforces idempotency, versions, venue scoping, state transitions and conflicts. It is loaded only when `NEXT_PUBLIC_API_MODE=mock` and `NODE_ENV !== "production"`; the import is dead-code eliminated from production bundles and `next build` refuses the flag.
* `BMZ_BACKEND_URL` makes `next dev` proxy `/api/v1` and `/api/auth` to a real backend.
* OpenAPI: `npm run api:generate` reads `BMZ_OPENAPI_PATH` or an `OpenAPI: <path>` line in `../../bmz-backend/IMPLEMENTATION_PROGRESS.md`, then writes `src/lib/api/generated/schema.d.ts`. `src/lib/api/contract.test.ts` checks every client endpoint against a JSON spec when found. None is published yet, so zod schemas are hand-typed and PROVISIONAL.

## Data hooks (`src/lib/query`, `src/lib/auth`)

* Keys: only `queryKeys.venue(venueId)...` from `keys.ts`; all start with `["venue", venueId]`.
* `useVenueId()`, `useVenue()`, `useSession()` (`can(permission)`, `logout()`, `setVenueId`). Logout, tenant switch and any 401 clear the tenant cache.
* Reads: `useResourceList(kind, params)`, `useResource`, `useBookings`, `useBooking`, `useLiveFloor` (polls 30 s, timers use `serverNow`), `useCalendarEvents`, `useAttentionCases`, `useSessions`, `usePayments`, `useRefunds`, `useReport`, `useAuditLog`, `useConfig`, `useDailyClosingPreview`, `useCustomerMemberships`. For other endpoints use `useApi()` with `useQuery` and `queryKeys`.
* Writes: `useResourceMutations(kind)` (create, update, archive, restore) and `useVenueMutation({intent, mutationFn, invalidate})`. No optimistic updates; show success only from the server response. Reads retry only for network, 429 and 503 errors.
* Filters in URL: `useUrlState(defaults)` from `src/lib/url-state.ts`.
* Forms: React Hook Form plus zod; map `ApiError.fieldErrors` with `form.setError` (see `features/auth/login-form.tsx`).

## Auth

`/login`, `/mfa`, `/reset-password` are public. `(admin)/layout.tsx` guards (UX only), `safeNext` blocks open redirects. MFA enrollment (QR setup) is not built yet (DECISIONS D-007).

## Backend contract and release checks
* `contracts/openapi.json` is a read-only copy of the backend OpenAPI document. `npm run api:generate` writes `src/lib/api/generated/schema.d.ts`. The HTTP client goes through `src/lib/api/wire` (see `../DECISIONS.md` D-011 to D-013 and `../BLOCKERS.md`).
* Run with a real backend: `BMZ_BACKEND_URL=http://localhost:3000 npm run dev` (no mock flag). Run with the mock: `NEXT_PUBLIC_API_MODE=mock npm run dev`, sign in with `admin@bookmyzone.test` / `demo-password`, MFA `123456` (dev and test only).
* Release verification: `npm run lint && npm run typecheck && npm run test && npm run build && npm run check:bundle && npx playwright test --project=chromium`. Screenshots land in `e2e/screenshots`.
* Figma status: only the two accent colors (`#00C853` light, `#00FF6E` dark) are verified. All other tokens are provisional and no Figma fidelity is claimed.
