# Functional audit against the running system

Task `root-cause-audit`, FEAT-003, branch `audit/root-cause-stabilization`, 2026-12-08.

## How the system was run

* Real stack: embedded PostgreSQL 17 and Redis 7.2.5 (`backend/scripts/with-services.mjs`), migrations, seeded organization with two venues and two MFA-enrolled admins, the NestJS API, the Next.js admin app (production build, real adapter, behind a same-origin proxy) and the customer-web Vite app (production build served by `vite preview`, proxying `/api` to the API). Started by `frontend/scripts/fullstack-up.mjs`.
* Driven with Playwright Chromium (`npx playwright test --project=fullstack`, 75 tests, light and dark themes). Every test records console errors, page errors, failed requests and every 4xx/5xx with its body. Anything not declared by the test as provoked fails the test. Results: `frontend/docs/fullstack-evidence.md`, screenshots in `frontend/docs/fullstack-screenshots/` (136).

## Flows exercised (admin app, real backend)

* Auth: password sign in, authenticator enrollment, sign out and in with TOTP, wrong code refused, enrolled user cannot reach enrollment, administrator resets another administrator's password and the temporary password works once (forced change).
* Every admin route loads with no console error or failed request (`10-routes.spec.ts`, both themes).
* Catalog: station types, stations (with price in the dialog), rename right after create, games and accessories (add-on price), archive impact and restore, inventory and maintenance.
* Configuration: pricing grid per station, duration tariffs with the monotonic and party-size validation, impact preview, publish, version history, grid price persisting across reload; working hours (overnight windows, overlap validation, holiday, closure); settings, policies, invoice settings.
* People: customers (validation, create, profile, archive, restore), loyalty wizard (validation, overlap check needing distinct priorities), membership plan with a rule, eligibility preview, customer membership; renewal and autopay controls stay hidden.
* Bookings: wizard validation, walk-in cash booking, booked station leaves the dropdown, future booking, check in, live floor, complete session, invoice and receipt, shift and cancel with refund preview, calendar drag to shift.
* Finance: payments, refund request, refunds list, invoices and receipts, dues, expenses, daily closing, audit log, reports and exports.
* Access: venue switch, manager role limits, read screens.
* Flows: show-up grace set to 0 then 2 minutes, missed check-ins reach Attention, resolve one as no-show, correct the arrival of the other, collect cash against dues, UPI bookings confirmed with a UTR (malformed UTR refused, reused UTR refused with `DUPLICATE_UTR`), accessory plus part payment, loyalty earn then redeem.

## Flows exercised (customer-web, real backend, new `90-customer-web.spec.ts`)

* Sign up with phone OTP (development echo), every tab through client navigation, hard reload of a deep link keeps the session.
* Requesting a second OTP within the cooldown shows "Wait N seconds" (429, declared).
* Book the first free slot, choose a station when several are free, pay at venue, open the booking, reload it, cancel with a required reason, see it cancelled.
* UPI booking: malformed UTR refused in the app, valid UTR, "Slot held", the admin sees the customer's UTR on the Attention case, confirms with "Use this UTR", the customer page then shows Confirmed.

## Defects found and fixed

