-- Custom SQL migration: database-level guarantee that a reward grant can never be overspent.
-- The trigger takes the grant row lock (FOR NO KEY UPDATE, compatible with foreign-key share locks)
-- before reading the balance, so two concurrent redemptions serialize here even if an application path forgot to lock.
CREATE OR REPLACE FUNCTION bmz_benefit_ledger_guard() RETURNS trigger AS $$
DECLARE bal bigint;
BEGIN
  IF NEW.grant_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM reward_grants WHERE id = NEW.grant_id FOR NO KEY UPDATE;
  SELECT COALESCE(SUM(minutes_delta), 0) INTO bal FROM benefit_ledger WHERE grant_id = NEW.grant_id;
  IF bal + NEW.minutes_delta < 0 THEN
    RAISE EXCEPTION 'reward grant % would be overspent (balance %, delta %)', NEW.grant_id, bal, NEW.minutes_delta
      USING ERRCODE = 'check_violation', CONSTRAINT = 'benefit_ledger_no_overspend';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER benefit_ledger_no_overspend BEFORE INSERT ON "benefit_ledger"
  FOR EACH ROW EXECUTE FUNCTION bmz_benefit_ledger_guard();
