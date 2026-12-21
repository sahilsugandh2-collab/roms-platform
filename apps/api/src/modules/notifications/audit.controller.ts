import { Controller, Get, Query } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService, CurrentAuth, getPagination, pageMeta } from '../../common/auth/auth-context';
import { badRequest } from '../../common/errors';
import { dateRangeFilter } from '../../common/dates';

@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService, private readonly authz: AuthzService) {}

  @Get()
  async list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    this.authz.requirePermission(ctx, 'audit:read');
    const { page, pageSize, skip, take } = getPagination(query, 30);
    const where: any = { organizationId: ctx.organizationId };
    if (this.authz.isOrgWide(ctx)) {
      if (query.outletId) where.outletId = String(query.outletId);
    } else {
      const outlets = await this.authz.getAccessibleOutlets(ctx);
      const allowed = query.outletId ? outlets.filter((o) => o.id === String(query.outletId)) : outlets;
      if (query.outletId && allowed.length === 0) badRequest('You do not have access to that outlet', 'OUTLET_FORBIDDEN');
      where.OR = [{ outletId: { in: allowed.map((o) => o.id) } }, { outletId: null, userId: ctx.userId }];
    }
    if (query.entityType) where.entityType = String(query.entityType);
    if (query.action) where.action = { contains: String(query.action), mode: 'insensitive' };
    if (query.userId) where.userId = String(query.userId);
    if (query.entityId) where.entityId = String(query.entityId);
    const range = dateRangeFilter(query.from, query.to);
    if (range) where.createdAt = range;
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { outlet: { select: { id: true, name: true, code: true } } },
      }),
    ]);
    const userIds = Array.from(new Set(rows.map((r) => r.userId).filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, email: true } });
    const map = new Map(users.map((u) => [u.id, u]));
    return {
      data: rows.map((r) => ({ ...r, userName: r.userId ? map.get(r.userId)?.fullName ?? null : null, userEmail: r.userId ? map.get(r.userId)?.email ?? null : null })),
      meta: pageMeta(total, page, pageSize),
    };
  }
}