| # | Defect (symptom) | Root cause | Fix | Regression test |
|---|---|---|---|---|
| 1 | Every admin booking ended with an aborted `GET /bookings/{id}` (net::ERR_ABORTED). | The wizard subscribed to the new booking (`useBooking(result.id)`) and the create mutation refetched the whole venue cache while the wizard was still mounted; `router.push` to the detail page then unmounted those observers and React Query aborted their requests. | The wizard no longer queries the booking (the detail page owns it); `useVenueMutation` gained `refetch: "none"` and booking create uses it, so the cache is only marked stale. `frontend/src/features/bookings/BookingWizardScreen.tsx`, `frontend/src/lib/query/hooks.ts`. | `fast-ops.test.tsx` "after booking, opens the detail page without fetching the booking..." (fails without the fix). |
| 2 | Opening the booking wizard and typing a customer name aborted a `GET /customers?limit=8`. | The customer search fetched an unfiltered list on open although nothing is shown until something is typed; the first keystroke superseded it. | Query enabled only when the search text is not empty (`useResourceList` takes `enabled`). | `fast-ops.test.tsx` "fetches no customers until something is typed" (fails without). |
| 3 | Renaming a station right after creating it deleted its price; later quotes answered "No price configured". | The station, game and accessory dialogs read prices from a tariff that is prefetched but never observed. Invalidation after the in-dialog publish left that cached copy stale, so the edit dialog opened with blank prices and saving wrote them as blank. | Store the published tariff in the query cache after the publish. `frontend/src/features/pricing/extra-price-form.ts`. | `extra-price-form.test.tsx` "editing a station right after creating it keeps the prices" (fails without). |
| 4 | Dragging a booking on the calendar and confirming the shift succeeded on the server (200), but the user saw "Cannot shift this booking" and no success message. | `ShiftRequest` re-decided "can shift" on every render. The shift's own invalidation refetched the booking, which no longer permits `shift`, before the dialog's success callback ran; the dialog was unmounted and the callback dropped. | Decide once, on the booking as loaded when the flow opened. `frontend/src/features/calendar/gantt/GanttChart.tsx`. | `calendar.test.tsx` "keeps the shift flow open when the booking is re-read without 'shift'" (fails without). |
| 5 | Mock and backend diverged: in the mock a shifted booking still offered Shift. This hid defect 4 from the mock suites. | Mock `actionsFor` ignored the spent shift allowance. | Mock drops `shift` once `shiftUid` is set. `frontend/src/lib/api/mock/index.ts`. | `bookings.test.tsx` shift flow now asserts the Shift action is gone; `calendar.test.tsx` above. |
| 6 | `frontend/contracts/openapi.json` had drifted from `contracts/openapi.json` (about 2800 lines: `requiresCheckinCode`, `payment.claimedUtr`, `payment.method` and more), so the generated types and the adapter contract tests checked an old contract. | The copy was not refreshed after backend contract changes, and nothing compared the two files. | Copied the published contract, regenerated `src/lib/api/generated/schema.d.ts`, updated the adapter fixtures in `wire/domain.test.ts` to the current required fields. | `frontend/src/lib/api/contract-copy.test.ts` fails when the copies differ. |
| 7 | The fullstack harness could not start (`backend not found at /projects/sandbox/bmz-backend/backend`), so the real-backend suite had not run in this layout. | Hard-coded path from the earlier two-repo layout. The evidence file also named that path and hashed a missing contract. | Default to the sibling `../backend` (`BMZ_BACKEND_DIR` overrides); evidence records the real backend dir, only backend-tree changes as "dirty", and the real backend contract hash. `frontend/scripts/fullstack-up.mjs`, `e2e/fullstack/99-evidence.spec.ts`. | The fullstack run itself (75/75). |
| 8 | Customer OTP requests answered 503 `DEPENDENCY_UNAVAILABLE` in development; customer-web README said a missing MSG91 key makes the backend return the code. | Echoing the code needs `CUSTOMER_OTP_DEV_ECHO=true` (provider is ConnectOTP); no doc or `.env.example` mentioned it. | Documented `CONNECTOTP_SECRET_KEY`, `CUSTOMER_OTP_DEV_ECHO`, `CUSTOMER_APP_ORIGINS`, `CUSTOMER_SESSION_TTL_DAYS` in `backend/.env.example`; fixed `customer-web/README.md`; the harness sets the flag. | `90-customer-web.spec.ts` sign-up tests. |
| 9 | The fullstack specs had fallen behind the UI (station and game dialogs now require a price, per-station price grid, loyalty wizard, booking create opens the detail page, optional UTR, hidden renewal controls, game compatibility per station), so every spec after the route sweep failed (or was skipped behind a failed serial test) on the first run. | Test drift, not product defects; each case was checked against the current screens and the mock specs. | Specs updated. | The fullstack run. |
| 10 | Fixed-time sleeps in the fullstack suite (`page.waitForTimeout` in `75-flows.spec.ts` and `support.ts`). | Polling written as sleeps. | `waitForCase` uses `expect(...).toPass` with a 10 s interval and a 4 minute bound; the wait for the next minute is an `expect.poll` on the clock; the network idle helper is a bounded condition poll (documented). | The fullstack run. |

## Checked, no defect found

* Timezones and DST: `zonedToUtc`, `withinOpeningHours` (overnight windows across spring-forward and fall-back) and the membership expiry window `localDayEnd` behave correctly in America/New_York and Asia/Kolkata. New `backend/test/unit/timezone-dst.spec.ts` (9 tests) pins this.
* Booking overlap and hold races, idempotent payments: concurrency suite re-run, 48/48.
* Double submits: wizard and dialogs disable the submit while pending; idempotency keys are stable per intent and payload.
* Temporary password expiry: the issuing admin sees "Valid until" with the password; the target user cannot see anything before signing in by design, and an expired temporary password is refused with `TEMP_PASSWORD_EXPIRED`, mapped to a clear message in the login form (backend `temp-password.spec.ts`, frontend `mock/temp-password.test.ts`).

## Verification

* Backend: lint and typecheck ok, unit 17 files / 243 tests, integration 32 / 356 (pg tools present, no skips), concurrency 9 / 48, API e2e 20/20, `openapi:check` up to date, build ok.
* Frontend: lint 0 problems, typecheck ok, vitest 72 files / 482 tests, `next build` ok, mock e2e 95/95, fullstack e2e 75/75 with 0 unexpected console errors or failed requests.
* customer-web: `tsc` and `vite build` ok; driven against the real backend in the fullstack run.

## Still open or blocked

* Docker builds were not re-run: `docker` is podman without a working runtime here (BLOCKERS B-001).
* Game and accessory compatibility is stored per station, so a new station of a ticked type is not included until the type is ticked again (BLOCKERS B-018).
* Station, game and accessory dialogs opened before the tariff prefetch answers can still show blank prices (BLOCKERS B-018).
* Booking detail has no stored quote, allocations or payment rows in the contract (BLOCKERS B-018).
* Real Razorpay, SMS (ConnectOTP), SMTP and S3 were not exercised (B-004, B-011, B-003, B-005).
