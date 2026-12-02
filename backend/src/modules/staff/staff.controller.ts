import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AdminRequest } from '../../common/auth/principal';
import { IdempotencyService } from '../../common/db/idempotency.service';
import { TxService } from '../../common/db/tx';
import { Doc } from '../../common/http/doc';
import { StaffService } from './staff.service';

@Controller('venues/:venueId')
export class StaffController {
  constructor(private readonly svc: StaffService, private readonly txs: TxService, private readonly idem: IdempotencyService) {}

  @Get('staff') @Doc('listStaffAccess')
  list(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.svc.list(req.venue!, { cursor: q['cursor'], limit: q['limit'] }); }

  @Post('staff') @HttpCode(201) @Doc('inviteStaffAccess')
  invite(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 201, (tx) => this.svc.invite(tx, req.venue!, req.principal!.userId, body));
  }

  @Patch('staff/:id') @Doc('updateStaffAccess')
  update(@Req() req: AdminRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.update(tx, req.venue!, req.principal!.userId, id, body)); }
}
