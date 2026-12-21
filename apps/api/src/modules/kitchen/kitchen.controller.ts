import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { KitchenService } from './kitchen.service';

@Controller('kitchen')
export class KitchenController {
  constructor(private readonly kitchen: KitchenService) {}

  @Get('tickets')
  list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.kitchen.list(ctx, query);
  }

  @Get('tickets/:id')
  get(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.kitchen.getTicket(ctx, id);
  }

  @Post('tickets/:id/accept')
  accept(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.kitchen.accept(ctx, id);
  }

  @Post('tickets/:id/start')
  start(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.kitchen.start(ctx, id);
  }

  @Post('tickets/:id/ready')
  ready(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.kitchen.ready(ctx, id);
  }

  @Post('ticket-items/:id/ready')
  readyItem(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.kitchen.readyItem(ctx, id);
  }
}
