import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { AuthContext, CurrentAuth, Public } from '../../common/auth/auth-context';
import { sessionCookieName } from '../../common/auth/auth.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private cookieOptions(expiresAt?: string) {
    const base = {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: process.env.SESSION_COOKIE_SECURE === 'true',
      path: '/',
    };
    if (expiresAt) {
      return { ...base, maxAge: Math.max(0, new Date(expiresAt).getTime() - Date.now()) };
    }
    return base;
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(body, { ip: req.ip, userAgent: req.headers['user-agent'] });
    res.cookie(sessionCookieName(), result.token, this.cookieOptions(result.expiresAt));
    return result;
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentAuth() ctx: AuthContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.logout(ctx, { ip: req.ip });
    res.clearCookie(sessionCookieName(), { path: '/' });
    return result;
  }

  @Get('me')
  me(@CurrentAuth() ctx: AuthContext) {
    return this.auth.me(ctx);
  }

  @Patch('me')
  updateProfile(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.auth.updateProfile(ctx, body);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(@Body() body: unknown, @Req() req: Request) {
    return this.auth.forgotPassword(body, { ip: req.ip });
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() body: unknown, @Req() req: Request) {
    return this.auth.resetPassword(body, { ip: req.ip });
  }

  @Post('change-password')
  @HttpCode(200)
  changePassword(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.auth.changePassword(ctx, body);
  }

  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@CurrentAuth() ctx: AuthContext) {
    return this.auth.mfaSetup(ctx);
  }

  @Post('mfa/enable')
  @HttpCode(200)
  mfaEnable(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.auth.mfaEnable(ctx, body);
  }

  @Post('mfa/disable')
  @HttpCode(200)
  mfaDisable(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.auth.mfaDisable(ctx, body);
  }

  @Get('sessions')
  sessions(@CurrentAuth() ctx: AuthContext) {
    return this.auth.listSessions(ctx);
  }

  @Delete('sessions/:id')
  revokeSession(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.auth.revokeSession(ctx, id);
  }
}
