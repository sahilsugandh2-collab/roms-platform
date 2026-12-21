import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { Request } from 'express';
import { Public } from '../../common/auth/auth-context';
import { QrPublicService } from './qr-public.service';

/** Public, unauthenticated guest endpoints. Only token-scoped table ordering data is exposed. */
@Controller('public/qr')
export class QrPublicController {
  constructor(private readonly qr: QrPublicService) {}

  @Public()
  @Get(':token')
  session(@Param('token') token: string) {
    return this.qr.session(token);
  }

  @Public()
  @Post(':token/orders')
  placeOrder(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    return this.qr.placeOrder(token, body, req.ip || req.socket?.remoteAddress || 'unknown');
  }

  @Public()
  @Get(':token/orders/:orderId')
  track(@Param('token') token: string, @Param('orderId') orderId: string, @Query('phone') phone: string) {
    return this.qr.trackOrder(token, orderId, phone);
  }
}
