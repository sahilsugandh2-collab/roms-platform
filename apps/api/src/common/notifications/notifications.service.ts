import { Injectable, Logger } from '@nestjs/common';
import { NotificationSeverity } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EventsGateway } from '../events/events.gateway';
import { serialize } from '../serialize';

export interface NotifyPayload {
  type: string;
  title: string;
  body: string;
  link?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  severity?: NotificationSeverity;
}

export interface NotifyOptions {
  excludeUserIds?: string[];
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');
  constructor(private readonly prisma: PrismaService, private readonly events: EventsGateway) {}

  /** Create in-app notifications for explicit users and push them over WebSockets. */
  async notifyUsers(userIds: string[], organizationId: string, outletId: string | null, payload: NotifyPayload, opts: NotifyOptions = {}): Promise<number> {
    const excluded = new Set(opts.excludeUserIds ?? []);
    const unique = Array.from(new Set(userIds)).filter((id) => id && !excluded.has(id));
    if (unique.length === 0) return 0;
    const prefs = await this.prisma.notificationPreference.findMany({ where: { userId: { in: unique }, type: payload.type } });
    const disabled = new Set(prefs.filter((p) => !p.inApp).map((p) => p.userId));
    let created = 0;
    for (const userId of unique) {
      if (disabled.has(userId)) continue;
      try {
        const n = await this.prisma.notification.create({
          data: {
            organizationId,
            outletId: outletId ?? null,
            userId,
            type: payload.type,
            title: payload.title,
            body: payload.body,
            link: payload.link ?? null,
            entityType: payload.entityType ?? null,
            entityId: payload.entityId ?? null,
            severity: payload.severity ?? 'INFO',
          },
        });
        created += 1;
        this.events.emitToUser(userId, 'notification.created', serialize(n));
      } catch (err) {
        this.logger.warn(`Failed to notify user ${userId}: ${(err as Error).message}`);
      }
    }
    return created;
  }

  /** Resolve active users holding a permission (org-wide or at the given outlet) and notify them. */
  async notifyByPermission(
    organizationId: string,
    outletId: string | null,
    permission: string,
    payload: NotifyPayload,
    opts: NotifyOptions = {},
  ): Promise<number> {
    const assignments = await this.prisma.userRoleAssignment.findMany({
      where: {
        organizationId,
        ...(outletId ? { OR: [{ outletId: null }, { outletId }] } : {}),
        role: { permissions: { some: { permission: { code: permission } } } },
        user: { isActive: true },
      },
      select: { userId: true },
    });
    const userIds = Array.from(new Set(assignments.map((a) => a.userId)));
    return this.notifyUsers(userIds, organizationId, outletId, payload, opts);
  }
}
