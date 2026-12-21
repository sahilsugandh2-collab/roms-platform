import { Injectable } from '@nestjs/common';
import { cashMovementSchema, closeCashSessionSchema, openCashSessionSchema } from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { round2 } from '../../common/dates';

@Injectable()
export class CashService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
  ) {}

  private async breakdown(tx: any, sessionId: string) {
    const groups: any[] = await tx.cashMovement.groupBy({ by: ['type'], where: { cashSessionId: sessionId }, _sum: { amount: true } });
    const sum = (t: string) => Number(groups.find((g) => g.type === t)?._sum?.amount ?? 0);
    const openingFloat = round2(sum('OPENING'));
    const cashSales = round2(sum('CASH_SALE'));
    const cashRefunds = round2(sum('CASH_REFUND'));
    const cashIn = round2(sum('CASH_IN'));
    const cashOut = round2(sum('CASH_OUT'));
    const expectedCash = round2(openingFloat + cashSales - cashRefunds + cashIn - cashOut);
    return { openingFloat, cashSales, cashRefunds, cashIn, cashOut, expectedCash };
  }

  private async decorate(tx: any, session: any, withMovements = false) {
    const breakdown = await this.breakdown(tx, session.id);
    const base = {
      ...session,
      openingFloat: Number(session.openingFloat),
      expectedCash: session.expectedCash !== null && session.expectedCash !== undefined ? Number(session.expectedCash) : null,
      countedCash: session.countedCash !== null && session.countedCash !== undefined ? Number(session.countedCash) : null,
      variance: session.variance !== null && session.variance !== undefined ? Number(session.variance) : null,
      liveExpectedCash: breakdown.expectedCash,
      breakdown,
    };
    if (!withMovements) return base;
    const movements = await tx.cashMovement.findMany({ where: { cashSessionId: session.id }, orderBy: { createdAt: 'asc' } });
    return { ...base, movements };
  }

  async open(ctx: AuthContext, body: unknown) {
    const dto = parse(openCashSessionSchema, body);
    this.authz.requirePermission(ctx, 'cash:operate', dto.outletId);
    const existing = await this.prisma.cashSession.findFirst({ where: { outletId: dto.outletId, openedByUserId: ctx.userId, status: 'OPEN' } });
    if (existing) conflict('You already have an open cash drawer for this outlet. Close it before opening another.', 'CASH_SESSION_OPEN');
    const session = await this.prisma.$transaction(async (tx) => {
      const created = await tx.cashSession.create({
        data: { organizationId: ctx.organizationId, outletId: dto.outletId, openedByUserId: ctx.userId, openingFloat: round2(Number(dto.openingFloat)), notes: dto.notes ?? null, status: 'OPEN' },
      });
      await tx.cashMovement.create({
        data: { organizationId: ctx.organizationId, outletId: dto.outletId, cashSessionId: created.id, type: 'OPENING', amount: round2(Number(dto.openingFloat)), reason: 'Opening float', createdByUserId: ctx.userId },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'cash_session.opened', entityType: 'CASH_SESSION', entityId: created.id, after: { openingFloat: Number(created.openingFloat) } }, tx);
      return created;
    });
    return this.decorate(this.prisma, session, true);
  }

  async current(ctx: AuthContext, outletId: string) {
    if (!outletId) badRequest('outletId is required', 'OUTLET_REQUIRED');
    this.authz.requireOutlet(ctx, outletId, 'cash:read');
    const session = await this.prisma.cashSession.findFirst({ where: { outletId, openedByUserId: ctx.userId, status: 'OPEN' } });
    if (!session) return null;
    return this.decorate(this.prisma, session, true);
  }

  async list(ctx: AuthContext, query: Record<string, any>) {
    const scope = await this.authz.resolveOutletScope(ctx, 'cash:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = String(query.status);
    const sessions = await this.prisma.cashSession.findMany({ where, orderBy: { openedAt: 'desc' }, take: 100 });
    const decorated = [];
    for (const s of sessions) decorated.push(await this.decorate(this.prisma, s, false));
    const userIds = Array.from(new Set(sessions.flatMap((s) => [s.openedByUserId, s.closedByUserId]).filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } });
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return decorated.map((d) => ({ ...d, openedByName: names.get(d.openedByUserId) ?? null, closedByName: d.closedByUserId ? names.get(d.closedByUserId) ?? null : null }));
  }

  async get(ctx: AuthContext, id: string) {
    const session = await this.prisma.cashSession.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!session) notFound('Cash session not found');
    this.authz.requireOutlet(ctx, session.outletId, 'cash:read');
    return this.decorate(this.prisma, session, true);
  }

  private async loadOwnSession(ctx: AuthContext, id: string) {
    const session = await this.prisma.cashSession.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!session) notFound('Cash session not found');
    this.authz.requirePermission(ctx, 'cash:operate', session.outletId);
    if (session.openedByUserId !== ctx.userId) forbidden('Only the cashier who opened this drawer can operate it', 'NOT_SESSION_OWNER');
    if (session.status !== 'OPEN') conflict('This cash drawer session is already closed', 'CASH_SESSION_CLOSED');
    return session;
  }

  async addMovement(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(cashMovementSchema, body);
    const session = await this.loadOwnSession(ctx, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.cashMovement.create({
        data: { organizationId: ctx.organizationId, outletId: session.outletId, cashSessionId: session.id, type: dto.type, amount: round2(Number(dto.amount)), reason: dto.reason, createdByUserId: ctx.userId },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: session.outletId, userId: ctx.userId, action: 'cash_movement.created', entityType: 'CASH_SESSION', entityId: session.id, after: { type: dto.type, amount: Number(dto.amount), reason: dto.reason } }, tx);
    });
    return this.decorate(this.prisma, session, true);
  }

  async close(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(closeCashSessionSchema, body);
    const session = await this.loadOwnSession(ctx, id);
    await this.prisma.$transaction(async (tx) => {
      const b = await this.breakdown(tx, session.id);
      const counted = round2(Number(dto.countedCash));
      const variance = round2(counted - b.expectedCash);
      const now = new Date();
      await tx.cashMovement.create({
        data: { organizationId: ctx.organizationId, outletId: session.outletId, cashSessionId: session.id, type: 'CLOSING', amount: 0, reason: 'Drawer closed and counted', createdByUserId: ctx.userId },
      });
      await tx.cashSession.update({
        where: { id: session.id },
        data: { status: 'CLOSED', expectedCash: b.expectedCash, countedCash: counted, variance, closedByUserId: ctx.userId, closedAt: now, closingNotes: dto.notes ?? null },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: session.outletId, userId: ctx.userId, action: 'cash_session.closed', entityType: 'CASH_SESSION', entityId: session.id, after: { expectedCash: b.expectedCash, countedCash: counted, variance } }, tx);
    });
    const fresh = await this.prisma.cashSession.findUniqueOrThrow({ where: { id: session.id } });
    return this.decorate(this.prisma, fresh, true);
  }
}
