import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, type Type } from '@nestjs/common';
import type { AdminRequest } from '../../common/auth/principal';
import { TxService } from '../../common/db/tx';
import { Doc } from '../../common/http/doc';
import { CatalogService } from './catalog.service';

const pascal = (slug: string) => {
  const camel = slug.replace(/-(\w)/g, (_m, c: string) => c.toUpperCase());
  return camel.charAt(0).toUpperCase() + camel.slice(1);
};

/** One real controller class per catalog resource; handlers delegate to the generic CatalogService. */
function buildController(slug: string, archivable = true): Type<unknown> {
  const P = pascal(slug);
  class ResourceController {
    constructor(readonly svc: CatalogService, readonly txs: TxService) {}
    list(req: AdminRequest, q: Record<string, string>) { return this.svc.list(req.venue!, slug, { q: q['q'], status: q['status'], cursor: q['cursor'], limit: q['limit'] }); }
    create(req: AdminRequest, body: unknown) { return this.txs.run((tx) => this.svc.create(tx, req.venue!, req.principal!.userId, slug, body)); }
    get(req: AdminRequest, id: string) { return this.svc.get(req.venue!, slug, id); }
    update(req: AdminRequest, id: string, body: unknown) { return this.txs.run((tx) => this.svc.update(tx, req.venue!, req.principal!.userId, slug, id, body)); }
    archive(req: AdminRequest, id: string, body: unknown) { return this.txs.run((tx) => this.svc.archive(tx, req.venue!, req.principal!.userId, slug, id, body)); }
    restore(req: AdminRequest, id: string, body: unknown) { return this.txs.run((tx) => this.svc.restore(tx, req.venue!, req.principal!.userId, slug, id, body)); }
  }
  Controller(`venues/:venueId/${slug}`)(ResourceController);
  Reflect.defineMetadata('design:paramtypes', [CatalogService, TxService], ResourceController);
  const id = () => Param('id', new ParseUUIDPipe()) as unknown as (t: object, k: string, i: number) => void;
  const req = () => Req() as unknown as (t: object, k: string, i: number) => void;
  const body = () => Body() as unknown as (t: object, k: string, i: number) => void;
  const query = () => Query() as unknown as (t: object, k: string, i: number) => void;
  const route = (name: string, method: typeof Get, path: string, opId: string, params: ((t: object, k: string, i: number) => void)[], status: number) => {
    const desc = Object.getOwnPropertyDescriptor(ResourceController.prototype, name)!;
    method(path)(ResourceController.prototype, name, desc);
    Doc(opId)(ResourceController.prototype, name, desc);
    HttpCode(status)(ResourceController.prototype, name, desc);
    Reflect.defineMetadata('design:paramtypes', params.map(() => Object), ResourceController.prototype, name);
    params.forEach((p, i) => p(ResourceController.prototype, name, i));
  };
  route('list', Get, '', `list${P}`, [req(), query()], 200);
  route('create', Post, '', `create${P}`, [req(), body()], 201);
  route('get', Get, ':id', `get${P}`, [req(), id()], 200);
  route('update', Patch, ':id', `update${P}`, [req(), id(), body()], 200);
  if (archivable) {
    route('archive', Post, ':id/archive', `archive${P}`, [req(), id(), body()], 200);
    route('restore', Post, ':id/restore', `restore${P}`, [req(), id(), body()], 200);
  }
  return ResourceController;
}

export const CATALOG_SLUGS = ['customers', 'station-types', 'stations', 'games', 'accessories', 'asset-categories', 'assets'] as const;
export const CATALOG_CONTROLLERS = CATALOG_SLUGS.map((s) => buildController(s));
