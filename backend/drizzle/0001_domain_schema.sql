CREATE TYPE "public"."admin_role" AS ENUM('org_admin', 'venue_admin', 'staff');--> statement-breakpoint
CREATE TYPE "public"."job_state" AS ENUM('queued', 'running', 'succeeded', 'retry', 'dead');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."asset_status" AS ENUM('in_service', 'maintenance', 'retired');--> statement-breakpoint
CREATE TYPE "public"."maintenance_status" AS ENUM('scheduled', 'active', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."pricing_mode" AS ENUM('free', 'addon', 'own');--> statement-breakpoint
CREATE TYPE "public"."policy_kind" AS ENUM('venue_config', 'booking_rules', 'showup', 'cancellation', 'shift', 'hold', 'schedule', 'pricing', 'loyalty_defaults');--> statement-breakpoint
CREATE TYPE "public"."tariff_target" AS ENUM('station', 'station_type', 'game', 'accessory');--> statement-breakpoint
CREATE TYPE "public"."attention_kind" AS ENUM('missed_checkin', 'late_arrival', 'overrun', 'payment_mismatch', 'outstanding_dues', 'job_dead', 'other');--> statement-breakpoint
CREATE TYPE "public"."attention_state" AS ENUM('open', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."booking_state" AS ENUM('pending_payment', 'confirmed', 'live', 'completed', 'cancelled', 'no_show', 'expired', 'released_attention');--> statement-breakpoint
CREATE TYPE "public"."session_state" AS ENUM('live', 'completed');--> statement-breakpoint
CREATE TYPE "public"."ledger_kind" AS ENUM('earn', 'reserve', 'release', 'consume', 'forfeit', 'expire', 'adjust');--> statement-breakpoint
CREATE TYPE "public"."membership_state" AS ENUM('upcoming', 'active', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."reservation_state" AS ENUM('reserved', 'consumed', 'forfeited', 'released');--> statement-breakpoint
CREATE TYPE "public"."hold_state" AS ENUM('active', 'converted', 'expired', 'released');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('cash', 'upi', 'razorpay');--> statement-breakpoint
CREATE TYPE "public"."payment_state" AS ENUM('created', 'pending', 'captured', 'failed');--> statement-breakpoint
CREATE TYPE "public"."refund_state" AS ENUM('requested', 'processing', 'processed', 'failed');--> statement-breakpoint
CREATE TABLE "auth_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_session" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" uuid NOT NULL,
	CONSTRAINT "auth_session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "auth_step_up" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_two_factor" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" uuid NOT NULL,
	"verified" boolean DEFAULT true,
	"failed_verification_count" integer DEFAULT 0,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "auth_user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"two_factor_enabled" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "auth_verification" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "admin_access" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid,
	"role" "admin_role" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_access_role_scope_chk" CHECK (("admin_access"."role" = 'org_admin') = ("admin_access"."venue_id" is null))
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid,
	"venue_id" uuid,
	"actor_user_id" uuid,
	"actor_label" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"reason" text,
	"before_redacted" jsonb,
	"after_redacted" jsonb,
	"correlation_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" "run_status" DEFAULT 'queued' NOT NULL,
	"object_key" text,
	"checksum_sha256" text,
	"size_bytes" bigint,
	"retention_until" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"phone_normalized" text,
	"email_normalized" text,
	"notes" text,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "customers_venue_id_uq" UNIQUE("venue_id","id")
);
--> statement-breakpoint
CREATE TABLE "export_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"export_type" text NOT NULL,
	"format" text NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "run_status" DEFAULT 'queued' NOT NULL,
	"object_key" text,
	"checksum" text,
	"row_count" integer,
	"actor_user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "export_runs_format_chk" CHECK ("export_runs"."format" in ('csv','xlsx'))
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid,
	"actor_user_id" uuid NOT NULL,
	"route" text NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"response_status" smallint,
	"response_ref" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"state" "job_state" DEFAULT 'queued' NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid,
	"venue_id" uuid,
	"kind" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"state" "job_state" DEFAULT 'queued' NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"report_type" text NOT NULL,
	"business_date" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"status" "run_status" DEFAULT 'queued' NOT NULL,
	"object_key" text,
	"checksum" text,
	"row_count" integer,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "venues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"timezone" text NOT NULL,
	"currency" char(3) DEFAULT 'INR' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "venues_org_id_uq" UNIQUE("org_id","id"),
	CONSTRAINT "venues_currency_chk" CHECK ("venues"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"signature_verified" boolean NOT NULL,
	"payload_redacted" jsonb,
	"processing_status" text DEFAULT 'received' NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "accessories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"pricing_mode" "pricing_mode" DEFAULT 'free' NOT NULL,
	"total_qty" integer DEFAULT 0 NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "accessories_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "accessories_qty_chk" CHECK ("accessories"."total_qty" >= 0)
);
--> statement-breakpoint
CREATE TABLE "accessory_station" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"accessory_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "asset_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "asset_categories_venue_id_uq" UNIQUE("venue_id","id")
);
--> statement-breakpoint
CREATE TABLE "asset_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"station_id" uuid,
	"accessory_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_links_one_target_chk" CHECK (("asset_links"."station_id" is not null)::int + ("asset_links"."accessory_id" is not null)::int = 1)
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"serial" text,
	"purchase_date" date,
	"cost_minor" bigint,
	"warranty_end" date,
	"condition" text,
	"status" "asset_status" DEFAULT 'in_service' NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "assets_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "assets_cost_chk" CHECK ("assets"."cost_minor" is null or "assets"."cost_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "game_station" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"pricing_mode" "pricing_mode" DEFAULT 'free' NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "games_venue_id_uq" UNIQUE("venue_id","id")
);
--> statement-breakpoint
CREATE TABLE "maintenance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"station_id" uuid,
	"accessory_id" uuid,
	"asset_id" uuid,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"qty" integer,
	"reason" text NOT NULL,
	"status" "maintenance_status" DEFAULT 'scheduled' NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "maintenance_interval_chk" CHECK ("maintenance"."end_at" > "maintenance"."start_at"),
	CONSTRAINT "maintenance_one_target_chk" CHECK (("maintenance"."station_id" is not null)::int + ("maintenance"."accessory_id" is not null)::int + ("maintenance"."asset_id" is not null)::int = 1),
	CONSTRAINT "maintenance_qty_chk" CHECK (("maintenance"."accessory_id" is null and "maintenance"."qty" is null) or ("maintenance"."accessory_id" is not null and "maintenance"."qty" > 0))
);
--> statement-breakpoint
CREATE TABLE "station_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "station_types_venue_id_uq" UNIQUE("venue_id","id")
);
--> statement-breakpoint
CREATE TABLE "stations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"label" text NOT NULL,
	"max_players" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"asset_id" uuid,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "stations_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "stations_max_players_chk" CHECK ("stations"."max_players" > 0)
);
--> statement-breakpoint
CREATE TABLE "policy_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"kind" "policy_kind" NOT NULL,
	"version_no" integer NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"payload" jsonb NOT NULL,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_versions_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "policy_versions_no_chk" CHECK ("policy_versions"."version_no" > 0)
);
--> statement-breakpoint
CREATE TABLE "schedule_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"policy_version_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"closed" boolean DEFAULT true NOT NULL,
	"opens_local" time,
	"closes_local" time,
	"label" text,
	CONSTRAINT "schedule_exceptions_range_chk" CHECK ("schedule_exceptions"."end_date" >= "schedule_exceptions"."start_date"),
	CONSTRAINT "schedule_exceptions_hours_chk" CHECK ("schedule_exceptions"."closed" or ("schedule_exceptions"."opens_local" is not null and "schedule_exceptions"."closes_local" is not null))
);
--> statement-breakpoint
CREATE TABLE "tariff_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"tariff_version_id" uuid NOT NULL,
	"target_kind" "tariff_target" NOT NULL,
	"target_id" uuid NOT NULL,
	"player_count" integer,
	"duration_minutes" integer NOT NULL,
	"amount_minor" bigint NOT NULL,
	"mode" text DEFAULT 'base' NOT NULL,
	CONSTRAINT "tariff_lines_duration_chk" CHECK ("tariff_lines"."duration_minutes" > 0),
	CONSTRAINT "tariff_lines_amount_chk" CHECK ("tariff_lines"."amount_minor" >= 0),
	CONSTRAINT "tariff_lines_players_chk" CHECK ("tariff_lines"."player_count" is null or "tariff_lines"."player_count" > 0),
	CONSTRAINT "tariff_lines_mode_chk" CHECK ("tariff_lines"."mode" in ('base','addon','own'))
);
--> statement-breakpoint
CREATE TABLE "tariff_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tariff_versions_venue_id_uq" UNIQUE("venue_id","id")
);
--> statement-breakpoint
CREATE TABLE "weekly_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"policy_version_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"opens_local" time NOT NULL,
	"closes_local" time NOT NULL,
	"overnight" boolean DEFAULT false NOT NULL,
	CONSTRAINT "weekly_hours_weekday_chk" CHECK ("weekly_hours"."weekday" between 0 and 6),
	CONSTRAINT "weekly_hours_order_chk" CHECK ("weekly_hours"."overnight" or "weekly_hours"."closes_local" > "weekly_hours"."opens_local")
);
--> statement-breakpoint
CREATE TABLE "accessory_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid,
	"maintenance_id" uuid,
	"accessory_id" uuid NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"qty" integer DEFAULT 1 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "acc_alloc_interval_chk" CHECK ("accessory_allocations"."end_at" > "accessory_allocations"."start_at"),
	CONSTRAINT "acc_alloc_qty_chk" CHECK ("accessory_allocations"."qty" > 0),
	CONSTRAINT "acc_alloc_one_owner_chk" CHECK (("accessory_allocations"."booking_id" is not null)::int + ("accessory_allocations"."maintenance_id" is not null)::int = 1),
	CONSTRAINT "acc_alloc_booking_qty_chk" CHECK ("accessory_allocations"."booking_id" is null or "accessory_allocations"."qty" = 1)
);
--> statement-breakpoint
CREATE TABLE "attention_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid,
	"session_id" uuid,
	"payment_id" uuid,
	"kind" "attention_kind" NOT NULL,
	"state" "attention_state" DEFAULT 'open' NOT NULL,
	"dedupe_key" text NOT NULL,
	"reason" text,
	"resolution" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attention_target_chk" CHECK ("attention_cases"."booking_id" is not null or "attention_cases"."session_id" is not null or "attention_cases"."payment_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "booking_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" text DEFAULT 'late_arrival_full_duration' NOT NULL,
	"old_start_at" timestamp with time zone NOT NULL,
	"old_end_at" timestamp with time zone NOT NULL,
	"new_start_at" timestamp with time zone NOT NULL,
	"new_end_at" timestamp with time zone NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booking_shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"old_start_at" timestamp with time zone NOT NULL,
	"old_end_at" timestamp with time zone NOT NULL,
	"new_start_at" timestamp with time zone NOT NULL,
	"new_end_at" timestamp with time zone NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_shifts_later_chk" CHECK ("booking_shifts"."new_start_at" > "booking_shifts"."old_start_at" and ("booking_shifts"."new_end_at" - "booking_shifts"."new_start_at") = ("booking_shifts"."old_end_at" - "booking_shifts"."old_start_at"))
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"game_id" uuid,
	"accessory_id" uuid,
	"players" integer NOT NULL,
	"original_start_at" timestamp with time zone NOT NULL,
	"original_end_at" timestamp with time zone NOT NULL,
	"scheduled_start_at" timestamp with time zone NOT NULL,
	"scheduled_end_at" timestamp with time zone NOT NULL,
	"reserved_minutes" integer NOT NULL,
	"state" "booking_state" NOT NULL,
	"quote_id" uuid NOT NULL,
	"policy_version_id" uuid,
	"shift_count" integer DEFAULT 0 NOT NULL,
	"walk_in" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "bookings_interval_chk" CHECK ("bookings"."scheduled_end_at" > "bookings"."scheduled_start_at" and "bookings"."original_end_at" > "bookings"."original_start_at"),
	CONSTRAINT "bookings_shift_count_chk" CHECK ("bookings"."shift_count" between 0 and 1),
	CONSTRAINT "bookings_players_chk" CHECK ("bookings"."players" > 0 and "bookings"."reserved_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "quote_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"kind" text NOT NULL,
	"target_snapshot" jsonb NOT NULL,
	"paid_minutes" integer DEFAULT 0 NOT NULL,
	"reward_minutes" integer DEFAULT 0 NOT NULL,
	"amount_minor" bigint NOT NULL,
	"discount_minor" bigint DEFAULT 0 NOT NULL,
	"provenance" jsonb,
	CONSTRAINT "quote_lines_nonneg_chk" CHECK ("quote_lines"."amount_minor" >= 0 and "quote_lines"."discount_minor" >= 0 and "quote_lines"."paid_minutes" >= 0 and "quote_lines"."reward_minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"game_id" uuid,
	"accessory_id" uuid,
	"players" integer NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"duration_minutes" integer NOT NULL,
	"currency" char(3) NOT NULL,
	"total_minor" bigint NOT NULL,
	"resource_snapshot" jsonb NOT NULL,
	"policy_versions" jsonb NOT NULL,
	"evaluation_trace" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotes_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "quotes_total_chk" CHECK ("quotes"."total_minor" >= 0),
	CONSTRAINT "quotes_duration_chk" CHECK ("quotes"."duration_minutes" > 0 and "quotes"."players" > 0)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"actual_arrival_at" timestamp with time zone,
	"actual_start_at" timestamp with time zone,
	"actual_end_at" timestamp with time zone,
	"state" "session_state" DEFAULT 'live' NOT NULL,
	"completion_key" text,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "sessions_end_chk" CHECK ("sessions"."actual_end_at" is null or "sessions"."actual_start_at" is null or "sessions"."actual_end_at" >= "sessions"."actual_start_at")
);
--> statement-breakpoint
CREATE TABLE "station_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid,
	"maintenance_id" uuid,
	"station_id" uuid NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "station_alloc_interval_chk" CHECK ("station_allocations"."end_at" > "station_allocations"."start_at"),
	CONSTRAINT "station_alloc_one_owner_chk" CHECK (("station_allocations"."booking_id" is not null)::int + ("station_allocations"."maintenance_id" is not null)::int = 1)
);
--> statement-breakpoint
CREATE TABLE "benefit_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"grant_id" uuid,
	"loyalty_version_id" uuid,
	"booking_id" uuid,
	"kind" "ledger_kind" NOT NULL,
	"minutes_delta" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "benefit_progress" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"loyalty_version_id" uuid,
	"membership_rule_id" uuid,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"paid_minutes" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "benefit_progress_one_source_chk" CHECK (("benefit_progress"."loyalty_version_id" is not null)::int + ("benefit_progress"."membership_rule_id" is not null)::int = 1),
	CONSTRAINT "benefit_progress_window_chk" CHECK ("benefit_progress"."window_end" > "benefit_progress"."window_start" and "benefit_progress"."paid_minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "customer_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"is_default_plan" boolean DEFAULT false NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"state" "membership_state" NOT NULL,
	"renewal_consent_id" uuid,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_memberships_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "customer_memberships_end_chk" CHECK ("customer_memberships"."ends_at" is null or "customer_memberships"."ends_at" > "customer_memberships"."starts_at"),
	CONSTRAINT "customer_memberships_default_end_chk" CHECK (not "customer_memberships"."is_default_plan" or "customer_memberships"."ends_at" is null)
);
--> statement-breakpoint
CREATE TABLE "loyalty_programs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "loyalty_programs_venue_id_uq" UNIQUE("venue_id","id")
);
--> statement-breakpoint
CREATE TABLE "loyalty_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"program_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"threshold_minutes" integer NOT NULL,
	"reward_minutes" integer NOT NULL,
	"period_days" integer NOT NULL,
	"expiry_days" integer NOT NULL,
	"repeatable" boolean DEFAULT false NOT NULL,
	"predicate" jsonb NOT NULL,
	"coverage" jsonb NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loyalty_versions_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "loyalty_versions_positive_chk" CHECK ("loyalty_versions"."threshold_minutes" > 0 and "loyalty_versions"."reward_minutes" > 0 and "loyalty_versions"."period_days" > 0 and "loyalty_versions"."expiry_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "membership_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "membership_plans_venue_id_uq" UNIQUE("venue_id","id")
);
--> statement-breakpoint
CREATE TABLE "membership_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"rule_kind" text NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"predicate" jsonb NOT NULL,
	"effect" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "membership_rules_kind_chk" CHECK ("membership_rules"."rule_kind" in ('access','discount','special_tariff','included','earn'))
);
--> statement-breakpoint
CREATE TABLE "membership_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"price_minor" bigint DEFAULT 0 NOT NULL,
	"validity_days" integer,
	"stackable" boolean DEFAULT false NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_versions_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "membership_versions_price_chk" CHECK ("membership_versions"."price_minor" >= 0 and ("membership_versions"."validity_days" is null or "membership_versions"."validity_days" > 0))
);
--> statement-breakpoint
CREATE TABLE "renewal_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"provider_mandate_id" text NOT NULL,
	"scope" text NOT NULL,
	"consent_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"evidence_ref" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "renewal_consents_provider_mandate_id_unique" UNIQUE("provider_mandate_id"),
	CONSTRAINT "renewal_consents_venue_id_uq" UNIQUE("venue_id","id")
);
--> statement-breakpoint
CREATE TABLE "reward_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"loyalty_version_id" uuid,
	"membership_rule_id" uuid,
	"earned_minutes" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"source_event_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reward_grants_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "reward_grants_minutes_chk" CHECK ("reward_grants"."earned_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "reward_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"minutes" integer NOT NULL,
	"state" "reservation_state" DEFAULT 'reserved' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reward_reservations_minutes_chk" CHECK ("reward_reservations"."minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "booking_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"state" "hold_state" DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"payment_order_id" uuid,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_closings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"expected_cash_minor" bigint NOT NULL,
	"actual_cash_minor" bigint NOT NULL,
	"difference_minor" bigint NOT NULL,
	"snapshot" jsonb NOT NULL,
	"reason" text,
	"actor_user_id" uuid NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_closings_cash_chk" CHECK ("daily_closings"."expected_cash_minor" >= 0 and "daily_closings"."actual_cash_minor" >= 0 and "daily_closings"."difference_minor" = "daily_closings"."actual_cash_minor" - "daily_closings"."expected_cash_minor")
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"category" text NOT NULL,
	"business_date" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"method" "payment_method" NOT NULL,
	"receipt_ref" text,
	"reversal_of_id" uuid,
	"created_by" uuid,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "expenses_amount_chk" CHECK ("expenses"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"description" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	CONSTRAINT "invoice_lines_amount_chk" CHECK ("invoice_lines"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"booking_id" uuid,
	"membership_id" uuid,
	"number" text NOT NULL,
	"kind" text DEFAULT 'invoice' NOT NULL,
	"corrects_invoice_id" uuid,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"issued_snapshot" jsonb NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "invoices_kind_chk" CHECK ("invoices"."kind" in ('invoice','credit_note','receipt')),
	CONSTRAINT "invoices_amount_chk" CHECK ("invoices"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payment_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid,
	"membership_id" uuid,
	"expected_amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"method" "payment_method" NOT NULL,
	"provider_order_id" text,
	"state" "payment_state" DEFAULT 'created' NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_orders_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "payment_orders_target_chk" CHECK (("payment_orders"."booking_id" is not null)::int + ("payment_orders"."membership_id" is not null)::int = 1),
	CONSTRAINT "payment_orders_amount_chk" CHECK ("payment_orders"."expected_amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"order_id" uuid,
	"booking_id" uuid,
	"membership_id" uuid,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"method" "payment_method" NOT NULL,
	"provider_payment_id" text,
	"state" "payment_state" NOT NULL,
	"captured_at" timestamp with time zone,
	"recorded_by" uuid,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "payments_amount_chk" CHECK ("payments"."amount_minor" >= 0),
	CONSTRAINT "payments_target_chk" CHECK ("payments"."booking_id" is not null or "payments"."membership_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"fee_snapshot" jsonb,
	"provider_refund_id" text,
	"state" "refund_state" DEFAULT 'requested' NOT NULL,
	"reason" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"requested_by" uuid,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_amount_chk" CHECK ("refunds"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "auth_account" ADD CONSTRAINT "auth_account_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_step_up" ADD CONSTRAINT "auth_step_up_session_id_auth_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_step_up" ADD CONSTRAINT "auth_step_up_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_two_factor" ADD CONSTRAINT "auth_two_factor_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_access" ADD CONSTRAINT "admin_access_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_access" ADD CONSTRAINT "admin_access_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_access" ADD CONSTRAINT "admin_access_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_runs" ADD CONSTRAINT "export_runs_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_runs" ADD CONSTRAINT "report_runs_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accessories" ADD CONSTRAINT "accessories_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accessory_station" ADD CONSTRAINT "accessory_station_acc_fk" FOREIGN KEY ("venue_id","accessory_id") REFERENCES "public"."accessories"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accessory_station" ADD CONSTRAINT "accessory_station_station_fk" FOREIGN KEY ("venue_id","station_id") REFERENCES "public"."stations"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_links" ADD CONSTRAINT "asset_links_asset_fk" FOREIGN KEY ("venue_id","asset_id") REFERENCES "public"."assets"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_links" ADD CONSTRAINT "asset_links_station_fk" FOREIGN KEY ("venue_id","station_id") REFERENCES "public"."stations"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_links" ADD CONSTRAINT "asset_links_acc_fk" FOREIGN KEY ("venue_id","accessory_id") REFERENCES "public"."accessories"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_category_fk" FOREIGN KEY ("venue_id","category_id") REFERENCES "public"."asset_categories"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_station" ADD CONSTRAINT "game_station_game_fk" FOREIGN KEY ("venue_id","game_id") REFERENCES "public"."games"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_station" ADD CONSTRAINT "game_station_station_fk" FOREIGN KEY ("venue_id","station_id") REFERENCES "public"."stations"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_station_fk" FOREIGN KEY ("venue_id","station_id") REFERENCES "public"."stations"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_acc_fk" FOREIGN KEY ("venue_id","accessory_id") REFERENCES "public"."accessories"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_asset_fk" FOREIGN KEY ("venue_id","asset_id") REFERENCES "public"."assets"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_types" ADD CONSTRAINT "station_types_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stations" ADD CONSTRAINT "stations_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stations" ADD CONSTRAINT "stations_type_fk" FOREIGN KEY ("venue_id","type_id") REFERENCES "public"."station_types"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stations" ADD CONSTRAINT "stations_asset_fk" FOREIGN KEY ("venue_id","asset_id") REFERENCES "public"."assets"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_versions" ADD CONSTRAINT "policy_versions_actor_user_id_auth_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_versions" ADD CONSTRAINT "policy_versions_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_exceptions" ADD CONSTRAINT "schedule_exceptions_pv_fk" FOREIGN KEY ("venue_id","policy_version_id") REFERENCES "public"."policy_versions"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tariff_lines" ADD CONSTRAINT "tariff_lines_tv_fk" FOREIGN KEY ("venue_id","tariff_version_id") REFERENCES "public"."tariff_versions"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tariff_versions" ADD CONSTRAINT "tariff_versions_actor_user_id_auth_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tariff_versions" ADD CONSTRAINT "tariff_versions_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_hours" ADD CONSTRAINT "weekly_hours_pv_fk" FOREIGN KEY ("venue_id","policy_version_id") REFERENCES "public"."policy_versions"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accessory_allocations" ADD CONSTRAINT "acc_alloc_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accessory_allocations" ADD CONSTRAINT "acc_alloc_maint_fk" FOREIGN KEY ("venue_id","maintenance_id") REFERENCES "public"."maintenance"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accessory_allocations" ADD CONSTRAINT "acc_alloc_acc_fk" FOREIGN KEY ("venue_id","accessory_id") REFERENCES "public"."accessories"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attention_cases" ADD CONSTRAINT "attention_cases_resolved_by_auth_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attention_cases" ADD CONSTRAINT "attention_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attention_cases" ADD CONSTRAINT "attention_session_fk" FOREIGN KEY ("venue_id","session_id") REFERENCES "public"."sessions"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_adjustments" ADD CONSTRAINT "booking_adjustments_actor_user_id_auth_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_adjustments" ADD CONSTRAINT "booking_adjustments_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_shifts" ADD CONSTRAINT "booking_shifts_actor_user_id_auth_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_shifts" ADD CONSTRAINT "booking_shifts_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_station_fk" FOREIGN KEY ("venue_id","station_id") REFERENCES "public"."stations"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_game_fk" FOREIGN KEY ("venue_id","game_id") REFERENCES "public"."games"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_accessory_fk" FOREIGN KEY ("venue_id","accessory_id") REFERENCES "public"."accessories"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_quote_fk" FOREIGN KEY ("venue_id","quote_id") REFERENCES "public"."quotes"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_policy_fk" FOREIGN KEY ("venue_id","policy_version_id") REFERENCES "public"."policy_versions"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_quote_fk" FOREIGN KEY ("venue_id","quote_id") REFERENCES "public"."quotes"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_station_fk" FOREIGN KEY ("venue_id","station_id") REFERENCES "public"."stations"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_allocations" ADD CONSTRAINT "station_alloc_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_allocations" ADD CONSTRAINT "station_alloc_maint_fk" FOREIGN KEY ("venue_id","maintenance_id") REFERENCES "public"."maintenance"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_allocations" ADD CONSTRAINT "station_alloc_station_fk" FOREIGN KEY ("venue_id","station_id") REFERENCES "public"."stations"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_ledger" ADD CONSTRAINT "benefit_ledger_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_ledger" ADD CONSTRAINT "benefit_ledger_grant_fk" FOREIGN KEY ("venue_id","grant_id") REFERENCES "public"."reward_grants"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_ledger" ADD CONSTRAINT "benefit_ledger_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_progress" ADD CONSTRAINT "benefit_progress_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_progress" ADD CONSTRAINT "benefit_progress_lv_fk" FOREIGN KEY ("venue_id","loyalty_version_id") REFERENCES "public"."loyalty_versions"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_memberships" ADD CONSTRAINT "customer_memberships_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_memberships" ADD CONSTRAINT "customer_memberships_version_fk" FOREIGN KEY ("venue_id","version_id") REFERENCES "public"."membership_versions"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_memberships" ADD CONSTRAINT "customer_memberships_consent_fk" FOREIGN KEY ("venue_id","renewal_consent_id") REFERENCES "public"."renewal_consents"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_versions" ADD CONSTRAINT "loyalty_versions_program_fk" FOREIGN KEY ("venue_id","program_id") REFERENCES "public"."loyalty_programs"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_rules" ADD CONSTRAINT "membership_rules_version_fk" FOREIGN KEY ("venue_id","version_id") REFERENCES "public"."membership_versions"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_versions" ADD CONSTRAINT "membership_versions_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_versions" ADD CONSTRAINT "membership_versions_plan_fk" FOREIGN KEY ("venue_id","plan_id") REFERENCES "public"."membership_plans"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "renewal_consents" ADD CONSTRAINT "renewal_consents_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_grants" ADD CONSTRAINT "reward_grants_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_grants" ADD CONSTRAINT "reward_grants_lv_fk" FOREIGN KEY ("venue_id","loyalty_version_id") REFERENCES "public"."loyalty_versions"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_reservations" ADD CONSTRAINT "reward_reservations_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_reservations" ADD CONSTRAINT "reward_reservations_grant_fk" FOREIGN KEY ("venue_id","grant_id") REFERENCES "public"."reward_grants"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_holds" ADD CONSTRAINT "booking_holds_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_holds" ADD CONSTRAINT "booking_holds_order_fk" FOREIGN KEY ("venue_id","payment_order_id") REFERENCES "public"."payment_orders"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_closings" ADD CONSTRAINT "daily_closings_actor_user_id_auth_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_closings" ADD CONSTRAINT "daily_closings_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_fk" FOREIGN KEY ("venue_id","invoice_id") REFERENCES "public"."invoices"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_membership_fk" FOREIGN KEY ("venue_id","membership_id") REFERENCES "public"."customer_memberships"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_membership_fk" FOREIGN KEY ("venue_id","membership_id") REFERENCES "public"."customer_memberships"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_auth_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_fk" FOREIGN KEY ("venue_id","order_id") REFERENCES "public"."payment_orders"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_membership_fk" FOREIGN KEY ("venue_id","membership_id") REFERENCES "public"."customer_memberships"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_auth_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_fk" FOREIGN KEY ("venue_id","payment_id") REFERENCES "public"."payments"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_account_user_idx" ON "auth_account" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_account_provider_uq" ON "auth_account" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "auth_session_user_idx" ON "auth_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_step_up_session_idx" ON "auth_step_up" USING btree ("session_id","verified_at");--> statement-breakpoint
CREATE INDEX "auth_two_factor_secret_idx" ON "auth_two_factor" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "auth_two_factor_user_idx" ON "auth_two_factor" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_verification_identifier_idx" ON "auth_verification" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "admin_access_scope_uq" ON "admin_access" USING btree ("user_id","org_id",coalesce("venue_id", '00000000-0000-0000-0000-000000000000'::uuid));--> statement-breakpoint
CREATE INDEX "admin_access_user_idx" ON "admin_access" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "audit_events_tenant_time_idx" ON "audit_events" USING btree ("org_id","venue_id","occurred_at");--> statement-breakpoint
CREATE INDEX "audit_events_entity_idx" ON "audit_events" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "backup_runs_started_idx" ON "backup_runs" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "customers_phone_idx" ON "customers" USING btree ("venue_id","phone_normalized");--> statement-breakpoint
CREATE INDEX "customers_email_idx" ON "customers" USING btree ("venue_id","email_normalized");--> statement-breakpoint
CREATE UNIQUE INDEX "idempotency_scope_uq" ON "idempotency_keys" USING btree ("org_id","actor_user_id","route","key");--> statement-breakpoint
CREATE INDEX "idempotency_expiry_idx" ON "idempotency_keys" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "job_runs_dedupe_uq" ON "job_runs" USING btree ("kind","dedupe_key");--> statement-breakpoint
CREATE INDEX "job_runs_state_run_idx" ON "job_runs" USING btree ("state","run_at");--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_dedupe_uq" ON "outbox" USING btree ("kind","dedupe_key");--> statement-breakpoint
CREATE INDEX "outbox_state_run_idx" ON "outbox" USING btree ("state","run_at");--> statement-breakpoint
CREATE UNIQUE INDEX "report_runs_logical_uq" ON "report_runs" USING btree ("venue_id","report_type","business_date","revision");--> statement-breakpoint
CREATE INDEX "venues_org_idx" ON "venues" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_events_provider_event_uq" ON "webhook_events" USING btree ("provider","event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "accessories_name_uq" ON "accessories" USING btree ("venue_id","name") WHERE "accessories"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "accessory_station_pair_uq" ON "accessory_station" USING btree ("accessory_id","station_id");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_categories_name_uq" ON "asset_categories" USING btree ("venue_id","name") WHERE "asset_categories"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_links_active_uq" ON "asset_links" USING btree ("asset_id") WHERE "asset_links"."active";--> statement-breakpoint
CREATE UNIQUE INDEX "assets_serial_uq" ON "assets" USING btree ("venue_id","serial") WHERE "assets"."serial" is not null and "assets"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "game_station_pair_uq" ON "game_station" USING btree ("game_id","station_id");--> statement-breakpoint
CREATE UNIQUE INDEX "games_name_uq" ON "games" USING btree ("venue_id","name") WHERE "games"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "maintenance_time_idx" ON "maintenance" USING btree ("venue_id","start_at");--> statement-breakpoint
CREATE UNIQUE INDEX "station_types_name_uq" ON "station_types" USING btree ("venue_id","name") WHERE "station_types"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "stations_label_uq" ON "stations" USING btree ("venue_id","label") WHERE "stations"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "stations_type_idx" ON "stations" USING btree ("venue_id","type_id");--> statement-breakpoint
CREATE UNIQUE INDEX "policy_versions_kind_no_uq" ON "policy_versions" USING btree ("venue_id","kind","version_no");--> statement-breakpoint
CREATE INDEX "policy_versions_effective_idx" ON "policy_versions" USING btree ("venue_id","kind","effective_at");--> statement-breakpoint
CREATE INDEX "schedule_exceptions_range_idx" ON "schedule_exceptions" USING btree ("venue_id","start_date","end_date");--> statement-breakpoint
CREATE UNIQUE INDEX "tariff_lines_key_uq" ON "tariff_lines" USING btree ("tariff_version_id","target_kind","target_id","mode",coalesce("player_count", 0),"duration_minutes");--> statement-breakpoint
CREATE UNIQUE INDEX "tariff_versions_no_uq" ON "tariff_versions" USING btree ("venue_id","version_no");--> statement-breakpoint
CREATE INDEX "weekly_hours_pv_idx" ON "weekly_hours" USING btree ("policy_version_id","weekday");--> statement-breakpoint
CREATE INDEX "acc_alloc_active_idx" ON "accessory_allocations" USING btree ("accessory_id","start_at","end_at") WHERE "accessory_allocations"."active";--> statement-breakpoint
CREATE UNIQUE INDEX "attention_open_dedupe_uq" ON "attention_cases" USING btree ("venue_id","dedupe_key") WHERE "attention_cases"."state" = 'open';--> statement-breakpoint
CREATE INDEX "attention_state_idx" ON "attention_cases" USING btree ("venue_id","state","kind");--> statement-breakpoint
CREATE INDEX "booking_adjustments_booking_idx" ON "booking_adjustments" USING btree ("booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_shifts_one_success_uq" ON "booking_shifts" USING btree ("booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_reference_uq" ON "bookings" USING btree ("venue_id","reference");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_quote_uq" ON "bookings" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "bookings_venue_start_state_idx" ON "bookings" USING btree ("venue_id","scheduled_start_at","state");--> statement-breakpoint
CREATE INDEX "bookings_customer_idx" ON "bookings" USING btree ("venue_id","customer_id");--> statement-breakpoint
CREATE INDEX "bookings_station_idx" ON "bookings" USING btree ("venue_id","station_id","scheduled_start_at");--> statement-breakpoint
CREATE UNIQUE INDEX "quote_lines_no_uq" ON "quote_lines" USING btree ("quote_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_booking_uq" ON "sessions" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "station_alloc_active_idx" ON "station_allocations" USING btree ("station_id","start_at","end_at") WHERE "station_allocations"."active";--> statement-breakpoint
CREATE UNIQUE INDEX "station_alloc_booking_active_uq" ON "station_allocations" USING btree ("booking_id") WHERE "station_allocations"."active" and "station_allocations"."booking_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "benefit_ledger_idem_uq" ON "benefit_ledger" USING btree ("venue_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "benefit_ledger_customer_idx" ON "benefit_ledger" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "benefit_progress_window_uq" ON "benefit_progress" USING btree ("customer_id",coalesce("loyalty_version_id", "membership_rule_id"),"window_start");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_memberships_default_uq" ON "customer_memberships" USING btree ("customer_id") WHERE "customer_memberships"."is_default_plan";--> statement-breakpoint
CREATE INDEX "customer_memberships_customer_end_idx" ON "customer_memberships" USING btree ("customer_id","ends_at");--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_programs_name_uq" ON "loyalty_programs" USING btree ("venue_id","name") WHERE "loyalty_programs"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_versions_no_uq" ON "loyalty_versions" USING btree ("program_id","version_no");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_plans_default_uq" ON "membership_plans" USING btree ("venue_id") WHERE "membership_plans"."is_default" and "membership_plans"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "membership_plans_name_uq" ON "membership_plans" USING btree ("venue_id","name") WHERE "membership_plans"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "membership_rules_version_idx" ON "membership_rules" USING btree ("version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_versions_no_uq" ON "membership_versions" USING btree ("plan_id","version_no");--> statement-breakpoint
CREATE UNIQUE INDEX "reward_grants_source_uq" ON "reward_grants" USING btree ("venue_id","source_event_key");--> statement-breakpoint
CREATE INDEX "reward_grants_customer_idx" ON "reward_grants" USING btree ("customer_id","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reward_reservations_pair_uq" ON "reward_reservations" USING btree ("booking_id","grant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_holds_active_uq" ON "booking_holds" USING btree ("booking_id") WHERE "booking_holds"."state" = 'active';--> statement-breakpoint
CREATE INDEX "booking_holds_expiry_idx" ON "booking_holds" USING btree ("state","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "daily_closings_rev_uq" ON "daily_closings" USING btree ("venue_id","business_date","revision");--> statement-breakpoint
CREATE INDEX "expenses_date_idx" ON "expenses" USING btree ("venue_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_lines_no_uq" ON "invoice_lines" USING btree ("invoice_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_number_uq" ON "invoices" USING btree ("venue_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_orders_provider_uq" ON "payment_orders" USING btree ("provider_order_id") WHERE "payment_orders"."provider_order_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_provider_uq" ON "payments" USING btree ("provider_payment_id") WHERE "payments"."provider_payment_id" is not null;--> statement-breakpoint
CREATE INDEX "payments_booking_idx" ON "payments" USING btree ("venue_id","booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_provider_uq" ON "refunds" USING btree ("provider_refund_id") WHERE "refunds"."provider_refund_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_idem_uq" ON "refunds" USING btree ("venue_id","idempotency_key");