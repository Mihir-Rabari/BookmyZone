import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { AdminRequest } from '../../common/auth/principal';
import { TxService } from '../../common/db/tx';
import { Doc } from '../../common/http/doc';
import { MaintenanceService } from './maintenance.service';

@Controller('venues/:venueId/maintenance')
export class MaintenanceController {
  constructor(private readonly svc: MaintenanceService, private readonly txs: TxService) {}

  @Get() @Doc('listMaintenance')
  list(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.svc.list(req.venue!, { status: q['status'], cursor: q['cursor'], limit: q['limit'] }); }
  @Post() @HttpCode(201) @Doc('createMaintenance')
  create(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.svc.create(tx, req.venue!, req.principal!.userId, body)); }
  @Get(':id') @Doc('getMaintenance')
  get(@Req() req: AdminRequest, @Param('id', new ParseUUIDPipe()) id: string) { return this.svc.get(req.venue!, id); }
  @Patch(':id') @Doc('updateMaintenance')
  update(@Req() req: AdminRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.update(tx, req.venue!, req.principal!.userId, id, body)); }
}
