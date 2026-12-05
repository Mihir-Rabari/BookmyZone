ALTER TABLE "renewal_consents" ADD COLUMN "plan_version_id" uuid;--> statement-breakpoint
ALTER TABLE "renewal_consents" ADD COLUMN "consented_price_minor" bigint;--> statement-breakpoint
-- U-3: legacy consents are bound to the plan version and price of the membership that carries them, so a later price increase needs a fresh consent.
UPDATE "renewal_consents" rc SET "plan_version_id" = mv."id", "consented_price_minor" = mv."price_minor"
FROM (SELECT DISTINCT ON ("renewal_consent_id") "renewal_consent_id", "version_id" FROM "customer_memberships" WHERE "renewal_consent_id" IS NOT NULL ORDER BY "renewal_consent_id", "starts_at" DESC) cm
JOIN "membership_versions" mv ON mv."id" = cm."version_id"
WHERE rc."id" = cm."renewal_consent_id" AND rc."plan_version_id" IS NULL;--> statement-breakpoint
-- Round 3: the show-up grace default changes from 15 to 10 minutes in code (policy-schemas.ts). policy_versions is append-only (trigger), so
-- published versions are never rewritten. Publishing stores the fully parsed payload, so every published show-up version already carries an
-- explicit graceMinutes and keeps it. This block fails the migration if a payload ever relied on the old implicit default.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "policy_versions" WHERE "kind" = 'showup' AND NOT ("payload" ? 'graceMinutes')) THEN
    RAISE EXCEPTION 'a published show-up policy version has no explicit graceMinutes; publish an explicit new version before migrating';
  END IF;
END $$;
