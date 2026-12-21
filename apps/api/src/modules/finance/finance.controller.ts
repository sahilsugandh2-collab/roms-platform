import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { FinanceService } from './finance.service';

@Controller('finance')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('expense-categories')
  listCategories(@CurrentAuth() ctx: AuthContext) {
    return this.finance.listCategories(ctx);
  }

  @Post('expense-categories')
  createCategory(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.finance.createCategory(ctx, body);
  }

  @Get('expenses')
  list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.finance.list(ctx, query);
  }

  @Post('expenses')
  create(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.finance.create(ctx, body);
  }

  @Post('expenses/:id/decision')
  decide(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.finance.decide(ctx, id, body);
  }
}
