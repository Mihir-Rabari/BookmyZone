import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import type { AdminRequest } from '../../common/auth/principal';
import { IdempotencyService } from '../../common/db/idempotency.service';
import { Doc } from '../../common/http/doc';
import { ConfigService, type ConfigArea } from './config.service';

@Controller('venues/:venueId')
export class ConfigController {
  constructor(private readonly svc: ConfigService, private readonly idem: IdempotencyService) {}

  private async publish(area: ConfigArea, req: AdminRequest, body: unknown) {
    const r = await this.idem.run(req, body, async (tx) => ({ status: 201, body: await this.svc.publish(tx, req.venue!, req.principal!.userId, area, body) }));
    return r.body;
  }

  @Get('policies') @Doc('getPolicies')
  getPolicies(@Req() req: AdminRequest) { return this.svc.list(req.venue!, 'policies'); }
  @Post('policies/preview') @HttpCode(200) @Doc('previewPoliciesChange')
  previewPolicies(@Req() req: AdminRequest, @Body() body: unknown) { return this.svc.preview(req.venue!, 'policies', body); }
  @Post('policies/versions') @HttpCode(201) @Doc('publishPoliciesVersion')
  publishPolicies(@Req() req: AdminRequest, @Body() body: unknown) { return this.publish('policies', req, body); }

  @Get('pricing') @Doc('getPricing')
  getPricing(@Req() req: AdminRequest) { return this.svc.list(req.venue!, 'pricing'); }
  @Post('pricing/preview') @HttpCode(200) @Doc('previewPricingChange')
  previewPricing(@Req() req: AdminRequest, @Body() body: unknown) { return this.svc.preview(req.venue!, 'pricing', body); }
  @Post('pricing/versions') @HttpCode(201) @Doc('publishPricingVersion')
  publishPricing(@Req() req: AdminRequest, @Body() body: unknown) { return this.publish('pricing', req, body); }

  @Get('schedule') @Doc('getSchedule')
  getSchedule(@Req() req: AdminRequest) { return this.svc.list(req.venue!, 'schedule'); }
  @Post('schedule/preview') @HttpCode(200) @Doc('previewScheduleChange')
  previewSchedule(@Req() req: AdminRequest, @Body() body: unknown) { return this.svc.preview(req.venue!, 'schedule', body); }
  @Post('schedule/versions') @HttpCode(201) @Doc('publishScheduleVersion')
  publishSchedule(@Req() req: AdminRequest, @Body() body: unknown) { return this.publish('schedule', req, body); }
}
