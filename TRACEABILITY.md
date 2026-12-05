# Traceability

Specification requirement to code to test. Backend IDs (BK/AC/GM/PR/SU/SH/LY/CF/AU, B/P/M/L/O/S/U) are added per screen feature as they are built.

| ID | Requirement | Code | Test | Status |
|---|---|---|---|---|
| F01 | login/MFA/reset/logout/session expiry | frontend/src/features/auth, (admin)/layout.tsx | e2e/smoke.spec.ts authentication | foundation done |
| F02 | Operations screens: overview, live floor, calendar/kanban/gantt, attention, bookings, sessions | Section "Operations" below | Section "Operations" below, e2e/operations.spec.ts | done |
| F03 | Customers, memberships, loyalty | Section "Customers, memberships and loyalty" below | e2e/customers-memberships.spec.ts | done |
| F04 | Resources and configuration screens | Section "Resources and configuration" below | e2e/resources-config.spec.ts | done |
| F05 | See acceptance-tests.md; covered by the feature sections below | Sections below | Per-section tests, e2e/release.spec.ts | done (see section for gaps) |
| F06 | See acceptance-tests.md; covered by the feature sections below | Sections below | Per-section tests, e2e/release.spec.ts | done (see section for gaps) |
| F07 | See acceptance-tests.md; covered by the feature sections below | Sections below | Per-section tests, e2e/release.spec.ts | done (see section for gaps) |
| F08 | See acceptance-tests.md; covered by the feature sections below | Sections below | Per-section tests, e2e/release.spec.ts | done (see section for gaps) |
| F09 | See acceptance-tests.md; covered by the feature sections below | Sections below | Per-section tests, e2e/release.spec.ts | done (see section for gaps) |
| F10 | See acceptance-tests.md; covered by the feature sections below | Sections below | Per-section tests, e2e/release.spec.ts | done (see section for gaps) |
| F11 | See acceptance-tests.md; covered by the feature sections below | Sections below | Per-section tests, e2e/release.spec.ts | done (see section for gaps) |
| F12 | See acceptance-tests.md; covered by the feature sections below | Sections below | Per-section tests, e2e/release.spec.ts | done (see section for gaps) |
| F13 | See acceptance-tests.md; covered by the feature sections below | Sections below | Per-section tests, e2e/release.spec.ts | done (see section for gaps) |
| F14 | token/component propagation, both themes | frontend/src/design-system, src/styles | tokens.test.ts, theme.test.tsx, e2e theme | foundation done |
| F15 | keyboard/contrast/responsive/states, every route x 2 themes x 3 widths | frontend/src/components/ui | e2e/release.spec.ts, e2e/smoke.spec.ts | done |
| F16 | tenant isolation and cache clear | frontend/src/lib/auth/session.tsx, query/keys.ts | lib.test.ts query keys | foundation done |

| Spec item | Code | Test |
|---|---|---|
| Routes (routes-and-navigation.md) | src/lib/routes.ts, src/app/(admin) | lib.test.ts routes, e2e navigation |
| Error mapping (error-catalog.md) | src/lib/api/error-messages.ts | errors.test.ts |
| Idempotency and expectedVersion | src/lib/api/idempotency.ts, query/hooks.ts | idempotency.test.ts, mock.test.ts |
| Money minor units | src/lib/formatting | lib.test.ts |
| Status mapping | src/design-system/patterns/status.ts | status-badge.test.tsx |
| Mock never in production | next.config.ts, src/lib/api/index.ts | `npm run check:bundle` after build, build refusal |
| Published OpenAPI contract | frontend/contracts/openapi.json, src/lib/api/generated, src/lib/api/wire | src/lib/api/contract.test.ts, src/lib/api/wire/wire.test.ts |
| Session expiry (401) | src/lib/query/client.ts markSessionAnonymous | session-expiry.test.ts, e2e/release.spec.ts |
| Duplicate submission prevention | Button loading state, Idempotency-Key | e2e/release.spec.ts |
| Dialog focus trap and restore | src/components/ui/dialog.tsx | e2e/release.spec.ts |

## Operations

