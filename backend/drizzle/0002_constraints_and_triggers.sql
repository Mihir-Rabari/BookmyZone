-- Hand-written (custom) migration: constraints drizzle-kit cannot express.

-- 1. A physical station can never have two active overlapping [start,end) allocations
--    (bookings and maintenance share the same table). Adjacent intervals are allowed by '[)'.
ALTER TABLE "station_allocations"
  ADD CONSTRAINT "station_allocations_no_overlap"
  EXCLUDE USING gist (
    "station_id" WITH =,
    tstzrange("start_at", "end_at", '[)') WITH &&
  ) WHERE ("active");
--> statement-breakpoint

-- 2. Append-only / immutable tables: UPDATE and DELETE are rejected at the database level.
CREATE OR REPLACE FUNCTION bmz_forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only (% rejected)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'audit_events', 'benefit_ledger', 'booking_shifts', 'booking_adjustments',
    'quotes', 'quote_lines', 'policy_versions', 'tariff_versions', 'tariff_lines',
    'membership_versions', 'membership_rules', 'loyalty_versions',
    'invoices', 'invoice_lines', 'daily_closings'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION bmz_forbid_mutation()',
      t || '_append_only', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. Reward reservation state may only move forward from 'reserved'.
CREATE OR REPLACE FUNCTION bmz_reservation_state_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.state <> 'reserved' AND NEW.state IS DISTINCT FROM OLD.state THEN
    RAISE EXCEPTION 'reward reservation % is terminal (%)', OLD.id, OLD.state
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER reward_reservations_state_guard BEFORE UPDATE ON "reward_reservations"
  FOR EACH ROW EXECUTE FUNCTION bmz_reservation_state_guard();
--> statement-breakpoint

-- 4. Booking hold terminal states are immutable.
CREATE OR REPLACE FUNCTION bmz_hold_state_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.state <> 'active' AND NEW.state IS DISTINCT FROM OLD.state THEN
    RAISE EXCEPTION 'booking hold % is terminal (%)', OLD.id, OLD.state
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER booking_holds_state_guard BEFORE UPDATE ON "booking_holds"
  FOR EACH ROW EXECUTE FUNCTION bmz_hold_state_guard();
