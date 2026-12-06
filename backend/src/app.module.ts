import { CustomerModule } from './modules/customer/customer.module';
import { BundlesModule } from './modules/bundles/bundles.module';
import { Module, type DynamicModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { ClockModule } from './common/clock';
import { DbCommonModule } from './common/db/db-common.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { VenueConfigModule } from './modules/config/config.module';
import { BillingCoreModule } from './modules/billing/billing-core.module';
import { FinanceModule } from './modules/finance/finance.module';
import { LoyaltyModule } from './modules/loyalty/loyalty.module';
import { MembershipsModule } from './modules/memberships/memberships.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { AdminsModule } from './modules/admins/admins.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { ReportsModule } from './modules/reports/reports.module';
import { PlannedRoutesModule } from './contracts/planned.module';
import { ConfigModule } from './config/configuration';
import type { AppConfig } from './config/validation';
import { DbModule } from './db/db.module';
import { MailModule } from './integrations/mail/mail.module';
import { StorageModule } from './integrations/storage/storage.module';
import { AutopayModule } from './modules/autopay/autopay.module';
import { BackupsModule } from './modules/backups/backups.module';
import { RedisModule } from './integrations/redis/redis.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';
import { VenuesModule } from './modules/venues/venues.module';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggerModule.forRoot({
          pinoHttp: {
            level: config.nodeEnv === 'test' ? 'silent' : config.logLevel,
            genReqId: (req, res) => {
              const incoming = req.headers['x-correlation-id'];
              const id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
              res.setHeader('x-correlation-id', id);
              return id;
            },
            redact: {
              paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]', 'req.body.password', '*.password', '*.secret', '*.token'],
              censor: '[redacted]',
            },
            serializers: {
              req: (req: { id: string; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url.split('?')[0] }),
            },
          },
        }),
        DbModule,
        DbCommonModule,
        ClockModule,
        RedisModule,
        StorageModule,
        MailModule,
        AuditModule,
        AuthModule,
        HealthModule,
        VenuesModule,
        VenueConfigModule,
        BillingCoreModule,
        CatalogModule,
        BookingsModule,
        MaintenanceModule,
        MembershipsModule,
        LoyaltyModule,
        BundlesModule,
        PaymentsModule,
        FinanceModule,
        AdminsModule,
        JobsModule,
        BackupsModule,
        AutopayModule,
        ReportsModule,
        PlannedRoutesModule,
        CustomerModule,
      ],
    };
  }
}
