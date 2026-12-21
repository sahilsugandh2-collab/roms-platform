import { Module } from '@nestjs/common';
import { QrPublicController } from './qr-public.controller';
import { QrPublicService } from './qr-public.service';
import { OrdersModule } from '../orders/orders.module';
import { MenuModule } from '../menu/menu.module';

@Module({
  imports: [OrdersModule, MenuModule],
  controllers: [QrPublicController],
  providers: [QrPublicService],
})
export class QrModule {}
