# BookMyZone — Admin Dashboard Frontend Specification

## Final specification index (2026-12-02)
Latest approved business policies are authoritative over earlier pending-policy text. Backend final-business-policies.md governs both workstreams; proposed defaults remain explicitly subject to review. Logical schema/API are design contracts, not generated DDL/OpenAPI. Read all linked documents before implementation.
- [design-system](design-system.md)
- [component-catalog](component-catalog.md)
- [routes-and-navigation](routes-and-navigation.md)
- [screen-specifications](screen-specifications.md)
- [user-workflows](user-workflows.md)
- [api-integration](api-integration.md)
- [state-management](state-management.md)
- [error-and-loading-states](error-and-loading-states.md)
- [accessibility](accessibility.md)
- [acceptance-tests](acceptance-tests.md)

**Engineering requirements (2026-12-02):** [Engineering standards](engineering-standards.md) defines the latest confirmed stack, quality gates and technical requirements; it supersedes conflicting earlier technical proposals.

**Required reading:** [Admin v1 amendment](admin-v1-amendment.md) supersedes conflicting scope and design proposals below, including staff roles, memberships, calendar views, Hugeicons and both themes.

**Status:** implementation specification, review required. **Scope: admin/staff web dashboard only.** No customer website, no public reservation experience, no Android/iOS/Expo app. Backend is a **separate PR/workstream**; frontend must rely on a generated, typed NestJS OpenAPI client or a test/mock adapter until real endpoints exist.

## Folder structure
```text
frontend/
  app/
    (auth)/login/
    (admin)/layout.tsx
    (admin)/overview/
    (admin)/floor/
    (admin)/bookings/
    (admin)/sessions/
    (admin)/customers/
    (admin)/stations/
    (admin)/station-types/
    (admin)/games/
    (admin)/accessories/
    (admin)/pricing/
    (admin)/loyalty/
    (admin)/payments/
    (admin)/maintenance/
    (admin)/reports/
    (admin)/staff/
    (admin)/audit/
    (admin)/settings/
  src/
    features/{bookings,sessions,customers,stations,games,accessories,pricing,loyalty,settings}
    components/{layout,forms,feedback,ui}
    lib/{api,auth,query,permissions,formatting}
    hooks/
    styles/
    design-system/{tokens,theme,typography}
    test/{unit,component,e2e}
  public/
  Dockerfile
```

Use Next.js App Router, React, TypeScript, accessible components, TanStack Query and strong forms with Zod. Keep server authorization in backend, never trust hidden buttons. Avoid unnecessary Zustand/global state. Fast development, route-level feature ownership, feature-specific loading/error/empty states.

## Essential admin workflows

1. **Dashboard:** occupancy snapshot, upcoming arrivals, live sessions and revenue figures with explicit freshness; no inflated metrics.
2. **Station/floor:** station status (available, in process temporary hold, booked, offline/maintenance), filtering, active session timers, bookings for the day, manual unavailability.
3. **Bookings:** staff creates a booking with customer UID/name, one station, player count, game/accessories, duration, dates, computed price and policy validation. Admin may enter walk-in within the online 10-minute cutoff; surface the distinction. Show confirmation code and history.
4. **Manual reschedule:** inspect booking and remaining shift allowance; select **any eligible later future time**, see full/partial/unavailable intervals; never auto-select a slot or shorten the reservation. Explicit confirmation, show generated shift UID and audit details. One successful shift total.
5. **Session management:** show-up countdown, check-in, late resolution, starting/ending sessions, actual vs scheduled time, billing and receipts. Never silently end or extend sessions.
6. **Resource management:** station types, stations, maximum players, game and accessory compatibility, shared stock, active/deactivated and maintenance status; warnings before policies invalidate bookings.
7. **Pricing editor:** different rates by station/player/duration, game/accessory add-on vs replacement, preview accurate itemized quote, errors for missing configurations, preserved historical quotations.
8. **Loyalty management:** independent configurable programs, eligible resources, thresholds and repeatability, balances and transaction ledger, admin adjustments with audit.
9. **Policy settings:** opening hours, slot interval, supported durations, show-up window, booking horizon, 10-minute online lead, manual shifts, cancellations, hold TTL where applicable; validate and show effective date/revision.
10. **Financial/admin:** payment status, refunds, reports, staff roles, audit history, contextual permission prompts.

## Shared design language
Figma source: https://www.figma.com/design/Rzib1gQQDcN18BfAFpAeh4/Book-My-Zone?node-id=79-121
Do not assert typography has been extracted: Figma MCP rate limit blocked complete access. The existing **BMZ / Type system v1.0** must be extracted from an export/authorized read before implementing exact typography. Known previously agreed accent references **light #00C853**, **dark #00FF6E**, pixel identity; validate all neutrals, font families, weights, sizes, line height, spacing, radii, effects against Figma. No hardcoded components with invented design tokens. Keep light/dark semantic tokens and accessible contrast.

## API integration boundary
- Typed API client from backend OpenAPI, shared validation schemas where appropriate. API calls in feature query/mutation functions; centralized auth, 401/403, retry and error normalization.
- Cache reference resources using keys scoped by venue; show live availability only as *informational*. Final reservation/shift/payment comes from backend revalidation.
- Use optimistic updates only when they cannot falsely imply successful payment, check-in or booking; invalidate floor/booking/availability queries after mutation and reconcile realtime notifications.
- Support mock adapters/fixtures for parallel UI PR development. No customer-side routes or mobile navigation code.

## Deliverable acceptance criteria
- Admin/staff sign in; dashboard and feature navigation are responsive and accessible.
- Valid staff bookings, pricing preview, full-duration manual shifts and idempotent session actions invoke backend contract correctly; errors and unavailable states are explained.
- Configuration forms model adjustable venue rules, pricing, loyalty and resources, not fixed PC/PS5/game-specific conditionals.
- Admin-first experience across laptop/tablet; support essential narrow mobile browser widths but no native mobile application.
- Implement loading/error/empty, duplicate-click prevention and cancellation confirmations; role gating in UI and API.
- Typecheck, lint, component tests, mocked API integration and e2e smoke tests; no frontend file should modify backend implementation directly.
- Document UX or business decisions that remain unapproved. No customer UI, booking marketplace or Android app in current PR.
