import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { notificationPrefsSchema } from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService, CurrentAuth, getPagination, pageMeta } from '../../common/auth/auth-context';
import { badRequest, notFound } from '../../common/errors';
import { parse } from '../../common/zod';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService, private readonly authz: AuthzService) {}

  @Get()
  async list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    const { page, pageSize, skip, take } = getPagination(query, 20);
    const where: any = { userId: ctx.userId, organizationId: ctx.organizationId };
    if (query.unread === 'true') where.isRead = false;
    if (query.severity) where.severity = String(query.severity);
    if (query.type) where.type = String(query.type);
    const [total, rows, unreadCount] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.notification.count({ where: { userId: ctx.userId, organizationId: ctx.organizationId, isRead: false } }),
    ]);
    return { data: rows, meta: { ...pageMeta(total, page, pageSize), unreadCount } };
  }

  @Get('unread-count')
  async unreadCount(@CurrentAuth() ctx: AuthContext) {
    const count = await this.prisma.notification.count({ where: { userId: ctx.userId, organizationId: ctx.organizationId, isRead: false } });
    return { count };
  }

  @Post('read-all')
  async readAll(@CurrentAuth() ctx: AuthContext) {
    const res = await this.prisma.notification.updateMany({ where: { userId: ctx.userId, organizationId: ctx.organizationId, isRead: false }, data: { isRead: true, readAt: new Date() } });
    return { updated: res.count };
  }

  @Post(':id/read')
  async read(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    const n = await this.prisma.notification.findFirst({ where: { id, userId: ctx.userId, organizationId: ctx.organizationId } });
    if (!n) notFound('Notification not found');
    if (n.isRead) return n;
    return this.prisma.notification.update({ where: { id }, data: { isRead: true, readAt: new Date() } });
  }

  @Get('preferences')
  async preferences(@CurrentAuth() ctx: AuthContext) {
    this.authz.requirePermission(ctx, 'notifications:read');
    const rows = await this.prisma.notificationPreference.findMany({ where: { userId: ctx.userId, organizationId: ctx.organizationId }, orderBy: { type: 'asc' } });
    return rows;
  }

  @Put('preferences')
  async setPreferences(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    this.authz.requirePermission(ctx, 'notifications:read');
    const dto = parse(notificationPrefsSchema, body);
    const bad = dto.preferences.find((p) => !/^[A-Z][A-Z0-9_]{1,60}$/.test(p.type));
    if (bad) badRequest('Notification types must be uppercase identifiers', 'INVALID_NOTIFICATION_TYPE');
    const saved = await this.prisma.$transaction(async (tx) => {
      for (const p of dto.preferences) {
        await tx.notificationPreference.upsert({
          where: { userId_type: { userId: ctx.userId, type: p.type } },
          create: { organizationId: ctx.organizationId, userId: ctx.userId, type: p.type, inApp: p.inApp, email: p.email },
          update: { inApp: p.inApp, email: p.email },
        });
      }
      return tx.notificationPreference.findMany({ where: { userId: ctx.userId, organizationId: ctx.organizationId }, orderBy: { type: 'asc' } });
    });
    return saved;
  }
}
