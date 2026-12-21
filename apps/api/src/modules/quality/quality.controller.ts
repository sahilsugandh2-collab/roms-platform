import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { QualityService } from './quality.service';

@Controller('quality')
export class QualityController {
  constructor(private readonly quality: QualityService) {}

  @Get('templates')
  listTemplates(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.quality.listTemplates(ctx, query);
  }

  @Post('templates')
  createTemplate(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.quality.createTemplate(ctx, body);
  }

  @Get('templates/:id')
  getTemplate(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.quality.getTemplate(ctx, id);
  }

  @Patch('templates/:id')
  updateTemplate(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.quality.updateTemplate(ctx, id, body);
  }

  @Delete('templates/:id')
  removeTemplate(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.quality.removeTemplate(ctx, id);
  }

  @Get('runs')
  listRuns(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.quality.listRuns(ctx, query);
  }

  @Post('runs')
  createRun(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.quality.createRun(ctx, body);
  }

  @Get('runs/:id')
  getRun(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.quality.getRun(ctx, id);
  }

  @Post('runs/:id/start')
  startRun(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.quality.startRun(ctx, id);
  }

  @Post('runs/:id/submit')
  submitRun(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.quality.submitRun(ctx, id, body);
  }

  @Post('runs/:id/verify')
  verifyRun(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.quality.verifyRun(ctx, id, body);
  }
}