| Requirement (spec) | Code | Tests |
|---|---|---|
| Overview: revenue, occupancy, live/upcoming, attention, membership and loyalty summaries, date filter, drilldowns (screen-specifications) | `src/features/overview/OverviewScreen.tsx` | `overview/__tests__/overview.test.tsx`, e2e `overview shows figures` |
| Live floor: cards and list, status filter separate from live/attention indicators, server timers, no overtime, complete, new booking | `src/features/live-floor/LiveFloorScreen.tsx`, `bookings/use-server-clock.ts` | `live-floor/__tests__/live-floor.test.tsx`, e2e `live floor` |
| Calendar day/week/month/custom, event checkboxes, resource and status filters, detail panel deep link | `src/features/calendar/CalendarScreen.tsx`, `CalendarGrid.tsx`, `EventPanel.tsx`, `range.ts` | `calendar/__tests__/calendar.test.tsx`, e2e `calendar ranges` |
| Kanban Today / This week / Upcoming and status board (lazy) | `src/features/calendar/kanban/KanbanBoard.tsx` | `calendar.test.tsx` (groupOf, lazy load), e2e |
| Gantt station timeline with zoom, drag or keyboard shift only through confirmation and server validation (lazy) | `src/features/calendar/gantt/GanttChart.tsx`, `layout.ts` | `calendar.test.tsx` (layout), e2e `gantt keyboard move` |
| Attention: kinds, released allocation, shift allowance, correct / shift / wait / cancel-refund / no-show with reason | `src/features/attention/AttentionScreen.tsx`, `ResolveDialog.tsx` | `attention/__tests__/attention.test.tsx`, e2e `attention case` |
| Bookings list with URL filters and cursor pagination | `src/features/bookings/BookingsListScreen.tsx` | `bookings/__tests__/bookings.test.tsx`, e2e |
| Booking wizard (8 steps), itemized quote, payment, 10 minute hold countdown, no false confirmation | `BookingWizardScreen.tsx`, `HoldCountdown.tsx`, `use-expired.ts` | `bookings.test.tsx` (validation, countdown), e2e `booking wizard` |
| Booking detail: original/current interval, shift history and UID, one-shift allowance, cancel preview, no-show, adjust arrival | `BookingDetailScreen.tsx`, `BookingActions.tsx`, `hooks.ts` | `bookings.test.tsx` (shift, 409, 422, cancel, zero grace), e2e `shift flow` |
| Sessions: actual vs reserved, idempotent complete, no overtime | `src/features/sessions/SessionsScreen.tsx`, `CompleteSessionDialog.tsx` | `sessions/__tests__/sessions.test.tsx`, e2e `sessions complete once` |
| Accessibility, responsive 1440/820/390, both themes | all of the above | e2e `operations accessibility and responsiveness` (axe, overflow, screenshots) |

## Customers, memberships and loyalty

| Requirement (source) | Code | Tests |
|---|---|---|
| Customer list, search, status filter, cursor pagination, URL filters (screen-specifications: Customers) | `src/features/customers/CustomersListScreen.tsx`, `use-cursor-pages.ts` | `e2e/customers-memberships.spec.ts` "list, validation, create..." |
| Create and edit customer with local and server validation (screen-specifications: forms validate locally and server-side) | `customers/CustomerFormDialog.tsx`, `customer-form.ts` | `customers/customer-form.test.ts`, e2e customers |
| Stable customer UID, default free plan, spend, contact (Customers) | `customers/CustomerProfileScreen.tsx` | e2e customers |
| Additional memberships, included/redeemed/remaining hours (Customers, user-workflows: Membership) | `customers/CustomerProfileScreen.tsx` (MembershipsSection), `customers/AddMembershipDialog.tsx` | e2e "adds a membership from the profile" |
| Reward balance, loyalty progress, ledger (Customers, Loyalty) | `customers/RewardsPanel.tsx`, `customers/hooks.ts` | e2e customers, e2e loyalty |
| Booking history (Customers) | `customers/CustomerProfileScreen.tsx` (HistorySection) | e2e customers |
| Archive and restore with confirmation, never hard delete (screen-specifications footer) | `CustomerProfileScreen.tsx`, `MembershipsListScreen.tsx`, `LoyaltyScreen.tsx` | e2e customers, "archives and restores a plan" |
| Plan list, versioned plan terms, price, validity, no unlimited or freezing plans (membership-rule-engine, final-business-policies) | `memberships/MembershipsListScreen.tsx`, `plan-form.ts` (validity 1 to 3650) | `memberships/plan-form.test.ts` |
| Compound rule builder: station/type, exact player count, game/accessory, inclusions and exclusions (membership-rule-engine predicates) | `memberships/PlanBuilder.tsx`, `MultiCheck.tsx`, `plan-form.ts` | `plan-form.test.ts`, `PlanBuilder.test.tsx`, e2e "builds a compound rule plan" |
| Benefit effects: included minutes, fixed and percentage discount, special tariff, paid N earns M, repeatable, accumulation and expiry days | `plan-form.ts`, `PlanBuilder.tsx` | `plan-form.test.ts` |
| Permitted days and times, exclusive premium access, renewal | `PlanBuilder.tsx`, `plan-form.ts` | `plan-form.test.ts` |
| Payload validated by Zod and the API schema (`membershipRuleSchema`) | `plan-form.ts` `planFormSchema`, `toPlanPayload`, `src/lib/api/schemas.ts` | `plan-form.test.ts` |
| Preview returns eligibility, explanation, applied and rejected rule reasons from the API | `memberships/PlanPreview.tsx`, `api.memberships.previewPlan` | `PlanBuilder.test.tsx`, e2e builds a compound rule plan |
| Stackable toggle and priority shown as pending policy, not hardcoded (D-010) | `components/feedback/pending-policy-notice.tsx`, `PlanBuilder.tsx`, `LoyaltyScreen.tsx` | `PlanBuilder.test.tsx`, e2e |
| Autopay consent display, explicit grant and revoke (user-workflows: Membership) | `memberships/ConsentPanel.tsx`, `MembershipDetailScreen.tsx` | `memberships/ConsentPanel.test.tsx`, e2e consent |
| Renew and cancel renewal | `MembershipDetailScreen.tsx`, `memberships/hooks.ts` | e2e consent |
| Loyalty program builder, window and expiry days, thresholds, reward coverage by game and accessory | `loyalty/LoyaltyScreen.tsx`, `loyalty/program-form.ts` | `loyalty/program-form.test.ts`, e2e loyalty |
| Accessibility, both themes, responsive widths | all screens | e2e axe (light and dark, builder sheet), viewport overflow at 1440, 820, 390 |

