# Traceability: finance, reports and audit (FEAT-005)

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

## Open items

* Invoice and receipt links and an outstanding-dues view have no endpoint in api-contracts.md, so they are not shown.
* Report type names (`revenue`, `occupancy`, `peak_hours`, `popular_games`, `memberships`, `loyalty`) are PROVISIONAL until the OpenAPI document exists. Charts derive axes from the returned series (keys ending in `Minor` are money).
* Expense reversal uses the generic archive endpoint, which carries no reason field.
* Audit filters actor and action are not offered because the contract lists only entity type and time range.
* The audit entity filter also lists `expenses`, `policies`, `pricing`, `schedule` as entity type names used by the mock; confirm against the backend.
