import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { DB, type Database } from '../../db/db.module';
import { RedisService } from '../../integrations/redis/redis.module';
import { Public } from '../auth/decorators';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly redis: RedisService,
  ) {}

  @Get('live')
  @ApiOperation({ operationId: 'getLiveness', summary: 'Process liveness (no dependencies checked)' })
  @ApiOkResponse({ description: '{ status: "ok" }' })
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOperation({ operationId: 'getReadiness', summary: 'Readiness: PostgreSQL required; Redis reported as degraded, not fatal' })
  @ApiOkResponse({ description: '{ status, checks: { postgres, redis } }' })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL unavailable' })
  async ready(@Res({ passthrough: true }) res: Response) {
    let postgres: boolean;
    try {
      await this.db.execute(sql`select 1`);
      postgres = true;
    } catch {
      postgres = false;
    }
    const redis = this.redis.configured ? ((await this.redis.ping()) ? 'up' : 'down') : 'not_configured';
    if (!postgres) res.status(503);
    return {
      status: postgres ? (redis === 'down' ? 'degraded' : 'ok') : 'unavailable',
      checks: { postgres: postgres ? 'up' : 'down', redis },
    };
  }
}
