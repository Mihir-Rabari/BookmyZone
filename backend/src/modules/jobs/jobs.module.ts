import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { PaymentsModule } from '../payments/payments.module';
import { JobHandlersService } from './job-handlers.service';
import { JobSchedulerService } from './job-scheduler.service';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';

@Module({
  imports: [BookingsModule, PaymentsModule],
  controllers: [JobsController],
  providers: [JobsService, JobHandlersService, JobSchedulerService],
  exports: [JobsService, JobHandlersService, JobSchedulerService],
})
export class JobsModule {}
