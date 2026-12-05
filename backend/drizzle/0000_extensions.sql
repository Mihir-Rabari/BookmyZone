-- Hand-written (custom) migration: required PostgreSQL extensions.
-- btree_gist: lets the exclusion constraint on station_allocations combine uuid equality with range overlap.
CREATE EXTENSION IF NOT EXISTS btree_gist;
