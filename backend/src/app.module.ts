import { Module, type DynamicModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { PlannedRoutesModule } from './contracts/planned.module';
import { ConfigModule } from './config/configuration';
import type { AppConfig } from './config/validation';
import { DbModule } from './db/db.module';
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
        RedisModule,
        AuditModule,
        AuthModule,
        HealthModule,
        VenuesModule,
        PlannedRoutesModule,
      ],
    };
  }
}
