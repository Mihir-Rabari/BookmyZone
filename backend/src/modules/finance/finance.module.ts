import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';

@Module({ imports: [PaymentsModule], controllers: [FinanceController, DocumentsController], providers: [FinanceService, DocumentsService], exports: [FinanceService] })
export class FinanceModule {}
