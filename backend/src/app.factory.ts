import { RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { CUSTOMER_API_PATH } from './modules/customer/customer.controller';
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
import { requestAuditLog } from './common/http/request-audit-log';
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
  // Logged here, ahead of Better Auth, because Nest's request logger never sees /api/auth/*.
  expressApp.use(requestAuditLog);
  expressApp.all('/api/auth/*splat', toNodeHandler(auth));

  app.use(express.json({ limit: '256kb', verify: (req, _res, buf) => ((req as { rawBody?: Buffer }).rawBody = buf) }));
  app.use(cookieParser());

  // The customer app API lives beside the admin API (api/v1/customer/*), authenticated with its own bearer sessions.
  // Cross-origin access is limited to the configured customer app origins and never carries cookies.
  const customerOrigins = new Set(config.customer.appOrigins);
  app.use(`/${CUSTOMER_API_PATH}`, (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const origin = req.headers.origin;
    if (origin && customerOrigins.has(origin.replace(/\/$/, ''))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
        res.setHeader('Access-Control-Max-Age', '600');
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.setGlobalPrefix(API_PREFIX, {
    exclude: [
      'health/live', 'health/ready', RAZORPAY_WEBHOOK_PATH,
      { path: CUSTOMER_API_PATH, method: RequestMethod.ALL },
      { path: `${CUSTOMER_API_PATH}/{*path}`, method: RequestMethod.ALL },
    ],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(createValidationPipe());
  app.enableShutdownHooks();
  // No CORS: same-origin reverse proxy is the supported topology. Credentialed wildcard CORS is never enabled.
  return app;
}
