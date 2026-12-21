import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { TablesService } from './tables.service';

@Controller()
export class TablesController {
  constructor(private readonly tables: TablesService) {}

  @Get('tables')
  list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.tables.list(ctx, query);
  }

  @Post('tables')
  create(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.tables.create(ctx, body);
  }

  @Patch('tables/:id')
  update(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.tables.update(ctx, id, body);
  }

  @Patch('tables/:id/status')
  setStatus(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.tables.setStatus(ctx, id, body);
  }

  @Delete('tables/:id')
  remove(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.tables.remove(ctx, id);
  }

  @Get('tables/:id/qr-tokens')
  listTokens(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.tables.listQrTokens(ctx, id);
  }

  @Post('tables/:id/qr-tokens')
  generateToken(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: { expiresInHours?: number; revokeExisting?: boolean }) {
    return this.tables.generateQrToken(ctx, id, body ?? {});
  }

  @Post('qr-tokens/:id/revoke')
  revokeToken(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.tables.revokeQrToken(ctx, id);
  }

  @Get('qr-tokens/:id/image')
  async image(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Query('format') format: string, @Res() res: Response) {
    const out = await this.tables.renderQrImage(ctx, id, format === 'png' ? 'png' : 'svg');
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Content-Disposition', `inline; filename="${out.fileName}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(out.body);
  }
}
