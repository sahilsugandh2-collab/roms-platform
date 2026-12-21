import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma/prisma.service';
import { AuthzService } from './auth/auth-context';
import { AuditService } from './audit/audit.service';
import { StorageService } from './storage/storage.service';
import { EventsGateway } from './events/events.gateway';
import { NotificationsService } from './notifications/notifications.service';
import { JobsService } from './jobs/jobs.service';
import { UploadController } from './upload.controller';

@Global()
@Module({
  controllers: [UploadController],
  providers: [PrismaService, AuthzService, AuditService, StorageService, EventsGateway, NotificationsService, JobsService],
  exports: [PrismaService, AuthzService, AuditService, StorageService, EventsGateway, NotificationsService, JobsService],
})
export class CoreModule {}
