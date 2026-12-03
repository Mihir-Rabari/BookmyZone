-- U-12 (Round 3): the product is admin-only. The 'staff' role is removed from the active product without deleting history:
-- the enum value and the rows stay (audit entries and old grants keep pointing at them), but every staff grant is deactivated,
-- an audit event records each deactivation, and a CHECK constraint forbids any active staff grant from now on.
WITH off AS (
  UPDATE "admin_access" SET "active" = false, "version" = "version" + 1, "updated_at" = now()
  WHERE "role" = 'staff' AND "active" = true
  RETURNING "id", "org_id", "venue_id", "user_id"
)
INSERT INTO "audit_events" ("org_id", "venue_id", "actor_label", "action", "entity_type", "entity_id", "reason", "before_redacted", "after_redacted")
SELECT "org_id", "venue_id", 'migration:0010', 'admin_access.staff_role_retired', 'admin_access', "id"::text, 'U-12: staff role removed from the product',
  jsonb_build_object('role', 'staff', 'active', true), jsonb_build_object('role', 'staff', 'active', false)
FROM off;--> statement-breakpoint
ALTER TABLE "admin_access" ADD CONSTRAINT "admin_access_no_active_staff_chk" CHECK ("admin_access"."role" <> 'staff' or "admin_access"."active" = false);
