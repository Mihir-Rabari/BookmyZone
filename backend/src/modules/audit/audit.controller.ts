import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { AdminRequest } from '../../common/auth/principal';
import { AppException } from '../../common/errors/app-exception';
import { AuditPageDto } from '../../contracts/dto/response.dto';
import { RequirePermission } from '../auth/decorators';
import { AuditService } from './audit.service';

@ApiTags('audit')
@ApiCookieAuth()
@Controller('venues/:venueId/audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermission('audit:read')
  @ApiOperation({ operationId: 'listAuditEvents', summary: 'List append-only audit events for the venue (newest first)' })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } })
  @ApiQuery({ name: 'cursor', required: false, description: 'ISO timestamp returned as nextCursor', schema: { type: 'string', format: 'date-time' } })
  @ApiQuery({ name: 'actor', required: false, description: 'Acting admin user id (uuid) or system actor label (for example `bootstrap`)' })
  @ApiQuery({ name: 'action', required: false, description: 'Exact action name, for example `booking.shifted`' })
  @ApiQuery({ name: 'entityType', required: false, description: 'Entity type, for example `booking`' })
  @ApiQuery({ name: 'from', required: false, description: 'Inclusive lower bound of occurredAt', schema: { type: 'string', format: 'date-time' } })
  @ApiQuery({ name: 'to', required: false, description: 'Exclusive upper bound of occurredAt', schema: { type: 'string', format: 'date-time' } })
  @ApiOkResponse({ description: 'Page of audit events', type: AuditPageDto })
  list(
    @Param('venueId', new ParseUUIDPipe()) _venueId: string,
    @Req() req: AdminRequest,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
    @Query('actor') actor?: string,
    @Query('action') action?: string,
    @Query('entityType') entityType?: string,
    @Query('from') fromRaw?: string,
    @Query('to') toRaw?: string,
  ) {
    const instant = (v: string | undefined, path: string): Date | undefined => {
      if (v === undefined || v === '') return undefined;
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw new AppException('INVALID_INPUT', `${path} must be an ISO instant`, { fieldErrors: [{ path, message: 'invalid instant' }] });
      return d;
    };
    const from = instant(fromRaw, 'from');
    const to = instant(toRaw, 'to');
    if (from && to && to <= from) throw new AppException('INVALID_INTERVAL', 'to must be after from');
    for (const [path, v] of [['actor', actor], ['action', action], ['entityType', entityType]] as const) {
      if (v !== undefined && (v.length === 0 || v.length > 200)) throw new AppException('INVALID_INPUT', `${path} must be 1..200 characters`, { fieldErrors: [{ path, message: 'must be 1..200 characters' }] });
    }
    const limit = limitRaw === undefined ? 50 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new AppException('INVALID_INPUT', 'limit must be an integer between 1 and 100', {
        fieldErrors: [{ path: 'limit', message: 'must be between 1 and 100' }],
      });
    }
    let before: Date | undefined;
    if (cursor) {
      before = new Date(cursor);
      if (Number.isNaN(before.getTime())) {
        throw new AppException('INVALID_INPUT', 'cursor is invalid', { fieldErrors: [{ path: 'cursor', message: 'invalid cursor' }] });
      }
    }
    return this.audit.list(req.venue!, {
      limit, ...(before ? { before } : {}), ...(actor ? { actor } : {}), ...(action ? { action } : {}), ...(entityType ? { entityType } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}),
    });
  }
}
