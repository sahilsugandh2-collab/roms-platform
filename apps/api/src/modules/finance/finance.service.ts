import { Injectable } from '@nestjs/common';
import { expenseCategorySchema, expenseDecisionSchema, expenseSchema } from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService, getPagination, pageMeta } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { NotificationsService } from '../../common/notifications/notifications.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { round2, dateRangeFilter } from '../../common/dates';

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────────── expense categories ─────────────────────────────

  async listCategories(ctx: AuthContext) {
    this.authz.requirePermission(ctx, 'finance:read');
    return this.prisma.expenseCategory.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { name: 'asc' }, include: { _count: { select: { expenses: true } } } });
  }

  async createCategory(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'expenses:approve');
    const dto = parse(expenseCategorySchema, body);
    const dup = await this.prisma.expenseCategory.findFirst({ where: { organizationId: ctx.organizationId, name: dto.name }, select: { id: true } });
    if (dup) conflict(`An expense category named "${dto.name}" already exists`, 'EXPENSE_CATEGORY_EXISTS');
    const cat = await this.prisma.expenseCategory.create({ data: { organizationId: ctx.organizationId, name: dto.name, description: dto.description ?? null, isActive: dto.isActive } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'expense_category.created', entityType: 'EXPENSE_CATEGORY', entityId: cat.id, after: { name: cat.name } });
    return cat;
  }

  // ───────────────────────────── expenses ─────────────────────────────

  private async decorate(rows: any[]) {
    const userIds = Array.from(new Set(rows.flatMap((r) => [r.createdByUserId, r.approvedByUserId]).filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } });
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map((e) => ({
      ...e,
      amount: Number(e.amount),
      createdByName: names.get(e.createdByUserId) ?? null,
      approvedByName: e.approvedByUserId ? names.get(e.approvedByUserId) ?? null : null,
    }));
  }

  async list(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'finance:read', query.outletId || null);
    const { page, pageSize, skip, take } = getPagination(query, 25);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = String(query.status);
    if (query.categoryId) where.categoryId = String(query.categoryId);
    if (query.paymentMethod) where.paymentMethod = String(query.paymentMethod);
    const range = dateRangeFilter(query.from, query.to);
    if (range) where.expenseDate = range;
    const search = String(query.search ?? '').trim();
    if (search) where.OR = [{ description: { contains: search, mode: 'insensitive' } }, { vendorName: { contains: search, mode: 'insensitive' } }];
    const [total, rows] = await Promise.all([
      this.prisma.expense.count({ where }),
      this.prisma.expense.findMany({
        where,
        orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
        skip,
        take,
        include: { category: { select: { id: true, name: true } }, outlet: { select: { id: true, name: true, code: true } } },
      }),
    ]);
    return { data: await this.decorate(rows), meta: pageMeta(total, page, pageSize) };
  }

  private async detail(id: string) {
    const row = await this.prisma.expense.findUniqueOrThrow({ where: { id }, include: { category: { select: { id: true, name: true } }, outlet: { select: { id: true, name: true, code: true } } } });
    return (await this.decorate([row]))[0];
  }

  async create(ctx: AuthContext, body: unknown) {
    const dto = parse(expenseSchema, body);
    this.authz.requirePermission(ctx, 'expenses:create', dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId, 'expenses:create');
    const category = await this.prisma.expenseCategory.findFirst({ where: { id: dto.categoryId, organizationId: ctx.organizationId } });
    if (!category) badRequest('Expense category not found', 'EXPENSE_CATEGORY_NOT_FOUND');
    if (!category.isActive) badRequest('The selected expense category is inactive', 'EXPENSE_CATEGORY_INACTIVE');
    if (dto.receiptUrl && !dto.receiptUrl.startsWith('/uploads/') && !/^https?:\/\//i.test(dto.receiptUrl)) badRequest('receiptUrl must be an uploaded file path or an http(s) URL', 'INVALID_RECEIPT_URL');
    const created = await this.prisma.$transaction(async (tx) => {
      const e = await tx.expense.create({
        data: {
          organizationId: ctx.organizationId,
          outletId: dto.outletId,
          categoryId: dto.categoryId,
          amount: round2(dto.amount),
          expenseDate: new Date(`${dto.expenseDate.slice(0, 10)}T00:00:00.000Z`),
          paymentMethod: dto.paymentMethod,
          vendorName: dto.vendorName ?? null,
          description: dto.description,
          receiptUrl: dto.receiptUrl ?? null,
          status: 'PENDING',
          createdByUserId: ctx.userId,
        },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'expense.created', entityType: 'EXPENSE', entityId: e.id, after: { category: category.name, amount: Number(e.amount), paymentMethod: e.paymentMethod, vendorName: e.vendorName } }, tx);
      return e;
    });
    await this.notifications.notifyByPermission(ctx.organizationId, dto.outletId, 'expenses:approve', {
      type: 'APPROVAL_REQUIRED',
      title: 'Expense needs approval',
      body: `${category.name}: ${round2(dto.amount).toFixed(2)} (${dto.paymentMethod}) — ${dto.description}`,
      link: '/finance?tab=expenses',
      entityType: 'EXPENSE',
      entityId: created.id,
      severity: 'INFO',
    }, { excludeUserIds: [ctx.userId] });
    return this.detail(created.id);
  }

  async decide(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(expenseDecisionSchema, body);
    const existing = await this.prisma.expense.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Expense not found');
    this.authz.requirePermission(ctx, 'expenses:approve', existing.outletId);
    this.authz.assertNotRequester(ctx.userId, existing.createdByUserId, 'approve or reject');
    if (existing.status !== 'PENDING') conflict(`This expense was already ${existing.status.toLowerCase()}`, 'EXPENSE_ALREADY_DECIDED');
    if (dto.decision === 'REJECT') {
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.expense.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'REJECTED', approvedByUserId: ctx.userId, decidedAt: new Date(), decisionNote: dto.note ?? null } });
        if (res.count === 0) conflict('This expense was already decided', 'EXPENSE_ALREADY_DECIDED');
        await this.audit.log({ organizationId: ctx.organizationId, outletId: existing.outletId, userId: ctx.userId, action: 'expense.rejected', entityType: 'EXPENSE', entityId: id, before: { status: 'PENDING' }, after: { status: 'REJECTED' }, reason: dto.note ?? null }, tx);
      });
    } else {
      await this.prisma.$transaction(async (tx) => {
        const fresh = await tx.expense.findUniqueOrThrow({ where: { id } });
        if (fresh.status !== 'PENDING') conflict('This expense was already decided', 'EXPENSE_ALREADY_DECIDED');
        let cashSessionId: string | null = null;
        if (fresh.paymentMethod === 'CASH') {
          const session = await tx.cashSession.findFirst({ where: { outletId: fresh.outletId, openedByUserId: ctx.userId, status: 'OPEN' } });
          if (!session) badRequest('Open your cash drawer session before approving a cash expense. The cash will be recorded as a drawer payout.', 'CASH_SESSION_REQUIRED');
          cashSessionId = session.id;
          await tx.cashMovement.create({
            data: { organizationId: ctx.organizationId, outletId: fresh.outletId, cashSessionId: session.id, type: 'CASH_OUT', amount: Number(fresh.amount), reason: `Expense: ${fresh.vendorName ? fresh.vendorName + ' — ' : ''}${fresh.description}`, referenceType: 'EXPENSE', referenceId: fresh.id, createdByUserId: ctx.userId },
          });
        }
        const res = await tx.expense.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'APPROVED', approvedByUserId: ctx.userId, decidedAt: new Date(), decisionNote: dto.note ?? null, cashSessionId } });
        if (res.count === 0) conflict('This expense was already decided', 'EXPENSE_ALREADY_DECIDED');
        await this.audit.log({ organizationId: ctx.organizationId, outletId: fresh.outletId, userId: ctx.userId, action: 'expense.approved', entityType: 'EXPENSE', entityId: id, before: { status: 'PENDING' }, after: { status: 'APPROVED', amount: Number(fresh.amount), paymentMethod: fresh.paymentMethod, cashSessionId }, reason: dto.note ?? null }, tx);
      });
    }
    const updated = await this.detail(id);
    await this.notifications.notifyUsers([existing.createdByUserId], ctx.organizationId, existing.outletId, {
      type: 'APPROVAL_DECIDED',
      title: `Expense ${updated.status.toLowerCase()}`,
      body: `${updated.category?.name ?? 'Expense'} of ${updated.amount.toFixed(2)} was ${updated.status.toLowerCase()}.${dto.note ? ' Note: ' + dto.note : ''}`,
      link: '/finance?tab=expenses',
      entityType: 'EXPENSE',
      entityId: id,
      severity: updated.status === 'APPROVED' ? 'INFO' : 'WARNING',
    });
    return updated;
  }
}
