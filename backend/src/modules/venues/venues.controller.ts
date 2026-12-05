import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { Inject } from '@nestjs/common';
import type { AdminRequest } from '../../common/auth/principal';
import { DB, type Database } from '../../db/db.module';
import { venues } from '../../db/schema';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { enabledPaymentMethods } from '../payments/payment-methods';
import { AuthenticatedOnly, RequirePermission } from '../auth/decorators';

@ApiTags('venues')
@ApiCookieAuth()
@Controller('venues')
export class VenuesController {
  constructor(@Inject(DB) private readonly db: Database, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get()
  @AuthenticatedOnly()
  @ApiOperation({ operationId: 'listVenues', summary: 'Venues the current admin may access' })
  @ApiOkResponse({ description: '{ items: Venue[], nextCursor: null }' })
  async list(@Req() req: AdminRequest) {
    const grants = req.principal!.grants;
    const orgWide = grants.filter((g) => g.venueId === null).map((g) => g.orgId);
    const single = grants.filter((g) => g.venueId !== null).map((g) => g.venueId as string);
    const scope = [
      orgWide.length ? inArray(venues.orgId, orgWide) : undefined,
      single.length ? inArray(venues.id, single) : undefined,
    ].filter((c): c is NonNullable<typeof c> => c !== undefined);
    if (scope.length === 0) return { items: [], nextCursor: null };
    const items = await this.db
      .select({ id: venues.id, orgId: venues.orgId, name: venues.name, timezone: venues.timezone, currency: venues.currency })
      .from(venues)
      .where(and(eq(venues.active, true), isNull(venues.deletedAt), or(...scope)))
      .orderBy(venues.name);
    return { items, nextCursor: null };
  }

  @Get(':venueId')
  @RequirePermission('venue:read')
  @ApiOperation({ operationId: 'getVenue', summary: 'Venue details (venue-scoped)' })
  @ApiOkResponse({ description: 'Venue, including paymentMethods: the payment methods currently enabled (razorpay is omitted while RAZORPAY_ENABLED is off)' })
  get(@Param('venueId', new ParseUUIDPipe()) _venueId: string, @Req() req: AdminRequest) {
    const v = req.venue!;
    return { id: v.id, orgId: v.orgId, timezone: v.timezone, currency: v.currency, paymentMethods: enabledPaymentMethods(this.config) };
  }
}
