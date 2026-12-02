import { Global, Module } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service';
import { TxService } from './tx';

@Global()
@Module({ providers: [TxService, IdempotencyService], exports: [TxService, IdempotencyService] })
export class DbCommonModule {}