### API additions (hand typed, PROVISIONAL until the OpenAPI document is published)

* `membershipPlanSchema`: `renewable`, `rules[]` (`membershipRuleSchema`).
* `loyaltyProgramSchema`: `rewardGameIds`, `rewardAccessoryIds`.
* `planPreviewSchema`: `rejectedRules[]`.
* Plan create and update bodies send `priceMinor` as a digit string.

### Known gaps

* Paid hours per customer have no API field, so only included, redeemed and reward hours are shown.
* Plan edit uses PATCH with `expectedVersion`; true plan version history needs a backend endpoint.

## Resources and configuration

Spec source: `docs/frontend/screen-specifications.md`, `docs/frontend/user-workflows.md`, backend `api-contracts.md` and `final-business-policies.md`.

| Requirement | Code | Tests |
|---|---|---|
| Stations CRUD, capacity, type link, archive and restore with conflict preview | `features/stations/StationsScreen.tsx`, `features/resource-kit/ResourceCrudScreen.tsx` | `resource-kit/resources-config.test.tsx` (Stations), `e2e/resources-config.spec.ts` |
| Station types, archive blocked while active stations use them | `features/station-types/StationTypesScreen.tsx` | unit (Station types), e2e |
| Games with station type compatibility | `features/games/GamesScreen.tsx` | e2e (games) |
| Accessories, invalid stock reduction prevented against allocated bookings | `features/accessories/AccessoriesScreen.tsx` | unit (Accessories), e2e |
| Inventory: categories, serial, warranty, condition, stock total/allocated/maintenance/available by interval | `features/inventory/InventoryScreen.tsx`, `inventory/stock.ts` | `inventory/stock.test.ts`, e2e |
| Maintenance with booking conflict preview | `features/maintenance/MaintenanceScreen.tsx`, `maintenance/conflicts.ts` | `inventory/stock.test.ts`, e2e |
| Pricing: versioned tariffs, player prices per duration, monotonic validation, quote preview | `features/pricing/model.ts`, `PricingScreen.tsx`, `wire/config.ts` | `pricing/model.test.ts`, `wire.test.ts` (pricing, ajv vs contract and tariff mirror), e2e |
| Working hours: several windows per day, overnight, overlap rule, holidays, closures, impact preview | `features/working-hours/model.ts`, `WorkingHoursScreen.tsx`, `wire/config.ts` | `working-hours/model.test.ts`, `wire.test.ts` (schedule, overlap mirror), e2e |
| Settings: grace incl. zero, shift allowance (0 or 1), grid, allowed durations with min and max, horizon, hold, fee fixed or percent, theme, MFA state, job and backup status | `features/settings/model.ts`, `SettingsScreen.tsx`, `wire/config.ts` | `settings/model.test.ts`, `wire.test.ts` (policies, booking_rules and shift mirrors), e2e |
| Publish with expectedVersion, effectiveAt scheduling, explicit resolution, version conflict handling, version history | `features/config-kit/ConfigPublishPanel.tsx`, `wire/index.ts` | unit (Pricing), `wire.test.ts` (effectiveAt), e2e (past effectiveAt rejected) |
| Data driven forms (no PC or PS5 specifics) | `features/resource-kit/fields.ts`, `ResourceForm.tsx` | `resource-kit/fields.test.ts` |

