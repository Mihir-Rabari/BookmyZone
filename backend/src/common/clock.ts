import { Global, Injectable, Module } from '@nestjs/common';

/** Injectable time source so expiry/grace/lead-time rules are testable without sleeping. */
@Injectable()
export class ClockService {
  private fixed: Date | null = null;
  now(): Date {
    return this.fixed ? new Date(this.fixed) : new Date();
  }
  /** Test hook only. Pass null to return to the real clock. */
  freeze(at: Date | null): void {
    this.fixed = at;
  }
}

@Global()
@Module({ providers: [ClockService], exports: [ClockService] })
export class ClockModule {}
