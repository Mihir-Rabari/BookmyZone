import { Global, Inject, Injectable, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';

/**
 * Redis is cache/coordination only (never the system of record). Every operation degrades:
 * callers receive `null`/`false` on failure and must fall back to PostgreSQL-safe behaviour.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger('Redis');
  private readonly client: Redis | null;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = config.redisUrl
      ? new Redis(config.redisUrl, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          connectTimeout: 1_000,
          retryStrategy: (n) => Math.min(n * 200, 2_000),
        })
      : null;
    this.client?.on('error', (err: Error) => this.logger.warn(`redis error: ${err.message}`));
    this.client?.connect().catch(() => undefined);
  }

  get configured(): boolean {
    return this.client !== null;
  }

  async ping(): Promise<boolean> {
    if (!this.client) return false;
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  /** Atomic fixed-window counter. Returns null when Redis is unavailable (caller must fall back). */
  async incrWindow(key: string, windowSeconds: number): Promise<number | null> {
    if (!this.client) return null;
    try {
      const n = await this.client.incr(key);
      if (n === 1) await this.client.expire(key, windowSeconds);
      return n;
    } catch {
      return null;
    }
  }

  /** Like incrWindow but also reports the seconds left in the window. Null when Redis is unavailable. */
  async incrWindowWithTtl(key: string, windowSeconds: number): Promise<{ count: number; ttlSeconds: number } | null> {
    if (!this.client) return null;
    try {
      const n = await this.client.incr(key);
      let ttl = await this.client.ttl(key);
      if (n === 1 || ttl < 0) {
        await this.client.expire(key, windowSeconds);
        ttl = windowSeconds;
      }
      return { count: n, ttlSeconds: ttl };
    } catch {
      return null;
    }
  }

  /** Best-effort delete. Returns false when Redis is unavailable. */
  async del(key: string): Promise<boolean> {
    if (!this.client) return false;
    try {
      await this.client.del(key);
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      this.client.disconnect();
    }
  }
}

@Global()
@Module({ providers: [RedisService], exports: [RedisService] })
export class RedisModule {}
