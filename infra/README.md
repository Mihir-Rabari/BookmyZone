# infra

Placeholder for deployment assets (EC2 supervisor config, reverse proxy, IAM policy templates). Nothing here has been provisioned or executed; see docs/backend/deployment.md and BLOCKERS.md. Deployment work belongs to a later feature.

## Backups (FEAT-004)
`backend/scripts/backup.mjs` writes a pg_dump custom-format file, a manifest with exact row counts and a SHA-256 into `BACKUP_DIR` and records a `backup_runs` row. `backend/scripts/restore-rehearsal.mjs` restores the newest backup into a scratch database, compares row and schema object counts with the manifest and drops the scratch database (exit code 1 on any mismatch). Both need pg_dump/pg_restore 17 (`PG_BIN_DIR` or PATH). These scripts use a local directory only.

## Storage-backed backups and exports (FEAT-003, round 2)
The API now writes backups and exports through an `ObjectStorage` port: local directory by default, S3 when `BACKUP_S3_BUCKET` / `EXPORT_S3_BUCKET` are set (`S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`, `S3_REGION`, `S3_SSE_KMS_KEY_ID`, optional `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY`; otherwise the AWS default credential chain). The in-app scheduler enqueues job `backup_daily` once per UTC day (`BACKUP_JOB_ENABLED`, `BACKUP_RETENTION_DAYS`, `BACKUP_STALE_AFTER_HOURS`); each run writes `backup_runs`. Operators can also run `node dist/cli/backup.js run` and `node dist/cli/backup.js rehearse [name]` (same env as the API). The rehearsal compares the SHA-256 in the manifest, the object metadata and `backup_runs` with the downloaded dump before restoring. Verified only against a local S3-compatible stub, not real AWS S3/KMS (BLOCKERS B-005). Mail: `SMTP_URL`, `MAIL_FROM` (BLOCKERS B-003).

`infra/sandbox-podman.sh` runs podman inside the restricted authoring sandbox (see FINAL_VERIFICATION.md); it is not needed on a normal Docker host.