### Notes and gaps

* `GET /:kind/versions` (history) is not in api-contracts.md. Added to `ApiClient.config.versions` and the mock as PROVISIONAL.
* Resolution options (`keep-existing`, `flag-for-attention`) are provisional; shown with a "pending policy decision" note.
* Cancellation deadline and partial-payment fee basis are review items in the policy doc and are not configurable.
* Grid, durations and horizon are never defaulted. Blank means not configured.
* Inventory: the contract links accessories to bookings and assets to maintenance only, so other cells read "Not tracked".
* MFA enrollment (Settings): `features/auth/mfa-enrollment.tsx`, tests `features/auth/mfa-enrollment.test.tsx` and `e2e/mfa-enrollment.spec.ts` (DECISIONS D-007). Endpoint shapes come from Better Auth, not the contract; unverified against the real backend.
* Partial settings publish message survives the reload: `features/settings/partial-publish.test.tsx`, `wire.test.ts` (network and non API errors). No venue access sign out: `app/(admin)/layout.test.tsx` (D-019).
* E2E diagnostics filter and production e2e target: `e2e/diagnostics.spec.ts`, `e2e/helpers.ts`, `playwright.config.ts` (D-018).
* Money inputs assume 2 minor-unit digits (same as `formatMoney`).

## Finance and reports

Spec source: `docs/frontend/screen-specifications.md` rows Payments/refunds, Expenses, Daily closing, Reports, Audit.

| Requirement | Code | Tests |
|---|---|---|
| Payments list, cash/UPI/Razorpay, state, reconciliation totals | `src/features/payments/PaymentsScreen.tsx` | `payments/finance-screens.test.tsx`, `e2e/finance-reports.spec.ts` |
| Refund request: exact minor-unit parsing, limit check, reason, idempotency key and expectedVersion | `payments/RefundForm.tsx`, `payments/lib.ts` | `payments/finance.test.ts`, `finance-screens.test.tsx` |
| Razorpay verification only on the server, no client verify action, no secret | `PaymentDetail` in `PaymentsScreen.tsx` | `finance-screens.test.tsx` (no verify button) |
| Refund progress with bounded polling | `refunds/RefundsScreen.tsx`, `refunds/polling.ts` | `refunds/refunds.test.tsx`, `finance.test.ts` |
| Expenses: record, reversal (archive, never delete) | `expenses/ExpensesScreen.tsx`, `expenses/ExpenseForm.tsx` | `finance-screens.test.tsx`, e2e |
| Daily closing: expected vs counted cash, exact difference, reason when different, unresolved cases, closing history | `daily-closing/DailyClosingScreen.tsx` | `finance-screens.test.tsx`, e2e |
| Reports: revenue, occupancy, peak hours, popular games, memberships, loyalty; date filters in URL; themed charts with data table | `reports/ReportsScreen.tsx`, `reports/report-model.ts` | `reports/reports.test.tsx`, `finance.test.ts`, e2e (light and dark, axe) |
| Async CSV/XLSX export: job status, bounded polling, same-origin download only | `reports/ExportPanel.tsx`, `reports/export-url.ts` | `reports/reports.test.tsx`, `finance.test.ts`, e2e |
| Audit log: filters, read only, redacted free text | `audit/AuditScreen.tsx`, `audit/redact.ts` | `finance-screens.test.tsx`, `finance.test.ts`, e2e |

### Open items

