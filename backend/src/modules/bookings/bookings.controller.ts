import { Body, Controller, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AdminRequest } from '../../common/auth/principal';
import { IdempotencyService, readIdempotencyKey, type IdempotentResult } from '../../common/db/idempotency.service';
import { TxService, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { Doc } from '../../common/http/doc';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { AuthService } from '../auth/auth.service';
import { cancelRefundBlock } from '../payments/payments-core.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { AvailabilityService } from './availability.service';
import { BookingChangesService } from './booking-changes.service';
import { BookingsService } from './bookings.service';
import { OperationsService } from './operations.service';
import { CheckoutHoldsService } from './checkout-holds.service';
import { QuotesService } from './quotes.service';
import { GameChangeService } from './game-change.service';
import { SessionChargesService } from './session-charges.service';

const uuid = () => new ParseUUIDPipe();

@Controller('venues/:venueId')
export class BookingsController {
  constructor(
    private readonly txs: TxService,
    private readonly idem: IdempotencyService,
    private readonly availability: AvailabilityService,
    private readonly quotes: QuotesService,
    private readonly checkoutHolds: CheckoutHoldsService,
    private readonly bookings: BookingsService,
    private readonly changes: BookingChangesService,
    private readonly ops: OperationsService,
    private readonly intents: PaymentIntentsService,
    private readonly sessionCharges: SessionChargesService,
    private readonly gameChange: GameChangeService,
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly appConfig: AppConfig,
  ) {}

  /** Runs an idempotent mutation; the HTTP status of the first execution is replayed. */
  private async idempotent<T>(req: AdminRequest, res: Response, body: unknown, status: number, work: (tx: Tx) => Promise<T>): Promise<T> {
    const r = await this.idem.run(req, body, async (tx): Promise<IdempotentResult<T>> => ({ status, body: await work(tx) }));
    res.status(r.status);
    if (r.replayed) res.setHeader('Idempotency-Replayed', 'true');
    return r.body;
  }

  @Post('availability/search') @HttpCode(200) @Doc('searchAvailability')
  search(@Req() req: AdminRequest, @Body() body: unknown) { return this.availability.search(req.venue!, body); }

  @Post('stations/free-search') @HttpCode(200) @Doc('searchFreeStations')
  freeStations(@Req() req: AdminRequest, @Body() body: unknown) { return this.availability.freeStations(req.venue!, body); }

  @Post('quotes') @HttpCode(201) @Doc('createQuote')
  quote(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.quotes.create(tx, req.venue!, req.principal!.userId, body)); }

  @Post('quotes/:id/hold') @HttpCode(200) @Doc('holdQuote')
  holdQuote(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.txs.run((tx) => this.checkoutHolds.hold(tx, req.venue!, id, null)); }

  @Post('quotes/:id/release-hold') @HttpCode(200) @Doc('releaseQuoteHold')
  releaseQuoteHold(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.checkoutHolds.release(tx, req.venue!, id, null, body)); }

  @Post('bookings') @HttpCode(201) @Doc('createBooking')
  create(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    return this.idempotent(req, res, body, 201, (tx) => this.bookings.create(tx, req.venue!, req.principal!.userId, body));
  }

  @Post('bookings/:id/confirm-payment') @HttpCode(200) @Doc('confirmBookingPayment')
  confirmPayment(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idempotent(req, res, body, 200, (tx) => this.bookings.confirmPayment(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Get('bookings') @Doc('listBookings')
  list(@Req() req: AdminRequest, @Query() q: Record<string, string>) {
    return this.bookings.list(req.venue!, { from: q['from'], to: q['to'], state: q['state'], customerId: q['customerId'], stationId: q['stationId'], cursor: q['cursor'], limit: q['limit'] });
  }

  @Get('bookings/:id') @Doc('getBooking')
  get(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.bookings.get(req.venue!, id); }

  @Post('bookings/:id/check-in') @HttpCode(200) @Doc('checkInBooking')
  async checkIn(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    readIdempotencyKey(req);
    // Serialized with the main transaction by the booking row lock: a due booking is released before check-in is judged.
    if (await this.changes.expireShowupIfDue(req.venue!.id, id)) {
      throw new AppException('SHOWUP_EXPIRED', 'The show-up deadline has passed; the booking was released to attention', { details: { bookingId: id, state: 'released_attention' } });
    }
    return this.idempotent(req, res, body, 200, (tx) => this.changes.checkIn(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('bookings/:id/shift-search') @HttpCode(200) @Doc('searchBookingShift')
  shiftSearch(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.changes.searchShift(req.venue!, id, body); }

  @Post('bookings/:id/shift') @HttpCode(200) @Doc('shiftBooking')
  shift(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idempotent(req, res, body, 200, (tx) => this.changes.shift(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('bookings/:id/adjust-arrival') @HttpCode(200) @Doc('adjustBookingArrival')
  adjust(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idempotent(req, res, body, 200, (tx) => this.changes.adjustArrival(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('bookings/:id/cancel-preview') @HttpCode(200) @Doc('previewBookingCancellation')
  cancelPreview(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.txs.run((tx) => this.bookings.previewCancellation(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('bookings/:id/cancel') @HttpCode(200) @Doc('cancelBooking')
  async cancel(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    const out = await this.idempotent(req, res, body, 200, (tx) => this.bookings.cancel(tx, req.venue!, req.principal!.userId, id, body));
    // The cancellation committed with its refunds as `requested`; the gateway is called now, outside any transaction.
    const refund = out.refund;
    if (!refund || refund.refunds.length === 0) return out;
    const rows = await this.intents.settleRefunds(refund.refunds.map((x) => x.id));
    return { ...out, refund: cancelRefundBlock(rows, refund.requiredMinor, refund.feeMinor, req.venue!.currency) };
  }

  @Post('bookings/:id/no-show') @HttpCode(200) @Doc('confirmBookingNoShow')
  noShow(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idempotent(req, res, body, 200, (tx) => this.bookings.confirmNoShow(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Post('sessions/:id/complete') @HttpCode(200) @Doc('completeSession')
  async complete(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    const key = readIdempotencyKey(req);
    // Refunding the unused time is a refund: it needs the refund permission and a recent two-factor check, exactly like a refund of a payment.
    if ((body as { settlement?: unknown } | null)?.settlement === 'refund_unused') await this.assertRefundAuthority(req);
    const out = await this.idempotent(req, res, body, 200, (tx) => this.changes.completeSession(tx, req.venue!, req.principal!.userId, id, key, body));
    // A gateway refund committed as `requested`; the gateway is called now, outside any transaction.
    const refundIds = out.settlement?.refundIds ?? [];
    if (refundIds.length === 0) return out;
    const rows = await this.intents.settleRefunds(refundIds);
    return { ...out, settlement: { ...out.settlement!, refundState: rows.every((x) => x.state === 'processed') ? 'processed' : rows.some((x) => x.state === 'failed') ? 'failed' : 'processing' } };
  }

  private async assertRefundAuthority(req: AdminRequest): Promise<void> {
    if (!req.permissions?.has('refund:create')) throw new AppException('FORBIDDEN', 'Refunding the unused time needs the refund permission');
    if (this.appConfig.mfaRequired && !(await this.auth.hasRecentStepUp(req.principal!.sessionId))) {
      throw new AppException('MFA_REQUIRED', 'Recent two-factor verification is required for this action', { details: { reason: 'step_up_required', verifyEndpoint: '/api/auth/two-factor/verify-totp' } });
    }
  }

  @Post('sessions/:id/end-preview') @HttpCode(200) @Doc('previewSessionEnd')
  endPreview(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.sessionCharges.previewEnd(req.venue!, id, body); }

  @Post('sessions/:id/extend-preview') @HttpCode(200) @Doc('previewSessionExtension')
  extendPreview(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.sessionCharges.previewExtension(req.venue!, id, body); }

  @Post('sessions/:id/extend') @HttpCode(200) @Doc('extendSession')
  extend(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    const key = readIdempotencyKey(req);
    return this.idempotent(req, res, body, 200, (tx) => this.sessionCharges.extend(tx, req.venue!, req.principal!.userId, id, key, body));
  }

  @Post('sessions/:id/change-game-preview') @HttpCode(200) @Doc('previewSessionGameChange')
  changeGamePreview(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.gameChange.preview(req.venue!, id, body); }

  @Post('sessions/:id/change-game') @HttpCode(200) @Doc('changeSessionGame')
  changeGame(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    const key = readIdempotencyKey(req);
    return this.idempotent(req, res, body, 200, (tx) => this.gameChange.change(tx, req.venue!, req.principal!.userId, id, key, body));
  }

  @Get('holds') @Doc('listBookingHolds')
  holds(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.bookings.listHolds(req.venue!, { cursor: q['cursor'], limit: q['limit'], kind: q['kind'] }); }

  @Post('holds/:id/release') @HttpCode(200) @Doc('releaseBookingHold')
  releaseHold(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.idempotent(req, res, body, 200, (tx) => this.bookings.releaseHold(tx, req.venue!, req.principal!.userId, id, body));
  }

  @Get('attention') @Doc('listAttentionCases')
  attention(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.ops.listAttention(req.venue!, { state: q['state'], kind: q['kind'], cursor: q['cursor'], limit: q['limit'] }); }

  @Post('attention/:id/resolve') @HttpCode(200) @Doc('resolveAttentionCase')
  async resolve(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string, @Body() body: unknown) {
    const out = await this.idempotent(req, res, body, 200, (tx) => this.ops.resolve(tx, req.venue!, req.principal!.userId, id, body));
    await this.intents.driveVenue(req.venue!.id); // refunds created by a cancel_refund resolution are sent after the commit
    return out;
  }

  @Get('sessions') @Doc('listSessions')
  sessionList(@Req() req: AdminRequest, @Query() q: Record<string, string>) {
    return this.ops.listSessions(req.venue!, { status: q['status'], stationId: q['stationId'], bookingId: q['bookingId'], date: q['date'], cursor: q['cursor'], limit: q['limit'] });
  }

  @Get('live-floor') @Header('Cache-Control', 'no-store') @Doc('getLiveFloor')
  liveFloor(@Req() req: AdminRequest, @Query('at') at?: string) { return this.ops.liveFloor(req.venue!, at); }
}
