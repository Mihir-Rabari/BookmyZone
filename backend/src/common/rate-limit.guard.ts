import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { APP_CONFIG, type AppConfig } from '../config/configuration';
import { RedisService } from '../integrations/redis/redis.module';
import { AppException } from './errors/app-exception';

/**
 * Per-client API rate limit. Redis provides a shared counter; if Redis is unavailable the guard
 * degrades to a per-process counter instead of failing open (security controls fail safe).
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly local = new Map<string, { n: number; resetAt: number }>();

  constructor(
    private readonly redis: RedisService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    if (req.path.startsWith('/health')) return true;
    const ip = req.ip ?? 'unknown';
    const windowId = Math.floor(Date.now() / 60_000);
    const key = `rl:${ip}:${windowId}`;
    let count = await this.redis.incrWindow(key, 70);
    if (count === null) count = this.bumpLocal(key);
    if (count > this.config.apiRateLimitPerMinute) {
      throw new AppException('RATE_LIMITED', 'Too many requests. Retry later.');
    }
    return true;
  }

  private bumpLocal(key: string): number {
    const now = Date.now();
    if (this.local.size > 10_000) {
      for (const [k, v] of this.local) if (v.resetAt < now) this.local.delete(k);
    }
    const cur = this.local.get(key);
    if (!cur || cur.resetAt < now) {
      this.local.set(key, { n: 1, resetAt: now + 70_000 });
      return 1;
    }
    cur.n += 1;
    return cur.n;
  }
}
