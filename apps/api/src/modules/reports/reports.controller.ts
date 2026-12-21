import { Controller, Get, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { ReportsService } from './reports.service';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('dashboard')
  dashboard(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.reports.dashboard(ctx, query);
  }

  @Get('sales')
  sales(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.reports.sales(ctx, query);
  }

  @Get('inventory')
  inventory(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.reports.inventory(ctx, query);
  }

  @Get('finance')
  finance(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.reports.finance(ctx, query);
  }

  @Get('export')
  async export(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>, @Res() res: Response) {
    const out = await this.reports.exportCsv(ctx, query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.fileName}"`);
    res.send('\uFEFF' + out.csv);
  }
}
