import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiExtraModels, ApiCookieAuth, ApiHeader, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ALL_ROUTES } from '../../contracts/planned-routes';
import { RequirePermission } from '../../modules/auth/decorators';
import { ErrorEnvelopeDto } from '../errors/error-envelope.dto';

const BY_ID = new Map(ALL_ROUTES.map((r) => [r.operationId, r]));

/**
 * Applies the published contract for an implemented route (permission, summary, params, query,
 * body and response schemas, Idempotency-Key header, error envelope) from the single route manifest,
 * so the OpenAPI document and the real handler cannot drift on operation ids or permissions.
 */
export function Doc(operationId: string): MethodDecorator {
  const r = BY_ID.get(operationId);
  if (!r) throw new Error(`Unknown operationId in contract manifest: ${operationId}`);
  const decorators: MethodDecorator[] = [
    RequirePermission(r.permission),
    ApiTags(r.tag) as MethodDecorator,
    ApiCookieAuth() as MethodDecorator,
    ApiOperation({ operationId: r.operationId, summary: r.summary, description: `Requires permission \`${r.permission}\`.${r.description ? ` ${r.description}` : ''}` }),
  ];
  for (const name of [...r.path.matchAll(/:(\w+)/g)].map((m) => m[1]!)) {
    decorators.push(ApiParam({ name, required: true, schema: name === 'date' ? { type: 'string', format: 'date' } : { type: 'string', format: 'uuid' } }));
  }
  for (const q of r.query ?? []) {
    decorators.push(ApiQuery({ name: q.name, required: q.required ?? false, schema: q.schema as never, ...(q.description ? { description: q.description } : {}) }));
  }
  if (r.idempotent) {
    decorators.push(ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Replay with the same payload returns the original outcome; a different payload returns 409 IDEMPOTENCY_MISMATCH.' }));
  }
  if (r.request) decorators.push(ApiBody({ schema: r.request as never }));
  if (r.responseDto) decorators.push(ApiExtraModels(r.responseDto) as MethodDecorator);
  decorators.push(ApiResponse({ status: r.successStatus ?? 200, description: 'Success', ...(r.responseDto ? { type: r.responseDto } : r.response ? { schema: r.response as never } : {}) }));
  for (const status of [400, 401, 403, 404, 409, 422, 429]) {
    decorators.push(ApiResponse({ status, description: 'Error envelope (see error catalog)', type: ErrorEnvelopeDto }));
  }
  return applyDecorators(...decorators) as MethodDecorator;
}

export function routePath(operationId: string): { method: 'GET' | 'POST' | 'PATCH'; path: string; status: number } {
  const r = BY_ID.get(operationId);
  if (!r) throw new Error(`Unknown operationId: ${operationId}`);
  return { method: r.method, path: r.path, status: r.successStatus ?? 200 };
}
