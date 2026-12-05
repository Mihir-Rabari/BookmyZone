import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RateLimitGuard } from '../../common/rate-limit.guard';
import { AdminAuthGuard } from './admin-auth.guard';
import { AdminBootstrapService } from './bootstrap.service';
import { AuthService } from './auth.service';
import { MeController } from './me.controller';

@Global()
@Module({
  controllers: [MeController],
  providers: [
    AuthService,
    AdminBootstrapService,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: AdminAuthGuard },
  ],
  exports: [AuthService, AdminBootstrapService],
})
export class AuthModule {}
