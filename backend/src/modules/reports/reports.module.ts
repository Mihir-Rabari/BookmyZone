import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { JobsModule } from '../jobs/jobs.module';
import { DailyReportsService } from './daily-reports.service';
import { ExportsService } from './exports.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({ imports: [FinanceModule, JobsModule], controllers: [ReportsController], providers: [ReportsService, ExportsService, DailyReportsService] })
export class ReportsModule {}
