import { Controller, Get, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AdminRequest } from '../../common/auth/principal';
import { AllowPasswordChangePending, AuthenticatedOnly } from './decorators';
import { ROLE_PERMISSIONS } from './rbac';

@ApiTags('auth')
@ApiCookieAuth()
@Controller('me')
export class MeController {
  @Get()
  @AuthenticatedOnly()
  @AllowPasswordChangePending()
  @ApiOperation({ operationId: 'getCurrentAdmin', summary: 'Current admin identity, grants and effective MFA state' })
  @ApiOkResponse({ description: '{ userId, email, mfaVerified, mustChangePassword, grants: [{orgId, venueId, role, permissions}] }' })
  me(@Req() req: AdminRequest) {
    const p = req.principal!;
    return {
      userId: p.userId,
      email: p.email,
      mfaVerified: p.mfaVerified,
      mustChangePassword: p.mustChangePassword,
      grants: p.grants.map((g) => ({ ...g, permissions: [...ROLE_PERMISSIONS[g.role]].sort() })),
    };
  }
}
