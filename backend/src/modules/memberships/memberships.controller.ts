import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AdminRequest } from '../../common/auth/principal';
import { IdempotencyService } from '../../common/db/idempotency.service';
import { TxService } from '../../common/db/tx';
import { Doc } from '../../common/http/doc';
import { MembershipsService } from './memberships.service';

const uuid = () => new ParseUUIDPipe();

@Controller('venues/:venueId')
export class MembershipsController {
  constructor(private readonly svc: MembershipsService, private readonly txs: TxService, private readonly idem: IdempotencyService) {}

  @Get('membership-plans') @Doc('listMembershipPlans')
  list(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.svc.listPlans(req.venue!, { q: q['q'], status: q['status'], cursor: q['cursor'], limit: q['limit'] }); }

  @Post('membership-plans') @HttpCode(201) @Doc('createMembershipPlans')
  create(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.svc.createPlan(tx, req.venue!, req.principal!.userId, body)); }

  @Get('membership-plans/:id') @Doc('getMembershipPlans')
  get(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.svc.getPlan(req.venue!, id); }

  @Patch('membership-plans/:id') @Doc('updateMembershipPlans')
  update(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.updatePlan(tx, req.venue!, req.principal!.userId, id, body)); }

  @Post('membership-plans/:id/archive') @HttpCode(200) @Doc('archiveMembershipPlans')
  archive(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.archivePlan(tx, req.venue!, req.principal!.userId, id, body)); }

  @Post('membership-plans/:id/restore') @HttpCode(200) @Doc('restoreMembershipPlans')
  restore(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.restorePlan(tx, req.venue!, req.principal!.userId, id, body)); }

  @Post('membership-plans/:id/preview') @HttpCode(200) @Doc('previewMembershipPlan')
  preview(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.svc.previewPlan(req.venue!, id, body); }

  @Get('customers/:id/memberships') @Doc('listCustomerMemberships')
  listFor(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Query() q: Record<string, string>) { return this.svc.listCustomerMemberships(req.venue!, id, { cursor: q['cursor'], limit: q['limit'] }); }

  @Get('memberships') @Doc('listMemberships')
  listAll(@Req() req: AdminRequest, @Query() q: Record<string, string>) {
    return this.svc.listMemberships(req.venue!, { status: q['status'], planId: q['planId'], customerId: q['customerId'], expiringWithinDays: q['expiringWithinDays'], cursor: q['cursor'], limit: q['limit'] });
  }

  @Get('memberships/:id') @Doc('getMembership')
  getOne(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.svc.getMembership(req.venue!, id); }

  @Post('customers/:id/memberships') @HttpCode(201) @Doc('createCustomerMembership')
  sell(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 201, (tx) => this.svc.createCustomerMembership(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('memberships/:id/renew') @HttpCode(201) @Doc('renewMembership')
  renew(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 201, (tx) => this.svc.renew(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('memberships/:id/confirm-upi') @HttpCode(200) @Doc('confirmMembershipUpi')
  confirmUpi(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 200, (tx) => this.svc.confirmUpi(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('memberships/:id/cancel-pending') @HttpCode(200) @Doc('cancelPendingMembership')
  cancelPending(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 200, (tx) => this.svc.cancelPending(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('memberships/:id/cancel-renewal') @HttpCode(200) @Doc('cancelMembershipRenewal')
  cancelRenewal(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.cancelRenewal(tx, req.venue!, req.principal!.userId, id, body)); }

  @Post('memberships/:id/consent') @HttpCode(201) @Doc('recordRenewalConsent')
  consent(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 201, (tx) => this.svc.recordConsent(tx, req.venue!, req.principal!.userId, id, body));
  }
}
