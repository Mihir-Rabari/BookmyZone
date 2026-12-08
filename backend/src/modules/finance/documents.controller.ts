import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AdminRequest } from '../../common/auth/principal';
import { IdempotencyService } from '../../common/db/idempotency.service';
import { TxService } from '../../common/db/tx';
import { Doc } from '../../common/http/doc';
import { DuesService } from '../billing/dues.service';
import { PaymentsService } from '../payments/payments.service';
import { DocumentsService } from './documents.service';

const uuid = () => new ParseUUIDPipe();

/** Invoices, receipts, credit notes, dues and the settings that shape them. Issued documents are read-only through the API. */
@Controller('venues/:venueId')
export class DocumentsController {
  constructor(
    private readonly docs: DocumentsService,
    private readonly dues: DuesService,
    private readonly payments: PaymentsService,
    private readonly txs: TxService,
    private readonly idem: IdempotencyService,
  ) {}

  @Get('invoices') @Doc('listInvoices')
  list(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.docs.list(req.venue!, q); }

  @Get('invoices/:id') @Doc('getInvoice')
  get(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.docs.get(req.venue!, id); }

  @Get('bookings/:id/invoice') @Doc('getBookingInvoice')
  forBooking(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.docs.forBooking(req.venue!, id); }

  @Get('payments/:id/receipt') @Doc('getPaymentReceipt')
  receipt(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.docs.receiptOfPayment(req.venue!, id); }

  @Get('dues') @Doc('listDues')
  listDues(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.dues.list(req.venue!, { customerId: q['customerId'], cursor: q['cursor'], limit: q['limit'] }); }

  @Get('customers/:id/dues') @Doc('listCustomerDues')
  customerDues(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Query() q: Record<string, string>) { return this.docs.customerDues(req.venue!, id, { cursor: q['cursor'], limit: q['limit'] }); }

  @Post('bookings/:id/payments/cash') @HttpCode(201) @Doc('collectBookingDueCash')
  collectCash(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 201, (tx) => this.payments.collectCashDue(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('payments/:id/void') @HttpCode(200) @Doc('voidManualPayment')
  voidPayment(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 200, (tx) => this.payments.voidManualPayment(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('customers/:id/dues/collect') @HttpCode(201) @Doc('collectCustomerDuesCash')
  collectCustomerDues(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 201, (tx) => this.payments.collectCustomerDuesCash(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Get('invoice-settings') @Doc('getInvoiceSettings')
  settings(@Req() req: AdminRequest) { return this.docs.getSettings(req.venue!); }

  @Patch('invoice-settings') @Doc('updateInvoiceSettings')
  updateSettings(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.docs.updateSettings(tx, req.venue!, req.principal!.userId, body)); }
}
