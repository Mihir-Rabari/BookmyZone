# Traceability: operations screens (FEAT-002)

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
