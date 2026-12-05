import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import type { AdminRequest } from '../../common/auth/principal';
import { Doc } from '../../common/http/doc';
import { AutopayService } from './autopay.service';

@Controller('venues/:venueId')
export class AutopayController {
  constructor(private readonly autopay: AutopayService) {}

  @Get('memberships/:id/autopay') @Doc('listMembershipAutopayCharges')
  list(@Req() req: AdminRequest, @Param('id', new ParseUUIDPipe()) id: string) { return this.autopay.listForMembership(req.venue!, id); }
}
