import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { AdminRequest } from '../../common/auth/principal';
import { AppException } from '../../common/errors/app-exception';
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
  @ApiOkResponse({ description: 'Page of audit events: { items, nextCursor }' })
  list(
    @Param('venueId', new ParseUUIDPipe()) _venueId: string,
    @Req() req: AdminRequest,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ) {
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
    return this.audit.list(req.venue!, { limit, ...(before ? { before } : {}) });
  }
}
