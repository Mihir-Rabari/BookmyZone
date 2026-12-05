import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { PaymentsModule } from '../payments/payments.module';
import { AutopayController } from './autopay.controller';
import { AutopayJobService } from './autopay-job.service';
import { AutopayService } from './autopay.service';

@Module({ imports: [JobsModule, PaymentsModule], controllers: [AutopayController], providers: [AutopayService, AutopayJobService], exports: [AutopayService] })
export class AutopayModule {}
