/** Reusable inline JSON schemas (OpenAPI 3.x) shared by the planned-route manifest. */
export type Schema = Record<string, unknown>;

export const uuid: Schema = { type: 'string', format: 'uuid' };
export const isoInstant: Schema = { type: 'string', format: 'date-time', description: 'UTC instant (ISO 8601)' };
export const localDate: Schema = { type: 'string', format: 'date', description: 'Venue-local business date YYYY-MM-DD' };
export const minutes: Schema = { type: 'integer', minimum: 1, description: 'Duration in whole minutes' };
export const money: Schema = {
  type: 'object',
  required: ['amountMinor', 'currency'],
  properties: {
    amountMinor: { type: 'string', pattern: '^\\d+$', description: 'Integer minor units (paise) as a decimal string' },
    currency: { type: 'string', pattern: '^[A-Z]{3}$', example: 'INR' },
  },
};
export const expectedVersion: Schema = { type: 'integer', minimum: 1, description: 'Optimistic concurrency token from the last read' };

export const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});
export const arr = (items: Schema): Schema => ({ type: 'array', items });
export const page = (item: Schema): Schema =>
  obj({ items: arr(item), nextCursor: { type: ['string', 'null'], description: 'Opaque cursor; null on last page' } }, ['items', 'nextCursor']);
/** Response-side nullability: the services return `null` for unset optional columns. */
export const nullable = (schema: Schema): Schema => {
  const type = schema['type'];
  if (typeof type === 'string') return { ...schema, type: [type, 'null'] };
  if (Array.isArray(type)) return type.includes('null') ? schema : { ...schema, type: [...type, 'null'] };
  return { anyOf: [schema, { type: 'null' }] };
};
/**
 * Response model of a versioned resource. `required` names the properties the service always sets; every other property that is not a boolean
 * may be `null` (unset). `archivedAt` is present on every archivable resource and null while active.
 */
export const entity = (properties: Record<string, Schema>, required: string[] = [], archivable = true): Schema => {
  const out = Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, required.includes(k) || v['type'] === 'boolean' ? v : nullable(v)]));
  return obj({ id: uuid, version: expectedVersion, createdAt: isoInstant, updatedAt: isoInstant, ...(archivable ? { archivedAt: nullable(isoInstant) } : {}), ...out }, ['id', 'version', ...(archivable ? ['archivedAt'] : []), ...required.filter((k) => k in out)]);
};
export const anyObject = (description: string): Schema => ({ type: 'object', additionalProperties: true, description });
