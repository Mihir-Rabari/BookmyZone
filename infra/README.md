# infra

Placeholder for deployment assets (EC2 supervisor config, reverse proxy, IAM policy templates). Nothing here has been provisioned or executed; see docs/backend/deployment.md and BLOCKERS.md. Deployment work belongs to a later feature.

## Backups (FEAT-004)
`backend/scripts/backup.mjs` writes a pg_dump custom-format file, a manifest with exact row counts and a SHA-256 into `BACKUP_DIR` and records a `backup_runs` row. `backend/scripts/restore-rehearsal.mjs` restores the newest backup into a scratch database, compares row and schema object counts with the manifest and drops the scratch database (exit code 1 on any mismatch). Both need pg_dump/pg_restore 17 (`PG_BIN_DIR` or PATH). Nothing schedules them and nothing uploads to S3; see BLOCKERS B-005 and B-014.
