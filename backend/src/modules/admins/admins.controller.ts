import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AdminRequest } from '../../common/auth/principal';
import { TxService } from '../../common/db/tx';
import { Doc } from '../../common/http/doc';
import { AdminsService } from './admins.service';

@Controller('venues/:venueId')
export class AdminsController {
  constructor(private readonly svc: AdminsService, private readonly txs: TxService) {}

  /** Not idempotent-replayed on purpose: a stored replay would keep the temporary password in the idempotency table. */
  @Post('admins/:userId/password-reset') @HttpCode(201) @Doc('resetAdminPassword')
  async reset(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('userId', new ParseUUIDPipe()) userId: string, @Body() body: unknown) {
    res.setHeader('Cache-Control', 'no-store');
    const secret = await this.svc.prepare();
    const result = await this.txs.run((tx) => this.svc.resetPassword(tx, req.venue!, req.principal!, userId, body, secret));
    await this.svc.clearSignInAttempts(result.email);
    return result.response;
  }
}
