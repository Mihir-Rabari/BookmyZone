import { Controller, Get, Patch, Post, type Type } from '@nestjs/common';
import {
  ApiBody, ApiCookieAuth, ApiExtension, ApiHeader, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags,
} from '@nestjs/swagger';
import { AppException } from '../common/errors/app-exception';
import { RequirePermission } from '../modules/auth/decorators';
import { ErrorEnvelopeDto } from '../common/errors/error-envelope.dto';
import { PLANNED_ROUTES, type PlannedRoute } from './planned-routes';

const METHOD = { GET: Get, POST: Post, PATCH: Patch } as const;

/**
 * The published contract covers every planned admin route before the behaviour exists.
 * Each route is a real Nest route behind the same global guard (authentication, MFA, venue scope,
 * permission, step-up, CSRF origin check), so authorization is already enforced; once authorized
 * the handler answers 501 NOT_IMPLEMENTED. Later features replace entries with real controllers
 * and delete the manifest row (the OpenAPI drift check in CI keeps both in sync).
 */
function buildPlannedController(routes: PlannedRoute[]): Type<unknown> {
  class PlannedAdminRoutes {}
  Controller()(PlannedAdminRoutes);
  for (const r of routes) {
    const key = r.operationId;
    (PlannedAdminRoutes.prototype as unknown as Record<string, unknown>)[key] = function plannedHandler() {
      throw new AppException('NOT_IMPLEMENTED', `${r.operationId} is planned for ${r.plannedIn} and is not available yet`);
    };
    const descriptor = Object.getOwnPropertyDescriptor(PlannedAdminRoutes.prototype, key)!;
    const target = PlannedAdminRoutes.prototype;
    const apply = (dec: MethodDecorator) => dec(target, key, descriptor);

    apply(METHOD[r.method](r.path));
    apply(RequirePermission(r.permission));
    apply(ApiTags(r.tag) as MethodDecorator);
    apply(ApiCookieAuth() as MethodDecorator);
    apply(ApiOperation({ operationId: r.operationId, summary: r.summary, description: `Planned in ${r.plannedIn}. Requires permission \`${r.permission}\`.` }));
    apply(ApiExtension('x-implementation-status', 'planned') as MethodDecorator);
    apply(ApiExtension('x-required-permission', r.permission) as MethodDecorator);
    for (const name of [...r.path.matchAll(/:(\w+)/g)].map((m) => m[1]!)) {
      apply(ApiParam({ name, required: true, schema: name === 'date' ? { type: 'string', format: 'date' } : { type: 'string', format: 'uuid' } }));
    }
    for (const q of r.query ?? []) {
      apply(ApiQuery({ name: q.name, required: q.required ?? false, schema: q.schema as never, ...(q.description ? { description: q.description } : {}) }));
    }
    if (r.idempotent) {
      apply(ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Replay with the same payload returns the original outcome; a different payload returns 409 IDEMPOTENCY_MISMATCH.' }));
    }
    if (r.request) apply(ApiBody({ schema: r.request as never }));
    apply(ApiResponse({ status: r.successStatus ?? (r.method === 'POST' ? 200 : 200), description: 'Success', ...(r.response ? { schema: r.response as never } : {}) }));
    for (const status of [400, 401, 403, 404, 409, 422, 429, 501]) {
      apply(ApiResponse({ status, description: 'Error envelope (see error catalog)', type: ErrorEnvelopeDto }));
    }
  }
  return PlannedAdminRoutes;
}

export const PlannedAdminRoutesController = buildPlannedController(PLANNED_ROUTES);
