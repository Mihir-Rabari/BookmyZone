import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { AdminRequest } from '../../common/auth/principal';
import { IdempotencyService, readIdempotencyKey } from '../../common/db/idempotency.service';
import { TxService } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { Doc } from '../../common/http/doc';
import { parseInput, optionalReason } from '../../common/zod-body';
import { customers } from '../../db/schema';
import { Inject } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Database } from '../../db/db.module';
import { AuditService } from '../audit/audit.service';
import { LoyaltyLedgerService } from './loyalty-ledger.service';
import { LoyaltyPoolsService } from './loyalty-pools.service';
import { LoyaltyProgramsService } from './loyalty-programs.service';

const uuid = () => new ParseUUIDPipe();
const adjustBody = z.strictObject({ grantId: z.uuid(), minutesDelta: z.number().int(), reason: optionalReason });

@Controller('venues/:venueId')
export class LoyaltyController {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly programs: LoyaltyProgramsService,
    private readonly pools: LoyaltyPoolsService,
    private readonly ledger: LoyaltyLedgerService,
    private readonly txs: TxService,
    private readonly idem: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  private async customer(req: AdminRequest, id: string) {
    const [c] = await this.db.select({ id: customers.id }).from(customers).where(and(eq(customers.venueId, req.venue!.id), eq(customers.id, id))).limit(1);
    if (!c) throw new AppException('NOT_FOUND', 'Customer not found');
  }

  @Get('loyalty/pools') @Doc('listLoyaltyPools')
  listPools(@Req() req: AdminRequest) { return this.pools.list(req.venue!); }

  @Post('loyalty/pools') @HttpCode(201) @Doc('createLoyaltyPool')
  createPool(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.pools.create(tx, req.venue!, req.principal!.userId, body)); }

  @Patch('loyalty/pools/:id') @Doc('updateLoyaltyPool')
  updatePool(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.pools.update(tx, req.venue!, req.principal!.userId, id, body)); }

  @Post('loyalty/pools/preview') @HttpCode(200) @Doc('previewLoyaltyPool')
  previewPool(@Req() req: AdminRequest, @Body() body: unknown) { return this.pools.preview(req.venue!, body); }

  @Get('loyalty/pools/:id/impact') @Doc('getLoyaltyPoolImpact')
  poolImpact(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.pools.impact(req.venue!, id); }

  @Post('loyalty/pools/:id/archive') @HttpCode(200) @Doc('archiveLoyaltyPool')
  archivePool(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.pools.archive(tx, req.venue!, req.principal!.userId, id, body)); }

  @Get('loyalty-programs') @Doc('listLoyaltyPrograms')
  list(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.programs.list(req.venue!, { q: q['q'], status: q['status'], cursor: q['cursor'], limit: q['limit'] }); }

  @Post('loyalty-programs') @HttpCode(201) @Doc('createLoyaltyPrograms')
  create(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.programs.create(tx, req.venue!, req.principal!.userId, body)); }

  @Get('loyalty-programs/:id') @Doc('getLoyaltyPrograms')
  get(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.programs.get(req.venue!, id); }

  @Patch('loyalty-programs/:id') @Doc('updateLoyaltyPrograms')
  update(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.programs.update(tx, req.venue!, req.principal!.userId, id, body)); }

  @Post('loyalty-programs/:id/archive') @HttpCode(200) @Doc('archiveLoyaltyPrograms')
  archive(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.programs.archive(tx, req.venue!, req.principal!.userId, id, body)); }

  @Post('loyalty-programs/:id/restore') @HttpCode(200) @Doc('restoreLoyaltyPrograms')
  restore(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.programs.archive(tx, req.venue!, req.principal!.userId, id, body, true)); }

  @Get('customers/:id/rewards') @Doc('listCustomerRewards')
  async rewards(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { await this.customer(req, id); return this.ledger.listRewards(this.db, req.venue!, id); }

  @Get('customers/:id/ledger') @Doc('listCustomerLedger')
  async ledgerOf(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Query() q: Record<string, string>) { await this.customer(req, id); return this.ledger.listLedger(this.db, req.venue!, id, { cursor: q['cursor'], limit: q['limit'] }); }

  @Post('customers/:id/rewards/adjust') @HttpCode(201) @Doc('adjustCustomerRewards')
  adjust(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    const key = readIdempotencyKey(req);
    const b = parseInput(adjustBody, body);
    return this.idem.respond(req, res, body, 201, async (tx) => {
      const r = await this.ledger.adjust(tx, req.venue!, id, b.grantId, b.minutesDelta, b.reason ?? null, key);
      if (r.applied) await this.audit.record({ orgId: req.venue!.orgId, venueId: req.venue!.id, actorUserId: req.principal!.userId, action: 'loyalty.adjusted', entityType: 'reward_grant', entityId: b.grantId, reason: b.reason ?? null, after: { customerId: id, minutesDelta: b.minutesDelta, balance: r.balance } }, tx);
      return { grantId: b.grantId, ...r };
    });
  }
}
