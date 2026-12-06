import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res, type RawBodyRequest } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AdminRequest } from '../../common/auth/principal';
import { IdempotencyService, readIdempotencyKey } from '../../common/db/idempotency.service';
import { Doc } from '../../common/http/doc';
import { RAZORPAY_WEBHOOK_PATH } from '../../contracts/planned-routes';
import { Public } from '../auth/decorators';
import { PaymentsService } from './payments.service';

const uuid = () => new ParseUUIDPipe();

@Controller('venues/:venueId')
export class PaymentsController {
  constructor(private readonly svc: PaymentsService, private readonly idem: IdempotencyService) {}

  @Post('payments/orders') @HttpCode(201) @Doc('createPaymentOrder')
  order(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    // Phase 1 commits the order and its intent; the gateway is called after that transaction, never inside it.
    return this.idem.respond(req, res, body, 201, (tx) => this.svc.createOrder(tx, req.venue!, req.principal!.userId, body)).then((p) => this.svc.finishOrder(req.venue!, p.orderId));
  }

  @Post('payments/:id/verify') @HttpCode(200) @Doc('verifyPayment')
  async verify(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    const pp = await this.svc.prepareVerify(req.venue!, id, body); // gateway read happens before, not inside, the transaction
    return this.idem.respond(req, res, body, 200, (tx) => this.svc.verify(tx, req.venue!, req.principal!.userId, id, body, pp));
  }

  @Post('payments/:id/refunds') @HttpCode(201) @Doc('createRefund')
  refund(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    const key = readIdempotencyKey(req);
    return this.idem.respond(req, res, body, 201, (tx) => this.svc.createRefund(tx, req.venue!, req.principal!.userId, id, key, body)).then((p) => this.svc.finishRefund(req.venue!, p));
  }

  @Get('payments') @Doc('listPayments')
  list(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.svc.listPayments(req.venue!, { cursor: q['cursor'], limit: q['limit'], method: q['method'], status: q['status'], from: q['from'], to: q['to'] }); }

  @Get('refunds') @Doc('listRefunds')
  refunds(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.svc.listRefunds(req.venue!, { cursor: q['cursor'], limit: q['limit'] }); }
}

/**
 * Signed gateway callback. Outside admin authentication and the /admin prefix: authenticity comes only from the HMAC over the
 * exact raw body. Documented in OpenAPI separately from the admin contract.
 */
@Controller()
export class WebhookController {
  constructor(private readonly svc: PaymentsService) {}

  @Public() @Post(RAZORPAY_WEBHOOK_PATH) @HttpCode(200)
  @ApiTags('payments')
  @ApiOperation({ operationId: 'receiveRazorpayWebhook', summary: 'Signed Razorpay callback (no session; authenticity is the HMAC over the raw body)', description: 'Duplicate event ids produce no second effect. Invalid signature answers 403 FORBIDDEN. Mismatched amount/currency/order is recorded and rejected without capturing.' })
  @ApiHeader({ name: 'x-razorpay-signature', required: true })
  @ApiHeader({ name: 'x-razorpay-event-id', required: true })
  @ApiResponse({ status: 200, description: 'One of processed, duplicate, ignored, rejected_mismatch, unknown_order' })
  razorpay(@Req() req: RawBodyRequest<Request>, @Headers('x-razorpay-signature') signature?: string, @Headers('x-razorpay-event-id') eventId?: string) {
    return this.svc.handleWebhook((req as { rawBody?: Buffer }).rawBody, signature, eventId);
  }
}
