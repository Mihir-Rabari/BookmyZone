// Operator CLI for the storage-backed backup path: `node dist/cli/backup.js run|rehearse [name]`.
// Reads the same environment as the API (DATABASE_URL, BACKUP_S3_BUCKET, S3_*, BACKUP_DIR, PG_BIN_DIR, ...).
import { ClockService } from '../common/clock';
import { loadConfig } from '../config/validation';
import { createBackupStorage } from '../integrations/storage/storage.module';
import { BackupService } from '../modules/backups/backup.service';

async function main(): Promise<number> {
  const [cmd, name] = process.argv.slice(2);
  const config = loadConfig();
  const svc = new BackupService(config, createBackupStorage(config), new ClockService());
  if (cmd === 'run') {
    console.log(JSON.stringify({ ok: true, ...(await svc.runBackup()) }));
    return 0;
  }
  if (cmd === 'rehearse') {
    const report = await svc.rehearse(name);
    console.log(JSON.stringify(report));
    return report.ok ? 0 : 1;
  }
  console.error('usage: backup.js run | rehearse [backup-name]');
  return 2;
}

main().then((c) => process.exit(c), (e: Error) => { console.error(`backup failed: ${e.message}`); process.exit(1); });
