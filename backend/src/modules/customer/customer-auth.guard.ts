import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppException } from '../../common/errors/app-exception';
import { CustomerAuthService, type CustomerPrincipal } from './customer-auth.service';

export interface CustomerRequest extends Request {
  customer?: CustomerPrincipal;
  customerToken?: string;
}

/** Bearer-token guard for /customer routes. The admin guard skips these routes (they are @Public to it); this one never accepts admin cookies. */
@Injectable()
export class CustomerAuthGuard implements CanActivate {
  constructor(private readonly auth: CustomerAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<CustomerRequest>();
    const header = req.headers.authorization ?? '';
    const m = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(header);
    if (!m) throw new AppException('AUTH_REQUIRED', 'Sign in to continue');
    const principal = await this.auth.authenticate(m[1]!);
    if (!principal) throw new AppException('SESSION_EXPIRED', 'Your session expired. Sign in again.');
    req.customer = principal;
    req.customerToken = m[1]!;
    return true;
  }
}
