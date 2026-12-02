# Admin screen specifications
All screens use shared PageHeader, filters, loading/empty/error, permissions, pagination and both themes. Server-authoritative state.
| Screen | Content and actions |
|---|---|
| Overview | revenue, occupancy, live/upcoming, attention, membership/loyalty summaries, date filter, drilldowns |
| Live floor | station cards/list, available/hold/booked/offline, separate live/attention indicators, server timers, current/upcoming, check-in/complete/new booking |
| Calendar | day/week/month/custom, event checkboxes, resource/status filters, Kanban Today/This Week/Upcoming and status, Gantt allocations; details and explicit validated shift |
| Attention | missed check-in/late/overrun/payment/dues, released allocation, reason, correct/shift/wait/refund/no-show, audit |
| Bookings | list/filter, wizard customer/station/player/game/one accessory/interval/quote/payment, detail original/current interval, shift history, cancel preview |
| Sessions | live/completed, actual vs reserved duration, complete idempotently, no overtime charges |
| Customers | contact/history/spend/default plan/additional memberships/reward balances, archive/restore |
| Memberships | plans/version list, rule builder, exact compound predicates, exclusive access, stackable toggle, priority, preview, consent/renewal/status |
| Loyalty | programs, period/expiry days, thresholds, reward coverage game/accessory, progress/ledger, redemption trace |
| Stations/types | CRUD capacity/compatibility/asset link, archive conflict preview |
| Games/accessories | compatibility, free/add-on/own pricing, duration rates, membership/loyalty, accessory stock/maintenance |
| Inventory | physical asset categories/serial/cost/warranty/condition, links, stock allocated/available by interval |
| Maintenance | resource/asset/qty, interval, conflict preview, history |
| Payments/refunds | cash/UPI/Razorpay, order/capture/refund state, invoice/receipt, reconciliation, outstanding |
| Expenses | category/date/method/amount/receipt, reversal |
| Daily closing | business date, expected/actual cash, differences, unresolved cases, confirmation/correction audit |
| Reports | revenue/occupancy/peak/popular/membership/loyalty, date filters, CSV/XLSX async export |
| Pricing | versioned player/duration tariffs, quote preview, monotonic validation, replacement precedence |
| Working hours | weekdays, per-day hours, overnight, holidays/closures, conflict preview |
| Settings | show-up incl zero, grid/durations/horizon, hold 10min, cancellation fixed/percent, theme, MFA, job status |
| Audit | actor/action/entity/time/reason, redacted detail, filters |
Every form validates locally and server-side, shows field errors, prevents duplicate submission. Archive not hard delete. Financial actions append-only. No public customer UI.