* Invoice and receipt links and an outstanding-dues view have no endpoint in api-contracts.md, so they are not shown.
* Report type names (`revenue`, `occupancy`, `peak_hours`, `popular_games`, `memberships`, `loyalty`) are PROVISIONAL until the OpenAPI document exists. Charts derive axes from the returned series (keys ending in `Minor` are money).
* Expense reversal uses the generic archive endpoint, which carries no reason field.
* Audit filters actor and action are not offered because the contract lists only entity type and time range.
* The audit entity filter also lists `expenses`, `policies`, `pricing`, `schedule` as entity type names used by the mock; confirm against the backend.
* Operations DTO mappers (FEAT-002): sessions, memberships, customer memberships, membership renew and cancel renewal, audit filters, customer total spend and booking count: `lib/api/wire/ops.ts`, `wire/index.ts`; tests `wire/wire.test.ts` "operations mappers against the published DTOs" (fixtures validated against `contracts/openapi.json`). Consent is refused client side (D-020). Invoices, receipts and dues are in the contract but have no UI yet (BLOCKERS B-007).
* Remaining DTO mappers (FEAT-004): bookings, session summary, attention, live floor, calendar, availability, quotes: `lib/api/wire/bookings.ts`; payments, refunds, expenses, daily closing, reports, exports, rewards, ledger, job and backup status: `wire/finance.ts`; membership plans, plan preview, loyalty programs: `wire/programs.ts`; routing and lookups: `wire/routes.ts`. Tests: `wire/domain.test.ts` (contract fixtures, request bodies, UI schema parse, pinned contract drift B-011), `features/payments/finance-screens.test.tsx`, `features/reports/reports.test.tsx`.
* Invoices, receipts, dues, invoice settings, report runs, autopay (FEAT-004): `features/documents/*` (`InvoicesScreen`, `DuesScreen`, `DuesPanel`, `BookingBillingPanel`, `InvoiceSettingsPanel`, `ReportRunsPanel`, `AutopayPanel`, `DocumentView`), pages `app/(admin)/invoices`, `app/(admin)/dues`, receipt view in `features/payments/PaymentsScreen.tsx`. Tests: `wire/domain.test.ts` "invoices, receipts, dues, invoice settings, report runs and autopay", e2e `finance-reports.spec.ts` (invoices, receipts, dues, invoice settings, report runs, export download), `customers-memberships.spec.ts` (autopay status), `release.spec.ts` (every route, both themes, three widths).
* Included and redeemed minutes (FEAT-004): `wire/ops.ts` `includedMinutesOf` (plan included rules plus `benefitUsage.included`), shown on the membership screens; booking detail shows included and reward minutes from the booking DTO.

## Real backend verification (FEAT-003, round 2)

Specs: `frontend/e2e/fullstack/*.spec.ts`, run with `npx playwright test --project=fullstack` (D-022). Every workflow runs in light and dark. Evidence: `frontend/docs/fullstack-evidence.md`, screenshots `frontend/docs/fullstack-screenshots/*-light.png` and `*-dark.png`.

| Requirement | Code | Test |
|---|---|---|
| Admin without an authenticator is led through setup, MFA required (D-007, B-009) | `features/auth/mfa-setup.tsx`, `app/(auth)/mfa/setup/page.tsx`, `login-form.tsx`, `lib/api/wire/index.ts` `isEnrollmentRequired`, `lib/auth/session.tsx` | `login-form.test.tsx`, `wire.test.ts` "mfa_enrollment_required", fullstack `00-auth` (owner, manager, desk) |
| Wrong authenticator code is retryable, expired sign in goes to login | `features/auth/mfa-form.tsx` | `mfa-form.test.tsx`, fullstack `00-auth` |
| Every screen loads on the real API with no error state | all screens | fullstack `10-routes` (26 routes x 2 themes) |
| Station types, stations, games, accessories, asset categories, assets, maintenance, archive impact | `features/resource-kit/*` (create form starts from `defaults`) | `resources-config.test.tsx` "Online and bookable", fullstack `20-catalog` |
| Pricing, working hours (holidays, closures, overlap rule), settings, invoice settings | `features/pricing`, `working-hours`, `settings`, `lib/api/wire/config.ts` | fullstack `30-config`, `60-finance` |
| Customers, loyalty program, membership plan, plan eligibility preview, add membership, renewal | `features/customers`, `loyalty`, `memberships` (`PlanPreview.tsx`), `wire/routes.ts`, `wire/index.ts` | `PlanBuilder.test.tsx`, `domain.test.ts` "preview", `wire.test.ts` "sells a membership", fullstack `40-people`, `70-access` |
| Booking wizard (validation, walk-in and future cash bookings), check in, live floor, session completion, shift, cancel with refund preview | `features/bookings/BookingWizardScreen.tsx`, `BookingActions.tsx`, `time.ts`, `features/sessions/CompleteSessionDialog.tsx`, `wire/routes.ts` | `time.test.ts`, `sessions.test.tsx`, `domain.test.ts` "check-in note", "availability and quotes", fullstack `50-bookings` |
| Payments, refund request, refunds, receipts, invoices, booking invoice panel, expenses, daily closing, reports, export download, audit | `features/payments`, `refunds`, `documents`, `expenses`, `daily-closing`, `reports`, `audit` | fullstack `60-finance` |
| Venue selection, role limits (staff, venue admin), overview, calendar views, live floor list, audit filter | `components/layout/app-shell.tsx`, `lib/permissions` | `app-shell.test.tsx`, fullstack `70-access` |
| Image contains no mock adapter | `frontend/Dockerfile` (`check:bundle` stage), `scripts/check-no-mock-bundle.mjs --dir=` | `npm run check:bundle:fullstack` after the fullstack run |

