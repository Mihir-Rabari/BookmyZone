import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AdminRequest } from '../../common/auth/principal';
import { IdempotencyService } from '../../common/db/idempotency.service';
import { TxService } from '../../common/db/tx';
import { Doc } from '../../common/http/doc';
import { FinanceService } from './finance.service';

const uuid = () => new ParseUUIDPipe();

@Controller('venues/:venueId')
export class FinanceController {
  constructor(private readonly svc: FinanceService, private readonly txs: TxService, private readonly idem: IdempotencyService) {}

  @Get('expenses') @Doc('listExpenses')
  list(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.svc.listExpenses(req.venue!, { q: q['q'], cursor: q['cursor'], limit: q['limit'] }); }

  @Post('expenses') @HttpCode(201) @Doc('createExpenses')
  create(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.svc.createExpense(tx, req.venue!, req.principal!.userId, body)); }

  @Get('expenses/:id') @Doc('getExpenses')
  get(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.svc.getExpense(req.venue!, id); }

  @Patch('expenses/:id') @Doc('updateExpenses')
  update(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.svc.updateExpense(tx, req.venue!, req.principal!.userId, id, body)); }

  @Get('daily-closing/:date/preview') @Doc('previewDailyClosing')
  preview(@Req() req: AdminRequest, @Param('date') date: string) { return this.svc.preview(req.venue!, date); }

  @Post('daily-closing/:date') @HttpCode(201) @Doc('closeBusinessDay')
  close(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('date') date: string, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 201, (tx) => this.svc.close(tx, req.venue!, req.principal!.userId, date, body));
  }
}
