# Admin API contract v1
Proposed REST contract; generate OpenAPI 3.1 from Nest DTOs, publish checked-in schema and generated client during foundation. Prefix /api/v1; Better Auth mounted at supported /api/auth handler. All business routes authenticated admin + venue authorization, MFA verified in production. JSON camelCase, UUID strings, ISO UTC timestamps, local dates YYYY-MM-DD, money {amountMinor:string,currency:string}, minutes integer. Lists {items,nextCursor}; errors {code,message,fieldErrors?,correlationId,details?}. Mutations require Idempotency-Key for financial/booking actions and expectedVersion for mutable records; replay same payload returns original outcome, different payload conflict. 201 create, 200 action, 202 async job, 400 validation, 401 auth,403 authorization,404 scoped not found,409 conflict,422 policy,429 rate,503 dependency.
## Resource endpoints
GET/POST /venues/:venueId/{customers,station-types,stations,games,accessories,assets,asset-categories,maintenance,membership-plans,loyalty-programs,expenses}; GET/PATCH /.../:id; POST /.../:id/archive or /restore. Payloads follow schema, writable fields explicitly allowlisted. List filters q,status,cursor,limit; default 50 max 100 proposed. Configuration GET /policies, POST /policies/preview, POST /policies/versions; pricing and schedule analogous; preview returns affected booking IDs and validation errors; publish requires expected version and explicit resolution.
## Booking endpoints (all relative to /venues/:venueId)
| Method/path | Request | Response |
|---|---|---|
| POST /availability/search | station/type, players, game, accessory?, from,to,durationMinutes | slots with full/partial/unavailable, availableMinutes, reasons; display only |
| POST /quotes | customerId,stationId,players,gameId,accessoryId?,startAt,durationMinutes,rewardSelection? | quoteId,expiresAt,lines,total,eligibleBenefits,policyVersions |
| POST /bookings | quoteId,paymentMethod,expectedQuoteTotal | booking, hold?, paymentOrder?; revalidate atomically |
| GET /bookings/:id | — | booking, original/current interval, quote, allocations, session, payments, shifts, permittedActions |
| GET /bookings | from,to,state,customerId,stationId,cursor | paginated bookings |
| POST /bookings/:id/check-in | actualArrivalAt,expectedVersion,reason? | booking/session or attention conflict |
| POST /bookings/:id/shift-search | from,to | full/partial alternatives, original duration |
| POST /bookings/:id/shift | startAt,expectedVersion,reason | booking,shiftUid; unchanged quote |
| POST /bookings/:id/adjust-arrival | actualArrivalAt,expectedVersion,reason | full-duration adjustment or conflict; no shift consumed |
| POST /bookings/:id/cancel-preview | reason | refund/fee/reward impact |
| POST /bookings/:id/cancel | expectedVersion,previewId,reason | booking,refund state |
| POST /bookings/:id/no-show | expectedVersion,reason | booking,forfeiture |
| POST /sessions/:id/complete | actualEndAt,expectedVersion | session,ledger outcome; no overtime charge |
| GET /attention | state,kind,cursor | cases |
| POST /attention/:id/resolve | action,reason,expectedVersion,actionPayload | case and resulting entity |
## Other workflows
GET /live-floor?at=; GET /calendar?from=&to=&types=&stationIds= (events with id,type,start,end,resourceId,status,entityId; range bounded proposed 366 days). GET /customers/:id/memberships and /rewards; POST /customers/:id/memberships {planVersionId,startAt,paymentMethod}; POST /memberships/:id/renew, /cancel-renewal, /consent; POST /membership-plans/:id/preview {bookingContext}; GET /customers/:id/ledger. POST /payments/orders {bookingId or membershipId}; POST /payments/:id/verify {providerOrderId,providerPaymentId,signature}; POST /payments/:id/refunds {amountMinor,reason,expectedVersion}; GET /payments and /refunds with filters. POST /webhooks/razorpay outside admin auth, raw-body signature mandatory. GET /daily-closing/:date/preview; POST /daily-closing/:date {actualCash,reason,expectedVersion}; GET /reports?from=&to=&type=; POST /exports {type,format,filters}; GET /exports/:id; authorized short-lived download. GET /audit, /jobs/status, /backups/status (redacted). All financial values server calculated; no client override. Exact DTO schemas, OpenAPI examples and contract tests generated before parallel feature implementation; this is logical contract not machine-validated OpenAPI.