Not driven against the real backend (B-012, B-014, B-015): attention resolution, no-show, adjust arrival, real dues, card and UPI payments, accessories on a booking, membership benefits in a quote, loyalty earn and redeem, report runs, calendar drag, staff management (no screen), Docker build, CI run.


| U-2, U-8, U-9, U-11 financial forms | `features/settings/model.ts`, `features/documents/tax-model.ts`, `InvoiceSettingsPanel.tsx`, `payments/RefundForm.tsx`, `bookings/BookingWizardScreen.tsx` | `settings/model.test.ts`, `documents/tax-model.test.ts`, `documents/invoice-settings.test.tsx`, `payments/refund-override.test.tsx`, `bookings/__tests__/part-payment.test.ts`, `wire/domain.test.ts`, `e2e/financial-policy.spec.ts` |
| U-1, U-3, U-5, U-6, U-7 memberships and rewards | `features/memberships/{ConsentPanel,IncludedMinutesPanel,autopay-policy,included-minutes}`, `features/loyalty/reward-rules.ts`, `features/bookings/{QuoteBenefits,BookingWizardScreen}.tsx`, `lib/api/wire/{ops,bookings,index}.ts`, mock quote | `memberships/{ConsentPanel.test,autopay-policy.test,included-minutes.test}`, `bookings/__tests__/quote-benefits.test.tsx`, `lib/api/mock/quote-policy.test.ts`, `wire/wire.test.ts`, `e2e/customers-memberships.spec.ts`, `e2e/financial-policy.spec.ts` |

## Round 3 owner decisions (U-1 to U-14, grace 10)
| Decision | Frontend | Evidence |
|---|---|---|
| U-1 exact tariff | quote note, mock refuses inexact durations | vitest, mock e2e |
| U-2 cancellation deadline and captured fee basis, default 0 (UNVERIFIED against the real backend: no fullstack round trip) | Settings, `wire/config.ts` | vitest wire tests |
| U-3 autopay consent (PARTIAL: price-rise warning inert on the real backend, needs `renewalPrice`) | membership consent panel, `wire/ops.ts` | vitest, fullstack `70-access` renewal (consent only) |
| U-4 no admin hold limit | no limit field | vitest |
| U-5 (PARTIAL: consumed and forfeited merged as `used`), U-6, U-7 minutes and rewards | membership detail, wizard reward selection, quote panel | vitest, fullstack `75-flows` loyalty |
| U-8 invoices, GST settings | Settings invoice form, Invoices screen | vitest, fullstack `60-finance`, `80-quality` tax warnings (tax config UNVERIFIED) |
| U-9 dues | Dues screen, wizard part payment, cash collection | fullstack `75-flows`, `60-finance` |
| U-10 backup retention (BLOCKED: read-only text on the real backend, editable only on the mock) | Settings | vitest, mock e2e |
| U-11 refund override (UNVERIFIED against the real backend: `override` flag unpublished; ordinary refund with step-up and reason is in fullstack `60-finance`) | refund form, owner only, step-up | vitest |
| U-12 admin only | operator role removed | vitest |
| U-13 admin password reset | Settings | fullstack `85-admin-reset` |
| U-14 player-count tariff lines | player prices | vitest |
| Grace default 10, min 0 | Settings | vitest, fullstack `75-flows` |

| U-15 manual UPI with mandatory UTR, Razorpay off by flag | `ConfirmPaymentDialog`, wizard, bookings list, Attention Needed | vitest `fast-ops.test.tsx`, mock e2e `fast-ops.spec.ts`, fullstack `75-flows` (UPI confirm, reused UTR refused) |
| Issue #4 station freed after early end | live floor, stations, wizard dropdown | vitest, fullstack `75-flows`; backend `booking-lifecycle.spec.ts` |
