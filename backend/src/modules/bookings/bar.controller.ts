import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { AdminRequest } from '../../common/auth/principal';
import { TxService } from '../../common/db/tx';
import { Doc } from '../../common/http/doc';
import { BarService } from './bar.service';

const uuid = () => new ParseUUIDPipe();

@Controller('venues/:venueId')
export class BarController {
  constructor(private readonly bar: BarService, private readonly txs: TxService) {}

  @Get('bar/items') @Doc('listBarItems')
  items(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.bar.listItems(req.venue!, { status: q['status'] }); }
  @Post('bar/items') @HttpCode(201) @Doc('createBarItem')
  createItem(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.bar.createItem(tx, req.venue!, req.principal!.userId, body)); }
  @Patch('bar/items/:id') @Doc('updateBarItem')
  updateItem(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.bar.updateItem(tx, req.venue!, req.principal!.userId, id, body)); }
  @Post('bar/items/:id/stock') @HttpCode(200) @Doc('changeBarStock')
  stock(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.bar.changeStock(tx, req.venue!, req.principal!.userId, id, body)); }
  @Post('bar/items/:id/archive') @HttpCode(200) @Doc('archiveBarItem')
  archiveItem(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.bar.archiveItem(tx, req.venue!, req.principal!.userId, id, body)); }

  @Get('bar/orders') @Doc('listBarOrders')
  orders(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.bar.listOrders(req.venue!, { state: q['state'], bookingId: q['bookingId'] }); }
  @Post('bar/orders') @HttpCode(201) @Doc('createBarOrder')
  createOrder(@Req() req: AdminRequest, @Body() body: unknown) { return this.txs.run((tx) => this.bar.createForAdmin(tx, req.venue!, req.principal!.userId, body)); }
  @Post('bar/orders/:id/serve') @HttpCode(200) @Doc('serveBarOrder')
  serve(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.bar.serve(tx, req.venue!, req.principal!.userId, id, body)); }
  @Post('bar/orders/:id/cancel') @HttpCode(200) @Doc('cancelBarOrder')
  cancel(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.bar.cancel(tx, req.venue!, req.principal!.userId, id, body)); }

  @Get('bookings/:id/bar') @Doc('getBookingBarTab')
  tab(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.bar.getTab(req.venue!, id); }
  @Post('bookings/:id/bar/settle') @HttpCode(200) @Doc('settleBookingBarTab')
  settle(@Req() req: AdminRequest, @Param('id', uuid()) id: string, @Body() body: unknown) { return this.txs.run((tx) => this.bar.settle(tx, req.venue!, req.principal!.userId, id, body)); }
}
