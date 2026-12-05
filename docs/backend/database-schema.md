# PostgreSQL logical schema
Proposed implementation contract; Drizzle preferred, Better Auth supported adapter schema verified against pinned version. UUID PK unless noted; tenant tables carry org_id and venue_id where venue-scoped, created_at timestamptz, updated_at, version bigint for optimistic concurrency. Composite tenant FKs prevent cross-tenant references; index all FK paths. UTC instants, local business date date, integer minutes, bigint minor-unit amounts with currency char(3), numeric percentage basis points 0..10000. Archive via deleted_at/deleted_by, never cascade-delete history. All money nonnegative except explicit signed ledger delta. JSONB only validated immutable snapshots/rule AST, not replacement for relational integrity.
## Tables (PK id unless stated)
| Table | Fields beyond common columns; relationships and constraints |
|---|---|
| organizations, venues | name, timezone IANA, currency, active; venue org FK |
| auth_user, auth_session, auth_account, auth_verification, auth_two_factor | Better Auth generated schema; unique login identity, session expiry, MFA secrets protected; do not invent adapter columns |
| admin_access | auth_user FK, org/venue FK, active; unique scope; admin only |
| customers | display_name, normalized phone/email nullable, notes; indexed contact, stable UID |
| station_types | name, description, active; unique active name per venue |
| stations | type FK, label, max_players positive, active, asset FK nullable; unique active label |
| games | name, active, pricing_mode enum free/addon/own |
| accessories | name, active, pricing_mode, total_qty nonnegative; one unit per booking |
| game_station, accessory_station | resource FK, station FK; unique pair; type-level compatibility resolved explicitly |
| asset_categories, assets | category FK, serial nullable, purchase_date, cost_minor, warranty_end, condition, status; unique serial when supplied per venue |
| asset_links | asset FK, station or accessory FK exactly one; unique active asset link; reconcile pool counts without double counting |
| maintenance | station/accessory/asset target, start/end, qty positive for pool, reason,status; interval valid |
| policy_versions | kind, version_no, effective_at, validated payload, actor; unique kind/version per scope; immutable |
| weekly_hours, schedule_exceptions | policy version FK, weekday 0..6, local open/close, overnight flag; exception date/range, closure or special hours |
| tariff_versions, tariff_lines | version FK, target kind/id validated FK, player_count nullable, duration_minutes positive, amount_minor; unique tariff key; immutable |
| bookings | customer/station/game FK, accessory nullable FK, players positive, original_start/end, scheduled_start/end, reserved_minutes, state, quote FK, policy version FK, shift_count 0..1, reference unique per venue |
| quotes, quote_lines | customer, resource snapshot, currency,total, expires_at, policy versions; lines kind,target snapshot, paid/reward minutes, amount, discount; immutable, totals reconcile |
| booking_holds | booking FK unique active, expires_at, state, payment_order FK nullable |
| station_allocations | booking or maintenance FK exactly one, station FK, start/end, active; exclusion constraint below |
| accessory_allocations | booking or maintenance FK exactly one, accessory FK, start/end, qty, active; booking qty=1 |
| booking_shifts, booking_adjustments | booking FK, old/new intervals, actor, reason, created_at; unique successful shift booking FK; adjustment does not consume shift |
| sessions | booking FK unique, actual_arrival/start/end, state, completion idempotency; actual duration derived |
| attention_cases | booking/session/payment target, kind, state, reason, resolution, actor; unique open dedupe key |
| membership_plans, membership_versions | plan FK, default flag, price, validity days nullable default only, stackable, priority, effective_at; one default per venue; immutable versions |
| membership_rules | version FK, rule kind, priority, predicate AST, effect AST, enabled; validated schema |
| customer_memberships | customer/version FK, starts_at, ends_at nullable default only, state, renewal consent FK nullable; default unique per customer |
| renewal_consents | customer, provider mandate ID unique, scope, consent_at, revoked_at, evidence reference |
| loyalty_programs, loyalty_versions | program FK, threshold/reward minutes, period_days, expiry_days, repeatability, predicate, coverage; immutable versions |
| benefit_progress | customer, program or membership rule version, window_start/end, paid_minutes; unique scope/window |
| reward_grants | customer, source rule/program, earned_minutes, expires_at, source event unique |
| reward_reservations | booking/grant FK, minutes positive, state; unique booking/grant |
| benefit_ledger | customer/grant/program references, event kind earn/reserve/release/consume/forfeit/expire/adjust, signed minutes, source idempotency key unique; append-only |
| payment_orders, payments | booking or membership FK, expected amount/currency, provider order/payment IDs unique, method,state,captured_at; immutable financial facts |
| refunds | payment FK, amount, fee snapshot, provider refund ID unique, state, reason, idempotency key |
| invoices, invoice_lines | customer, booking/membership FK, number unique venue, amount/currency, immutable issued snapshot; corrections via credit note |
| expenses | category, business_date, amount, method, receipt reference, reversal FK |
| daily_closings | business_date, expected/actual cash, difference, snapshot, actor, revision; unique venue/date/revision |
| webhook_events | provider/event ID unique, signature verified, payload redacted/encrypted, processing status |
| idempotency_keys | tenant, actor, route,key, request hash,response reference, expiry; unique scope/key |
| audit_events | actor, action, entity, reason, before/after redacted, correlation ID, timestamp; append-only |
| outbox, job_runs | kind, dedupe key unique, payload, run_at, lease_until, attempts,state,last_error |
| report_runs, backup_runs, export_runs | scope/date or timestamp, status, object key, checksum, counts, actor, retention metadata |
## Integrity and transactions
Use btree_gist exclusion on (station_id WITH =, tstzrange(start_at,end_at,'[)') WITH &&) WHERE active; tenant FK protects scope. Check end>start. Station allocation and booking/hold state change same transaction. Lock accessory pool rows in stable UUID order; sweep all overlap endpoints and maintenance reductions to enforce capacity throughout interval. Stock updates acquire same locks. Lock booking, reward grants and payment records in documented consistent order; bounded retry serialization/deadlock. Never rely on Redis lock alone. Reward grant remaining = earned minus consumed/forfeited/expired and active reservations; lock grant before reserve. Ledger and projection updates atomic. Prevent over-refund by locking payment and summing pending+processed refunds. Use immutable policy versions and snapshots for historical display. Index active allocations by resource/time, bookings by venue/start/state/customer, memberships by customer/end, jobs by state/run_at, audit by tenant/time. Archive only after conflict preview and resolution; restore revalidates uniqueness and compatibility. Migration tests on real PG; retention/PII deletion policy separate. Exact DDL and generated Better Auth schema implementation deliverables.
