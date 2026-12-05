import { Controller, Get, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AdminRequest } from '../../common/auth/principal';
import { AuthenticatedOnly } from './decorators';
import { ROLE_PERMISSIONS } from './rbac';

@ApiTags('auth')
@ApiCookieAuth()
@Controller('me')
export class MeController {
  @Get()
  @AuthenticatedOnly()
  @ApiOperation({ operationId: 'getCurrentAdmin', summary: 'Current admin identity, grants and effective MFA state' })
  @ApiOkResponse({ description: '{ userId, email, mfaVerified, grants: [{orgId, venueId, role, permissions}] }' })
  me(@Req() req: AdminRequest) {
    const p = req.principal!;
    return {
      userId: p.userId,
      email: p.email,
      mfaVerified: p.mfaVerified,
      grants: p.grants.map((g) => ({ ...g, permissions: [...ROLE_PERMISSIONS[g.role]].sort() })),
    };
  }
}
