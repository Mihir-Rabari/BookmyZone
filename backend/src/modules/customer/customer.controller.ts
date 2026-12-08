import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { CustomerAuthGuard, type CustomerRequest } from './customer-auth.guard';
import { CustomerAuthService } from './customer-auth.service';
import { CustomerPortalService } from './customer-portal.service';

export const CUSTOMER_API_PATH = 'api/v1/customer';

/**
 * Customer-facing API for the standalone customer web app. Mounted outside the admin prefix. `@Public()` only opts out of the admin
 * session guard; every route except the OTP endpoints is behind CustomerAuthGuard (bearer token, customer sessions only).
 */
@Public()
@ApiExcludeController()
@Controller(CUSTOMER_API_PATH)
export class CustomerController {
  constructor(private readonly auth: CustomerAuthService, private readonly portal: CustomerPortalService) {}

  // ---- auth
  @Post('auth/otp/request') @HttpCode(200)
  requestOtp(@Req() req: CustomerRequest, @Body() body: unknown) { return this.auth.requestOtp(body, req.ip); }

  @Post('auth/otp/verify') @HttpCode(200)
  verifyOtp(@Req() req: CustomerRequest, @Body() body: unknown) { return this.auth.verifyOtp(body, req.headers['user-agent']); }

  @UseGuards(CustomerAuthGuard) @Post('auth/logout') @HttpCode(200)
  async logout(@Req() req: CustomerRequest) { await this.auth.logout(req.customerToken!); return { ok: true }; }

  @UseGuards(CustomerAuthGuard) @Get('me')
  me(@Req() req: CustomerRequest) { return this.auth.me(req.customer!); }

  @UseGuards(CustomerAuthGuard) @Patch('me')
  updateMe(@Req() req: CustomerRequest, @Body() body: unknown) { return this.auth.updateProfile(req.customer!, body); }

  // ---- venues / catalog / booking flow
  @UseGuards(CustomerAuthGuard) @Get('venues')
  venues() { return this.portal.listVenues(); }

  @UseGuards(CustomerAuthGuard) @Get('venues/:venueId')
  venue(@Param('venueId', new ParseUUIDPipe()) id: string) { return this.portal.venueInfo(id); }

  @UseGuards(CustomerAuthGuard) @Get('venues/:venueId/catalog')
  catalog(@Param('venueId', new ParseUUIDPipe()) id: string) { return this.portal.catalog(id); }

  @UseGuards(CustomerAuthGuard) @Post('venues/:venueId/availability') @HttpCode(200)
  availability(@Req() req: CustomerRequest, @Param('venueId', new ParseUUIDPipe()) id: string, @Body() body: unknown) { return this.portal.searchAvailability(id, req.customer!, body); }

  @UseGuards(CustomerAuthGuard) @Post('venues/:venueId/map') @HttpCode(200)
  map(@Req() req: CustomerRequest, @Param('venueId', new ParseUUIDPipe()) id: string, @Body() body: unknown) { return this.portal.stationMap(id, req.customer!, body); }

  @UseGuards(CustomerAuthGuard) @Post('venues/:venueId/quotes') @HttpCode(201)
  quote(@Req() req: CustomerRequest, @Param('venueId', new ParseUUIDPipe()) id: string, @Body() body: unknown) { return this.portal.createQuote(id, req.customer!, body); }

  /** Checkout hold: taken when the review screen opens, released when the person leaves it. POST so a page-close beacon can send it. */
  @UseGuards(CustomerAuthGuard) @Post('venues/:venueId/quotes/:quoteId/hold') @HttpCode(200)
  holdQuote(@Req() req: CustomerRequest, @Param('venueId', new ParseUUIDPipe()) id: string, @Param('quoteId', new ParseUUIDPipe()) quoteId: string) { return this.portal.holdQuote(id, req.customer!, quoteId); }

  @UseGuards(CustomerAuthGuard) @Post('venues/:venueId/quotes/:quoteId/release-hold') @HttpCode(200)
  releaseQuoteHold(@Req() req: CustomerRequest, @Param('venueId', new ParseUUIDPipe()) id: string, @Param('quoteId', new ParseUUIDPipe()) quoteId: string, @Body() body: unknown) { return this.portal.releaseQuoteHold(id, req.customer!, quoteId, body); }

  @UseGuards(CustomerAuthGuard) @Post('venues/:venueId/bookings') @HttpCode(201)
  book(@Req() req: CustomerRequest, @Param('venueId', new ParseUUIDPipe()) id: string, @Body() body: unknown) { return this.portal.createBooking(id, req.customer!, body); }

  @UseGuards(CustomerAuthGuard) @Post('bookings/:id/utr') @HttpCode(200)
  utr(@Req() req: CustomerRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) { return this.portal.submitUtr(req.customer!, id, body); }

  // ---- my bookings
  @UseGuards(CustomerAuthGuard) @Get('bookings/counts')
  counts(@Req() req: CustomerRequest) { return this.portal.bookingCounts(req.customer!); }

  @UseGuards(CustomerAuthGuard) @Get('bookings')
  bookings(@Req() req: CustomerRequest, @Query() q: Record<string, string>) { return this.portal.listBookings(req.customer!, q); }

  @UseGuards(CustomerAuthGuard) @Get('bookings/:id')
  booking(@Req() req: CustomerRequest, @Param('id', new ParseUUIDPipe()) id: string) { return this.portal.bookingDetail(req.customer!, id); }

  @UseGuards(CustomerAuthGuard) @Get('bookings/:id/bar')
  bar(@Req() req: CustomerRequest, @Param('id', new ParseUUIDPipe()) id: string) { return this.portal.barView(req.customer!, id); }

  @UseGuards(CustomerAuthGuard) @Post('bookings/:id/bar/orders') @HttpCode(201)
  barOrder(@Req() req: CustomerRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) { return this.portal.barOrder(req.customer!, id, body); }

  @UseGuards(CustomerAuthGuard) @Post('bookings/:id/cancel-preview') @HttpCode(200)
  cancelPreview(@Req() req: CustomerRequest, @Param('id', new ParseUUIDPipe()) id: string) { return this.portal.cancelPreview(req.customer!, id); }

  @UseGuards(CustomerAuthGuard) @Post('bookings/:id/cancel') @HttpCode(200)
  cancel(@Req() req: CustomerRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) { return this.portal.cancelBooking(req.customer!, id, body); }

  // ---- loyalty / memberships
  @UseGuards(CustomerAuthGuard) @Get('loyalty')
  loyalty(@Req() req: CustomerRequest) { return this.portal.loyaltySummary(req.customer!); }

  @UseGuards(CustomerAuthGuard) @Get('loyalty/:venueId/ledger')
  ledger(@Req() req: CustomerRequest, @Param('venueId', new ParseUUIDPipe()) id: string, @Query() q: Record<string, string>) { return this.portal.loyaltyLedger(req.customer!, id, q); }

  @UseGuards(CustomerAuthGuard) @Get('memberships')
  memberships(@Req() req: CustomerRequest) { return this.portal.membershipsSummary(req.customer!); }
}
