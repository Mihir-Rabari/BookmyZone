import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('BookMyZone Admin API')
    .setDescription(
      'Admin-only v1 API. Routes with `x-implementation-status: planned` are published ahead of their behaviour ' +
        '(they enforce authentication/authorization, then return 501 NOT_IMPLEMENTED). Errors use the stable envelope in the error catalog. ' +
        'Authentication (sign-in, sign-out, TOTP enrollment/verification, step-up) is served by Better Auth under `/api/auth/*` ' +
        '(use the Better Auth client; its endpoints are documented by Better Auth, not duplicated here). ' +
        'Money is `{amountMinor: string, currency}` in integer minor units; timestamps are UTC ISO-8601; business dates are venue-local YYYY-MM-DD.',
    )
    .setVersion('1.0.0')
    .setOpenAPIVersion('3.1.0')
    .addServer('/', 'Same-origin reverse proxy')
    .addCookieAuth('bmz.session_token', { type: 'apiKey', in: 'cookie', name: 'bmz.session_token' })
    .build();
  const doc = SwaggerModule.createDocument(app, config, {
    operationIdFactory: (_controller, method) => method,
    ignoreGlobalPrefix: false,
  });
  return { ...doc, openapi: doc.openapi };
}
