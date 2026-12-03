import { Global, Module } from '@nestjs/common';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { LocalFsStorage } from './local-storage';
import { BACKUP_STORAGE, EXPORT_STORAGE, type ObjectStorage } from './object-storage';
import { S3Storage } from './s3-storage';

export function createBackupStorage(c: AppConfig): ObjectStorage {
  return c.backupS3Bucket
    ? new S3Storage({ bucket: c.backupS3Bucket, prefix: c.backupS3Prefix, s3: c.s3 })
    : new LocalFsStorage(c.backupDir ?? join(tmpdir(), 'bmz-backups'));
}

export function createExportStorage(c: AppConfig): ObjectStorage {
  return c.exportS3Bucket
    ? new S3Storage({ bucket: c.exportS3Bucket, prefix: c.exportS3Prefix, s3: c.s3 })
    : new LocalFsStorage(c.exportDir ?? join(tmpdir(), 'bmz-exports'));
}

@Global()
@Module({
  providers: [
    { provide: BACKUP_STORAGE, inject: [APP_CONFIG], useFactory: createBackupStorage },
    { provide: EXPORT_STORAGE, inject: [APP_CONFIG], useFactory: createExportStorage },
  ],
  exports: [BACKUP_STORAGE, EXPORT_STORAGE],
})
export class StorageModule {}
