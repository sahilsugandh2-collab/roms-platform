import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { OrdersService } from './orders.service';
import { CashService } from './cash.service';

@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get('orders')
  list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.orders.list(ctx, query);
  }

  @Post('orders')
  create(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.orders.createFromPos(ctx, body);
  }

  @Get('orders/:id')
  get(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.orders.get(ctx, id);
  }

  @Post('orders/:id/confirm')
  confirm(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.orders.confirm(ctx, id);
  }

  @Patch('orders/:id/status')
  updateStatus(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.updateStatus(ctx, id, body);
  }

  @Post('orders/:id/cancel')
  cancel(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.orders.updateStatus(ctx, id, { status: 'CANCELLED', note: body?.reason });
  }

  @Post('orders/:id/discount')
  applyDiscount(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.applyDiscount(ctx, id, body);
  }

  @Post('orders/:id/items/:itemId/cancel')
  cancelItem(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.orders.cancelItem(ctx, id, itemId, body);
  }

  @Post('orders/:id/payments')
  collectPayments(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.collectPayments(ctx, id, body);
  }

  @Post('refunds')
  requestRefund(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.orders.requestRefund(ctx, body);
  }

  @Get('refunds')
  listRefunds(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.orders.listRefunds(ctx, query);
  }

  @Post('refunds/:id/decision')
  decideRefund(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.decideRefund(ctx, id, body);
  }
}

@Controller('cash-sessions')
export class CashController {
  constructor(private readonly cash: CashService) {}

  @Post()
  open(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.cash.open(ctx, body);
  }

  @Get()
  list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.cash.list(ctx, query);
  }

  @Get('current')
  current(@CurrentAuth() ctx: AuthContext, @Query('outletId') outletId: string) {
    return this.cash.current(ctx, outletId);
  }

  @Get(':id')
  get(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.cash.get(ctx, id);
  }

  @Post(':id/movements')
  addMovement(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.cash.addMovement(ctx, id, body);
  }

  @Post(':id/close')
  close(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.cash.close(ctx, id, body);
  }
}
