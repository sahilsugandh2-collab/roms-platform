import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { AuditController } from './audit.controller';

@Module({
  controllers: [NotificationsController, AuditController],
})
export class NotificationsModule {}
