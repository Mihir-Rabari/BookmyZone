import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { toNodeHandler } from 'better-auth/node';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { RAZORPAY_WEBHOOK_PATH } from './contracts/planned-routes';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { createValidationPipe } from './common/errors/validation.pipe';
import type { AppConfig } from './config/validation';
import { AuthService } from './modules/auth/auth.service';

export const API_PREFIX = 'api/v1/admin';

/** Builds the fully configured Nest application (shared by main.ts, tests and the OpenAPI generator). */
export async function createApp(config: AppConfig, opts: { logger?: boolean } = {}): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config), {
    bodyParser: false,
    bufferLogs: true,
    logger: opts.logger === false ? false : undefined,
  });
  if (opts.logger !== false) app.useLogger(app.get(Logger));
  app.disable('x-powered-by');
  app.set('trust proxy', config.nodeEnv === 'production' ? 1 : false);

  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      hsts: config.nodeEnv === 'production' ? { maxAge: 31_536_000, includeSubDomains: true } : false,
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );

  // Better Auth owns /api/auth/*. It must see the raw body, so it is mounted before body parsers.
  const auth = app.get(AuthService).auth;
  const expressApp = app.getHttpAdapter().getInstance() as express.Express;
  expressApp.all('/api/auth/*splat', toNodeHandler(auth));

  app.use(express.json({ limit: '256kb', verify: (req, _res, buf) => ((req as { rawBody?: Buffer }).rawBody = buf) }));
  app.use(cookieParser());

  app.setGlobalPrefix(API_PREFIX, { exclude: ['health/live', 'health/ready', RAZORPAY_WEBHOOK_PATH] });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(createValidationPipe());
  app.enableShutdownHooks();
  // No CORS: same-origin reverse proxy is the supported topology. Credentialed wildcard CORS is never enabled.
  return app;
}
