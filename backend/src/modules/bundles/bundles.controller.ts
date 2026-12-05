import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { AdminRequest } from '../../common/auth/principal';
import { TxService } from '../../common/db/tx';
import { Doc } from '../../common/http/doc';
import { BundlesService } from './bundles.service';

const uuid = () => new ParseUUIDPipe();

@Controller('venues/:venueId/bundles')
export class BundlesController {
  constructor(private readonly svc: BundlesService, private readonly txs: TxService) {}

  @Get() @Doc('listBundles')
  list(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.svc.list(req.venue!, { q: q['q'], status: q['status'], cursor: q['cursor'], limit: q['limit'] }); }

  @Post() @HttpCode(201) @Doc('createBundles')
  create(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.svc.create(tx, req.venue!, req.principal!.userId, body)); }

  @Get(':id') @Doc('getBundles')
  get(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.svc.get(req.venue!, id); }

  @Patch(':id') @Doc('updateBundles')
  update(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.update(tx, req.venue!, req.principal!.userId, id, body)); }

  @Post(':id/archive') @HttpCode(200) @Doc('archiveBundles')
  archive(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.archive(tx, req.venue!, req.principal!.userId, id, body)); }

  @Post(':id/restore') @HttpCode(200) @Doc('restoreBundles')
  restore(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.archive(tx, req.venue!, req.principal!.userId, id, body, true)); }
}
