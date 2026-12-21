import { Injectable } from '@nestjs/common';
import {
  computeOrderTotals,
  ORDER_TRANSITIONS,
  OrderStatus,
  TaxConfig,
  DiscountInput,
} from '@roms/shared-types';
import {
  applyDiscountSchema,
  cancelItemSchema,
  cancelOrderSchema,
  collectPaymentSchema,
  createOrderSchema,
  orderStatusSchema,
  refundDecisionSchema,
  refundRequestSchema,
} from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService, getPagination, pageMeta } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { NotificationsService } from '../../common/notifications/notifications.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { round2, round4 } from '../../common/dates';
import { docNumber, nextSequence } from '../../common/sequence';
import { OrderWorkflowService, OutletEvent } from './workflow.service';

export interface OrderActor {
  userId: string | null;
  organizationId: string;
  auth?: AuthContext;
}

export interface NormalizedOrderInput {
  outletId: string;
  channel: 'DINE_IN' | 'TAKEAWAY' | 'QR';
  tableId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  guestCount?: number | null;
  waiterId?: string | null;
  orderNote?: string | null;
  items: { menuItemId: string; quantity: number; modifierOptionIds: string[]; instructions?: string | null }[];
  discount?: DiscountInput | null;
  idempotencyKey?: string | null;
  autoConfirm?: boolean;
  /** Internal: QR table token used to place the order (never accepted from POS input). */
  qrTokenId?: string | null;
}

const ORDER_DETAIL_INCLUDE = {
  outlet: { select: { id: true, name: true, code: true, timezone: true, settings: true, taxConfig: true } },
  table: { select: { id: true, name: true, section: true } },
  items: { orderBy: { createdAt: 'asc' as const }, include: { modifiers: true } },
  statusEvents: { orderBy: { createdAt: 'asc' as const } },
  payments: { orderBy: { createdAt: 'asc' as const } },
  refunds: { orderBy: { createdAt: 'desc' as const } },
  kitchenTickets: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      station: { select: { id: true, name: true, code: true } },
      items: { include: { station: { select: { id: true, name: true, code: true } } } },
    },
  },
};

export function paymentStatusFor(grandTotal: number, paidTotal: number, refundTotal: number): 'UNPAID' | 'PARTIAL' | 'PAID' | 'PARTIALLY_REFUNDED' | 'REFUNDED' {
  if (refundTotal > 0.0001) return refundTotal >= paidTotal - 0.0001 ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
  if (paidTotal <= 0.0001) return 'UNPAID';
  if (paidTotal + 0.02 >= grandTotal) return 'PAID';
  return 'PARTIAL';
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly workflow: OrderWorkflowService,
  ) {}

  // ───────────────────────────── queries ─────────────────────────────

  async detail(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: ORDER_DETAIL_INCLUDE });
    if (!order) notFound('Order not found');
    return order;
  }

  private async loadForActor(orderId: string, organizationId: string) {
    const order = await this.prisma.order.findFirst({ where: { id: orderId, organizationId } });
    if (!order) notFound('Order not found');
    return order;
  }

  async get(ctx: AuthContext, orderId: string) {
    const order = await this.loadForActor(orderId, ctx.organizationId);
    this.authz.requirePermission(ctx, 'orders:read', order.outletId);
    return this.detail(order.id);
  }

  async list(ctx: AuthContext, query: Record<string, any>) {
    const scope = await this.authz.resolveOutletScope(ctx, 'orders:read', query.outletId || null);
    const { page, pageSize, skip, take } = getPagination(query);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = { in: String(query.status).split(',').map((s) => s.trim()).filter(Boolean) };
    if (query.paymentStatus) where.paymentStatus = String(query.paymentStatus);
    if (query.channel) where.channel = String(query.channel);
    if (query.tableId) where.tableId = String(query.tableId);
    if (query.active === 'true') where.status = { in: ['NEW', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED'] };
    if (query.from || query.to) {
      where.createdAt = {};
      if (query.from && !Number.isNaN(Date.parse(String(query.from)))) where.createdAt.gte = new Date(String(query.from));
      if (query.to && !Number.isNaN(Date.parse(String(query.to)))) where.createdAt.lte = new Date(String(query.to));
    }
    const search = String(query.search ?? '').trim();
    if (search) {
      where.OR = [
        { orderNumber: { contains: search, mode: 'insensitive' } },
        { customerName: { contains: search, mode: 'insensitive' } },
        { customerPhone: { contains: search, mode: 'insensitive' } },
        { tableName: { contains: search, mode: 'insensitive' } },
      ];
    }
    const [total, rows] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          outlet: { select: { id: true, name: true, code: true } },
          table: { select: { id: true, name: true } },
          items: { select: { id: true, itemName: true, quantity: true, status: true } },
          _count: { select: { items: true } },
        },
      }),
    ]);
    return { data: rows, meta: pageMeta(total, page, pageSize) };
  }

  // ───────────────────────────── creation ─────────────────────────────

  /** Authenticated POS / counter order. */
  async createFromPos(ctx: AuthContext, body: unknown) {
    const dto = parse(createOrderSchema, body);
    if (dto.channel === 'QR') badRequest('QR orders are placed by guests from the table QR page', 'INVALID_CHANNEL');
    this.authz.requirePermission(ctx, 'pos:operate', dto.outletId);
    if (dto.discount) await this.assertDiscountAllowed(ctx, dto.outletId, dto.discount, undefined);
    const input: NormalizedOrderInput = { ...dto, outletId: dto.outletId };
    const order = await this.createOrder({ userId: ctx.userId, organizationId: ctx.organizationId, auth: ctx }, input);
    return order;
  }

  /** Shared creation path (POS, QR). Performs catalogue validation, pricing, snapshotting. */
  async createOrder(actor: OrderActor, input: NormalizedOrderInput) {
    if (!input.items?.length) badRequest('Add at least one item', 'EMPTY_ORDER');
    if (input.discount && !actor.auth) forbidden('Discounts are not available on self-service QR orders', 'FORBIDDEN');

    const events: OutletEvent[] = [];
    const { orderId, replay } = await this.prisma.$transaction(async (tx) => {
      const outlet = await tx.outlet.findFirst({ where: { id: input.outletId, organizationId: actor.organizationId } });
      if (!outlet) badRequest('Outlet not found', 'OUTLET_NOT_FOUND');
      const settings = (outlet.settings ?? {}) as Record<string, any>;
      const taxConfig = (outlet.taxConfig ?? {}) as TaxConfig;

      // Idempotency: return existing order when the same key is replayed.
      if (input.idempotencyKey) {
        const key = input.channel === 'QR' && input.tableId ? input.idempotencyKey : input.idempotencyKey;
        const existing = await tx.order.findFirst({ where: { organizationId: actor.organizationId, idempotencyKey: key }, select: { id: true, status: true } });
        if (existing) return { orderId: existing.id, replay: true };
      }

      if (input.channel === 'QR' && settings.enableQrOrdering === false) {
        forbidden('QR ordering is currently disabled for this outlet', 'QR_ORDERING_DISABLED');
      }

      let tableName: string | null = null;
      if (input.tableId) {
        const table = await tx.restaurantTable.findFirst({ where: { id: input.tableId, outletId: outlet.id, organizationId: actor.organizationId } });
        if (!table) badRequest('Table not found at this outlet', 'TABLE_NOT_FOUND');
        if (table.status === 'INACTIVE') badRequest('This table is not active', 'TABLE_INACTIVE');
        tableName = table.name;
      }
      if (input.waiterId) {
        const waiter = await tx.employee.findFirst({ where: { id: input.waiterId, organizationId: actor.organizationId } });
        if (!waiter) badRequest('Waiter / service staff not found', 'WAITER_NOT_FOUND');
      }

      const menuItemIds = Array.from(new Set(input.items.map((i) => i.menuItemId)));
      const menuItems = await tx.menuItem.findMany({
        where: { id: { in: menuItemIds }, organizationId: actor.organizationId },
        include: {
          category: { select: { id: true, name: true, isActive: true } },
          outletSettings: { where: { outletId: outlet.id } },
          modifierGroups: { include: { modifierGroup: { include: { options: true } } } },
          recipe: { select: { id: true, isActive: true, currentVersionId: true, currentVersion: { select: { id: true, version: true, costPerServing: true } } } },
        },
      });
      const menuMap = new Map<string, any>(menuItems.map((m: any) => [m.id, m]));

      const lines: { unitPrice: number; quantity: number; modifiersTotal: number; taxRate: number }[] = [];
      const prepared: any[] = [];
      for (const line of input.items) {
        const item = menuMap.get(line.menuItemId);
        if (!item) badRequest('One of the selected menu items no longer exists', 'MENU_ITEM_NOT_FOUND');
        if (!item.isActive) badRequest(`${item.name} is not available right now`, 'ITEM_UNAVAILABLE');
        if (!item.category?.isActive) badRequest(`${item.name} belongs to an inactive category`, 'ITEM_UNAVAILABLE');
        const outletSetting = item.outletSettings?.[0];
        if (outletSetting && outletSetting.isAvailable === false) badRequest(`${item.name} is not available at this outlet`, 'ITEM_UNAVAILABLE');
        if (input.channel === 'QR' && outletSetting && outletSetting.isQrEnabled === false) badRequest(`${item.name} cannot be ordered via QR`, 'ITEM_UNAVAILABLE');

        // Modifier validation against groups linked to the item.
        const groups: any[] = item.modifierGroups.map((g: any) => g.modifierGroup);
        const selectedIds = Array.from(new Set(line.modifierOptionIds ?? []));
        const chosenByGroup = new Map<string, { group: any; option: any }[]>();
        for (const optId of selectedIds) {
          let found: { group: any; option: any } | null = null;
          for (const g of groups) {
            const opt = (g.options as any[]).find((o) => o.id === optId);
            if (opt) {
              found = { group: g, option: opt };
              break;
            }
          }
          if (!found) badRequest(`A selected modifier is not available for ${item.name}`, 'MODIFIER_NOT_FOUND');
          if (!found.option.isActive) badRequest(`Modifier "${found.option.name}" is not available`, 'MODIFIER_UNAVAILABLE');
          const arr = chosenByGroup.get(found.group.id) ?? [];
          arr.push(found);
          chosenByGroup.set(found.group.id, arr);
        }
        for (const g of groups) {
          const chosen = chosenByGroup.get(g.id) ?? [];
          const min = g.isRequired ? Math.max(1, g.minSelect) : g.minSelect;
          if (chosen.length < min) badRequest(`${item.name}: choose at least ${min} option(s) from "${g.name}"`, 'MODIFIER_REQUIRED');
          if (chosen.length > g.maxSelect) badRequest(`${item.name}: choose at most ${g.maxSelect} option(s) from "${g.name}"`, 'MODIFIER_LIMIT');
        }
        const modifierRows: any[] = [];
        let modifiersTotalPaise = 0;
        for (const g of groups) {
          for (const choice of chosenByGroup.get(g.id) ?? []) {
            modifierRows.push({ modifierOptionId: choice.option.id, groupName: g.name, optionName: choice.option.name, priceDelta: Number(choice.option.priceDelta) });
            modifiersTotalPaise += Math.round(Number(choice.option.priceDelta) * 100);
          }
        }
        const unitPrice = outletSetting?.price !== null && outletSetting?.price !== undefined ? Number(outletSetting.price) : Number(item.basePrice);
        const taxRate = outletSetting?.taxRate !== null && outletSetting?.taxRate !== undefined ? Number(outletSetting.taxRate) : Number(item.taxRate);
        const modifiersTotal = modifiersTotalPaise / 100;
        lines.push({ unitPrice, quantity: line.quantity, modifiersTotal, taxRate });
        prepared.push({
          menuItemId: item.id,
          itemName: item.name,
          itemSku: item.sku ?? null,
          isVeg: item.isVeg,
          unitPrice,
          quantity: line.quantity,
          modifiersTotal,
          taxRate,
          instructions: line.instructions?.trim() || null,
          modifierRows,
          recipeVersionId: item.recipe?.isActive && item.recipe.currentVersionId ? (item.recipe.currentVersionId as string) : null,
          estimatedCost: round2(Number(item.recipe?.currentVersion?.costPerServing ?? 0) * line.quantity),
        });
      }

      const totals = computeOrderTotals(lines, input.discount ?? null, {
        pricesIncludeTax: taxConfig.pricesIncludeTax === true,
        roundOff: taxConfig.roundOff === true,
        defaultTaxRate: taxConfig.defaultTaxRate,
      });

      const seq = await nextSequence(tx, actor.organizationId, outlet.id, 'ORDER');
      const orderNumber = docNumber('ORD', seq, 4);

      const order = await tx.order.create({
        data: {
          organizationId: actor.organizationId,
          outletId: outlet.id,
          orderNumber,
          channel: input.channel,
          status: 'NEW',
          tableId: input.tableId ?? null,
          tableName,
          customerName: input.customerName?.trim() || null,
          customerPhone: input.customerPhone?.trim() || null,
          guestCount: input.guestCount ?? null,
          waiterId: input.waiterId ?? null,
          createdByUserId: actor.userId,
          cashierId: input.channel !== 'QR' ? actor.userId : null,
          qrTokenId: input.qrTokenId ?? null,
          orderNote: input.orderNote?.trim() || null,
          subtotal: totals.subtotal,
          discountTotal: totals.discountTotal,
          discountType: input.discount ? input.discount.type : null,
          discountValue: input.discount ? input.discount.value : null,
          discountReason: input.discount?.reason ?? null,
          discountByUserId: input.discount ? actor.userId : null,
          taxTotal: totals.taxTotal,
          roundOff: totals.roundOff,
          grandTotal: totals.grandTotal,
          paidTotal: 0,
          refundTotal: 0,
          estimatedCost: round2(prepared.reduce((a, p) => a + p.estimatedCost, 0)),
          idempotencyKey: input.idempotencyKey ?? null,
          items: {
            create: prepared.map((p, idx) => ({
              organizationId: actor.organizationId,
              outletId: outlet.id,
              menuItemId: p.menuItemId,
              itemName: p.itemName,
              itemSku: p.itemSku,
              isVeg: p.isVeg,
              unitPrice: p.unitPrice,
              quantity: p.quantity,
              modifiersAmount: round2(p.modifiersTotal * p.quantity),
              grossAmount: totals.lines[idx].gross,
              discountAmount: totals.lines[idx].discount,
              netAmount: totals.lines[idx].net,
              taxRate: p.taxRate,
              taxAmount: totals.lines[idx].tax,
              lineTotal: totals.lines[idx].total,
              instructions: p.instructions,
              status: 'PENDING',
              inventoryState: 'NOT_TRACKED',
              recipeVersionId: p.recipeVersionId,
              estimatedCost: p.estimatedCost,
              modifiers: { create: p.modifierRows },
            })),
          },
        },
        include: { items: true },
      });

      await tx.orderStatusEvent.create({
        data: { organizationId: actor.organizationId, outletId: outlet.id, orderId: order.id, toStatus: 'NEW', changedByUserId: actor.userId, reason: 'Order placed' },
      });

      if (input.autoConfirm) {
        await this.workflow.confirmOrder(tx, actor.userId, order.id, events);
      }
      await this.audit.log(
        {
          organizationId: actor.organizationId,
          outletId: outlet.id,
          userId: actor.userId,
          action: 'order.created',
          entityType: 'ORDER',
          entityId: order.id,
          after: { orderNumber, channel: input.channel, grandTotal: totals.grandTotal, status: input.autoConfirm ? 'CONFIRMED' : 'NEW' },
        },
        tx,
      );
      return { orderId: order.id, replay: false };
    });
    this.workflow.flush(events);

    if (!replay) {
      const created = await this.prisma.order.findUnique({ where: { id: orderId }, select: { orderNumber: true, outletId: true, grandTotal: true, channel: true } });
      // Notifications are outside the transaction so a notification failure never blocks an order.
      if (created?.channel === 'QR') {
        await this.notifications.notifyByPermission(actor.organizationId, created.outletId, 'orders:manage', {
          type: 'QR_ORDER_RECEIVED',
          title: `New QR order ${created.orderNumber}`,
          body: `A guest placed QR order ${created.orderNumber} for ${Number(created.grandTotal).toFixed(2)}. Review and confirm it.`,
          link: `/orders/${orderId}`,
          entityType: 'ORDER',
          entityId: orderId,
          severity: 'INFO',
        });
      }
    }
    return this.detail(orderId);
  }

  // ───────────────────────────── discounts ─────────────────────────────

  private async assertDiscountAllowed(ctx: AuthContext, outletId: string, discount: DiscountInput, grossTotal: number | undefined) {
    this.authz.requirePermission(ctx, 'orders:discount', outletId);
    if (discount.type === 'PERCENT' && discount.value > 100) badRequest('Discount percent cannot exceed 100%', 'DISCOUNT_INVALID');
    const outlet = await this.prisma.outlet.findFirst({ where: { id: outletId, organizationId: ctx.organizationId }, select: { settings: true } });
    const settings = (outlet?.settings ?? {}) as Record<string, any>;
    const limit = settings.discountLimitPercent !== undefined ? Number(settings.discountLimitPercent) : 25;
    let effectivePercent: number;
    if (discount.type === 'PERCENT') effectivePercent = discount.value;
    else effectivePercent = grossTotal && grossTotal > 0 ? (discount.value / grossTotal) * 100 : 100;
    if (effectivePercent > limit + 0.0001 && !this.authz.hasPermission(ctx, 'settings:manage', outletId)) {
      forbidden(
        `This discount (${effectivePercent.toFixed(1)}%) exceeds the outlet limit of ${limit}%. Ask a manager with settings permission to apply it.`,
        'DISCOUNT_LIMIT_EXCEEDED',
        { limit, requested: effectivePercent },
      );
    }
  }

  async applyDiscount(ctx: AuthContext, orderId: string, body: unknown) {
    const dto = parse(applyDiscountSchema, body);
    const order = await this.loadForActor(orderId, ctx.organizationId);
    if (order.status === 'CANCELLED' || order.status === 'COMPLETED') conflict(`Discounts cannot be changed on a ${order.status} order`, 'ORDER_LOCKED');
    if (Number(order.paidTotal) > 0) conflict('Discounts cannot be changed after payment has been collected', 'PAYMENT_EXISTS');
    const items = await this.prisma.orderItem.findMany({ where: { orderId: order.id, status: { not: 'CANCELLED' } } });
    if (items.length === 0) conflict('Order has no active items', 'EMPTY_ORDER');
    const gross = round2(items.reduce((a, i) => a + Number(i.grossAmount), 0));
    await this.assertDiscountAllowed(ctx, order.outletId, dto, gross);
    await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { outlet: { select: { taxConfig: true } }, items: { where: { status: { not: 'CANCELLED' } } } } });
      await this.recalculateTotals(tx, fresh, dto, ctx.userId);
      await this.audit.log(
        { organizationId: ctx.organizationId, outletId: order.outletId, userId: ctx.userId, action: 'order.discount_applied', entityType: 'ORDER', entityId: order.id, before: { discountTotal: Number(order.discountTotal), grandTotal: Number(order.grandTotal) }, after: { discount: dto }, reason: dto.reason },
        tx,
      );
    });
    return this.detail(order.id);
  }

  /** Recompute discounts/taxes/totals from the surviving items (used after discount or item cancellation). */
  private async recalculateTotals(tx: any, order: any, discount: DiscountInput | null, actorUserId: string | null) {
    const items = (order.items ?? (await tx.orderItem.findMany({ where: { orderId: order.id, status: { not: 'CANCELLED' } } }))).filter((i: any) => i.status !== 'CANCELLED');
    const taxConfig = ((order.outlet?.taxConfig as unknown as TaxConfig) ?? {}) as TaxConfig;
    const lines = items.map((i: any) => ({
      unitPrice: Number(i.unitPrice),
      quantity: i.quantity,
      modifiersTotal: i.quantity > 0 ? Number(i.modifiersAmount) / i.quantity : 0,
      taxRate: Number(i.taxRate),
    }));
    const totals = computeOrderTotals(lines, discount, { pricesIncludeTax: taxConfig.pricesIncludeTax === true, roundOff: taxConfig.roundOff === true, defaultTaxRate: taxConfig.defaultTaxRate });
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      const c = totals.lines[idx];
      await tx.orderItem.update({ where: { id: it.id }, data: { grossAmount: c.gross, discountAmount: c.discount, netAmount: c.net, taxAmount: c.tax, lineTotal: c.total } });
    }
    await tx.order.update({
      where: { id: order.id },
      data: {
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        taxTotal: totals.taxTotal,
        roundOff: totals.roundOff,
        grandTotal: totals.grandTotal,
        discountType: discount ? discount.type : null,
        discountValue: discount ? discount.value : null,
        discountReason: discount?.reason ?? null,
        discountByUserId: discount ? actorUserId : null,
        paymentStatus: paymentStatusFor(totals.grandTotal, Number(order.paidTotal), Number(order.refundTotal)),
      },
    });
  }

  // ───────────────────────────── status transitions ─────────────────────────────

  async confirm(ctx: AuthContext, orderId: string) {
    const order = await this.loadForActor(orderId, ctx.organizationId);
    this.authz.requirePermission(ctx, 'orders:manage', order.outletId);
    const events: OutletEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      await this.workflow.confirmOrder(tx, ctx.userId, order.id, events);
      await this.audit.log({ organizationId: ctx.organizationId, outletId: order.outletId, userId: ctx.userId, action: 'order.confirmed', entityType: 'ORDER', entityId: order.id, before: { status: order.status }, after: { status: 'CONFIRMED' } }, tx);
    });
    this.workflow.flush(events);
    return this.detail(order.id);
  }

  async updateStatus(ctx: AuthContext, orderId: string, body: unknown) {
    const dto = parse(orderStatusSchema, body);
    const order = await this.loadForActor(orderId, ctx.organizationId);
    this.authz.requirePermission(ctx, 'orders:manage', order.outletId);
    if (dto.status === 'CANCELLED') this.authz.requirePermission(ctx, 'orders:cancel', order.outletId);
    const target = dto.status as OrderStatus;
    const allowed = ORDER_TRANSITIONS[order.status as OrderStatus] ?? [];
    if (!allowed.includes(target)) conflict(`Cannot move order from ${order.status} to ${target}`, 'INVALID_ORDER_TRANSITION');

    if (target === 'CONFIRMED') {
      return this.confirm(ctx, orderId);
    }
    if (target === 'CANCELLED') {
      return this.cancelOrder(ctx, orderId, dto.note ?? 'Cancelled by staff');
    }

    const events: OutletEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } });
      const now = new Date();
      if (target === 'IN_PROGRESS') {
        await tx.order.update({ where: { id: order.id }, data: { status: 'IN_PROGRESS' } });
        await tx.orderStatusEvent.create({ data: { organizationId: order.organizationId, outletId: order.outletId, orderId: order.id, fromStatus: current.status, toStatus: 'IN_PROGRESS', changedByUserId: ctx.userId, reason: dto.note } });
      } else if (target === 'READY') {
        const active = current.items.filter((i: any) => i.status !== 'CANCELLED');
        if (active.length === 0 || active.some((i: any) => i.status !== 'READY' && i.status !== 'SERVED')) {
          conflict('All active items must be ready before the order can be marked ready', 'ITEMS_NOT_READY');
        }
        await tx.order.update({ where: { id: order.id }, data: { status: 'READY', readyAt: now } });
        await tx.orderStatusEvent.create({ data: { organizationId: order.organizationId, outletId: order.outletId, orderId: order.id, fromStatus: current.status, toStatus: 'READY', changedByUserId: ctx.userId, reason: dto.note } });
      } else if (target === 'SERVED' || target === 'COMPLETED') {
        if (target === 'COMPLETED') {
          if (Number(current.paidTotal) + 0.02 < Number(current.grandTotal)) {
            conflict('Collect the full payment before completing the order', 'PAYMENT_DUE', { grandTotal: Number(current.grandTotal), paidTotal: Number(current.paidTotal) });
          }
        }
        const ready = current.items.filter((i: any) => i.status === 'READY');
        for (const it of ready) {
          await this.workflow.setItemStatus(tx, ctx.userId, it.id, 'SERVED', { events });
        }
        await this.workflow.recomputeOrder(tx, order.id, ctx.userId, events);
        if (target === 'SERVED') {
          const fresh = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: { select: { status: true } } } });
          const active = fresh.items.filter((i: any) => i.status !== 'CANCELLED');
          if (active.length === 0 || active.some((i: any) => i.status !== 'SERVED')) conflict('All active items must be served before the order can be marked served', 'ITEMS_NOT_SERVED');
          if (fresh.status !== 'SERVED') {
            await tx.order.update({ where: { id: order.id }, data: { status: 'SERVED', servedAt: now } });
            await tx.orderStatusEvent.create({ data: { organizationId: order.organizationId, outletId: order.outletId, orderId: order.id, fromStatus: fresh.status, toStatus: 'SERVED', changedByUserId: ctx.userId, reason: dto.note } });
          }
        } else {
          const fresh = await tx.order.findUniqueOrThrow({ where: { id: order.id } });
          if (fresh.status === 'COMPLETED') { /* fall through: already completed is impossible from allowed transitions */ }
          await tx.order.update({ where: { id: order.id }, data: { status: 'COMPLETED', completedAt: now, servedAt: fresh.servedAt ?? now } });
          await tx.orderStatusEvent.create({ data: { organizationId: order.organizationId, outletId: order.outletId, orderId: order.id, fromStatus: fresh.status, toStatus: 'COMPLETED', changedByUserId: ctx.userId, reason: dto.note } });
          events.push({ outletId: order.outletId, event: 'order.updated', payload: { orderId: order.id, orderNumber: order.orderNumber, status: 'COMPLETED', outletId: order.outletId } });
        }
      }
      await this.audit.log({ organizationId: ctx.organizationId, outletId: order.outletId, userId: ctx.userId, action: `order.status_${target.toLowerCase()}`, entityType: 'ORDER', entityId: order.id, before: { status: order.status }, after: { status: target }, reason: dto.note ?? null }, tx);
    });
    this.workflow.flush(events);
    return this.detail(order.id);
  }

  async cancelOrder(ctx: AuthContext, orderId: string, reason: string) {
    const stub = await this.loadForActor(orderId, ctx.organizationId);
    this.authz.requirePermission(ctx, 'orders:cancel', stub.outletId);
    const events: OutletEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
      const allowed = ORDER_TRANSITIONS[order.status as OrderStatus] ?? [];
      if (!allowed.includes('CANCELLED')) conflict(`An order that is ${order.status} cannot be cancelled`, 'INVALID_ORDER_TRANSITION');
      const now = new Date();
      const cancelledItemIds: string[] = [];
      for (const item of order.items as any[]) {
        if (item.status === 'CANCELLED') continue;
        if (item.inventoryState === 'RESERVED') await this.workflow.releaseReservation(tx, ctx.userId, item, order.orderNumber);
        await tx.orderItem.update({ where: { id: item.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason } });
        cancelledItemIds.push(item.id);
      }
      if (cancelledItemIds.length > 0) {
        const ticketItems = await tx.kitchenTicketItem.findMany({ where: { orderItemId: { in: cancelledItemIds } }, select: { id: true, ticketId: true } });
        const ticketIds = Array.from(new Set(ticketItems.map((t: any) => t.ticketId as string)));
        if (ticketItems.length > 0) {
          await tx.kitchenTicketItem.updateMany({ where: { orderItemId: { in: cancelledItemIds }, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED' } });
          await tx.kitchenStatusEvent.createMany({ data: ticketItems.map((t: any) => ({ organizationId: order.organizationId, outletId: order.outletId, ticketId: t.ticketId, toStatus: 'CANCELLED', changedByUserId: ctx.userId, note: reason })) });
          for (const tid of ticketIds) await this.workflow.refreshTicket(tx, tid);
        }
      }
      await tx.kitchenTicket.updateMany({ where: { orderId: order.id, status: { notIn: ['READY', 'CANCELLED'] } }, data: { status: 'CANCELLED' } });
      await tx.order.update({ where: { id: order.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason } });
      await tx.orderStatusEvent.create({ data: { organizationId: order.organizationId, outletId: order.outletId, orderId: order.id, fromStatus: order.status, toStatus: 'CANCELLED', changedByUserId: ctx.userId, reason } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: order.outletId, userId: ctx.userId, action: 'order.cancelled', entityType: 'ORDER', entityId: order.id, before: { status: order.status }, after: { status: 'CANCELLED' }, reason }, tx);
      events.push({ outletId: order.outletId, event: 'order.updated', payload: { orderId: order.id, orderNumber: order.orderNumber, status: 'CANCELLED', outletId: order.outletId } });
      events.push({ outletId: order.outletId, event: 'kitchen.ticket.updated', payload: { orderId: order.id } });
    });
    this.workflow.flush(events);
    return this.detail(orderId);
  }

  async cancelItem(ctx: AuthContext, orderId: string, itemId: string, body: unknown) {
    const dto = parse(cancelItemSchema, body);
    const order = await this.loadForActor(orderId, ctx.organizationId);
    this.authz.requirePermission(ctx, 'orders:cancel', order.outletId);
    const events: OutletEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true, outlet: { select: { taxConfig: true } } } });
      if (current.status === 'CANCELLED' || current.status === 'COMPLETED') conflict(`Order is ${current.status} and cannot be modified`, 'ORDER_LOCKED');
      if (Number(current.paidTotal) > 0) conflict('Items cannot be cancelled after payment has been collected; issue a refund instead', 'PAYMENT_EXISTS');
      const item = current.items.find((i: any) => i.id === itemId);
      if (!item) notFound('Order item not found');
      if (item.status === 'CANCELLED') conflict('Item is already cancelled', 'ITEM_ALREADY_CANCELLED');
      if (item.status === 'READY' || item.status === 'SERVED') conflict(`Item is already ${item.status} and cannot be cancelled`, 'INVALID_ITEM_TRANSITION');
      await this.workflow.setItemStatus(tx, ctx.userId, item.id, 'CANCELLED', { reason: dto.reason, events });
      const remaining = await tx.orderItem.count({ where: { orderId: order.id, status: { not: 'CANCELLED' } } });
      if (remaining === 0) {
        const now = new Date();
        await tx.kitchenTicket.updateMany({ where: { orderId: order.id, status: { notIn: ['READY', 'CANCELLED'] } }, data: { status: 'CANCELLED' } });
        await tx.order.update({ where: { id: order.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: 'All items were cancelled' } });
        await tx.orderStatusEvent.create({ data: { organizationId: order.organizationId, outletId: order.outletId, orderId: order.id, fromStatus: current.status, toStatus: 'CANCELLED', changedByUserId: ctx.userId, reason: 'All items were cancelled' } });
      } else {
        const discount: DiscountInput | null = current.discountType ? { type: current.discountType as 'PERCENT' | 'AMOUNT', value: Number(current.discountValue ?? 0), reason: current.discountReason ?? undefined } : null;
        const refreshed = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: { where: { status: { not: 'CANCELLED' } } }, outlet: { select: { taxConfig: true } } } });
        await this.recalculateTotals(tx, refreshed, discount, current.discountByUserId);
        await this.workflow.recomputeOrder(tx, order.id, ctx.userId, events);
        events.push({ outletId: order.outletId, event: 'order.updated', payload: { orderId: order.id, orderNumber: order.orderNumber, outletId: order.outletId } });
      }
      await this.audit.log({ organizationId: ctx.organizationId, outletId: order.outletId, userId: ctx.userId, action: 'order.item_cancelled', entityType: 'ORDER_ITEM', entityId: item.id, before: { status: item.status }, after: { status: 'CANCELLED', inventoryState: item.inventoryState }, reason: dto.reason }, tx);
    });
    this.workflow.flush(events);
    return this.detail(orderId);
  }

  // ───────────────────────────── payments ─────────────────────────────

  async collectPayments(ctx: AuthContext, orderId: string, body: unknown) {
    const dto = parse(collectPaymentSchema, body);
    const order = await this.loadForActor(orderId, ctx.organizationId);
    this.authz.requirePermission(ctx, 'payments:create', order.outletId);
    const events: OutletEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      if (dto.idempotencyKey) {
        const dup = await tx.payment.findFirst({ where: { organizationId: ctx.organizationId, idempotencyKey: dto.idempotencyKey }, select: { id: true } });
        if (dup) return;
      }
      const current = await tx.order.findUniqueOrThrow({ where: { id: order.id } });
      if (current.status === 'CANCELLED') conflict('Payments cannot be collected on a cancelled order', 'ORDER_CANCELLED');
      if (current.status === 'COMPLETED') conflict('This order is already completed', 'ORDER_COMPLETED');
      const balance = round2(Number(current.grandTotal) - Number(current.paidTotal));
      if (balance <= 0.004) conflict('This order is already fully paid', 'ALREADY_PAID');
      const total = round2(dto.payments.reduce((a, p) => a + Number(p.amount), 0));
      if (total > balance + 0.005) badRequest(`Payment total ${total.toFixed(2)} exceeds the balance due ${balance.toFixed(2)}`, 'PAYMENT_EXCEEDS_BALANCE', { balance, total });

      let cashSessionId: string | null = null;
      if (dto.payments.some((p) => p.method === 'CASH')) {
        const session = await tx.cashSession.findFirst({ where: { outletId: order.outletId, openedByUserId: ctx.userId, status: 'OPEN' } });
        if (!session) badRequest('Open a cash drawer session before accepting cash payments', 'CASH_SESSION_REQUIRED');
        cashSessionId = session.id;
      }
      for (const p of dto.payments) {
        const payment = await tx.payment.create({
          data: {
            organizationId: ctx.organizationId,
            outletId: order.outletId,
            orderId: order.id,
            amount: round2(Number(p.amount)),
            method: p.method,
            status: 'SUCCESS',
            referenceNo: p.referenceNo?.trim() || null,
            notes: p.notes?.trim() || null,
            cashSessionId: p.method === 'CASH' ? cashSessionId : null,
            receivedByUserId: ctx.userId,
            idempotencyKey: dto.idempotencyKey ? (dto.payments.length > 1 ? `${dto.idempotencyKey}:${p.method}:${p.amount}` : dto.idempotencyKey) : null,
          },
        });
        if (p.method === 'CASH' && cashSessionId) {
          await tx.cashMovement.create({
            data: { organizationId: ctx.organizationId, outletId: order.outletId, cashSessionId, type: 'CASH_SALE', amount: round2(Number(p.amount)), reason: `Payment for ${current.orderNumber}`, referenceType: 'PAYMENT', referenceId: payment.id, createdByUserId: ctx.userId },
          });
        }
      }
      const paidTotal = round2(Number(current.paidTotal) + total);
      await tx.order.update({ where: { id: order.id }, data: { paidTotal, paymentStatus: paymentStatusFor(Number(current.grandTotal), paidTotal, Number(current.refundTotal)) } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: order.outletId, userId: ctx.userId, action: 'payment.collected', entityType: 'ORDER', entityId: order.id, after: { amount: total, methods: dto.payments.map((p) => p.method), paidTotal, balance: round2(Number(current.grandTotal) - paidTotal) } }, tx);
      events.push({ outletId: order.outletId, event: 'order.updated', payload: { orderId: order.id, orderNumber: order.orderNumber, outletId: order.outletId, paidTotal } });
    });
    this.workflow.flush(events);
    return this.detail(order.id);
  }

  // ───────────────────────────── refunds ─────────────────────────────

  async requestRefund(ctx: AuthContext, body: unknown) {
    const dto = parse(refundRequestSchema, body);
    const order = await this.loadForActor(dto.orderId, ctx.organizationId);
    this.authz.requirePermission(ctx, 'payments:refund_request', order.outletId);
    if (order.status === 'CANCELLED') conflict('Refunds cannot be requested on a cancelled order', 'ORDER_CANCELLED');
    if (Number(order.paidTotal) <= 0) badRequest('This order has no collected payment to refund', 'NOTHING_TO_REFUND');

    const refund = await this.prisma.$transaction(async (tx) => {
      const current = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { payments: true, refunds: { where: { status: 'PENDING' } } } });
      const pendingTotal = current.refunds.reduce((a: number, r: any) => a + Number(r.amount), 0);
      const refundable = round4(Number(current.paidTotal) - Number(current.refundTotal) - pendingTotal);
      if (dto.amount > refundable + 0.005) badRequest(`Refund amount ${Number(dto.amount).toFixed(2)} exceeds the refundable balance ${refundable.toFixed(2)}`, 'REFUND_EXCEEDS_PAID', { refundable });
      let payment: any = null;
      if (dto.paymentId) {
        payment = current.payments.find((p: any) => p.id === dto.paymentId);
        if (!payment) badRequest('Payment does not belong to this order', 'PAYMENT_NOT_FOUND');
        const pendingForPayment = current.refunds.filter((r: any) => r.paymentId === payment.id).reduce((a: number, r: any) => a + Number(r.amount), 0);
        const paymentRefundable = round4(Number(payment.amount) - Number(payment.refundedAmount) - pendingForPayment);
        if (dto.amount > paymentRefundable + 0.005) badRequest(`Refund amount exceeds what is refundable on this payment (${paymentRefundable.toFixed(2)})`, 'REFUND_EXCEEDS_PAYMENT', { paymentRefundable });
      }
      const method = dto.method ?? payment?.method ?? 'CASH';
      const seq = await nextSequence(tx, ctx.organizationId, order.outletId, 'REFUND');
      const refundNumber = docNumber('REF', seq, 4);
      const created = await tx.refund.create({
        data: { organizationId: ctx.organizationId, outletId: order.outletId, refundNumber, orderId: order.id, paymentId: dto.paymentId ?? null, amount: round2(Number(dto.amount)), reason: dto.reason, method, status: 'PENDING', requestedByUserId: ctx.userId },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: order.outletId, userId: ctx.userId, action: 'refund.requested', entityType: 'REFUND', entityId: created.id, after: { orderId: order.id, amount: Number(created.amount), method, reason: dto.reason } }, tx);
      return created;
    });

    await this.notifications.notifyByPermission(
      ctx.organizationId,
      order.outletId,
      'payments:refund_approve',
      {
        type: 'REFUND_APPROVAL_REQUIRED',
        title: `Refund approval required: ${refund.refundNumber}`,
        body: `A refund of ${Number(refund.amount).toFixed(2)} was requested for order ${order.orderNumber}. Review it.`,
        link: `/orders/${order.id}?refund=${refund.id}`,
        entityType: 'REFUND',
        entityId: refund.id,
        severity: 'WARNING',
      },
      { excludeUserIds: [ctx.userId] },
    );
    return { ...refund, orderNumber: order.orderNumber, requiresApproval: true };
  }

  async listRefunds(ctx: AuthContext, query: Record<string, any>) {
    const scope = await this.authz.resolveOutletScope(ctx, 'orders:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = String(query.status);
    if (query.orderId) where.orderId = String(query.orderId);
    const refunds = await this.prisma.refund.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { order: { select: { id: true, orderNumber: true, grandTotal: true, outletId: true } } },
    });
    const userIds = Array.from(new Set(refunds.flatMap((r) => [r.requestedByUserId, r.approvedByUserId]).filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } });
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return refunds.map((r) => ({ ...r, requestedByName: r.requestedByUserId ? names.get(r.requestedByUserId) ?? null : null, approvedByName: r.approvedByUserId ? names.get(r.approvedByUserId) ?? null : null }));
  }

  async decideRefund(ctx: AuthContext, refundId: string, body: unknown) {
    const dto = parse(refundDecisionSchema, body);
    const existing = await this.prisma.refund.findFirst({ where: { id: refundId, organizationId: ctx.organizationId } });
    if (!existing) notFound('Refund not found');
    this.authz.requirePermission(ctx, 'payments:refund_approve', existing.outletId);
    this.authz.assertNotRequester(ctx.userId, existing.requestedByUserId, 'approve or reject');

    const events: OutletEvent[] = [];
    const updated = await this.prisma.$transaction(async (tx) => {
      const refund = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
      if (refund.status !== 'PENDING') conflict(`This refund has already been ${refund.status.toLowerCase()}`, 'REFUND_ALREADY_DECIDED');
      const now = new Date();
      if (dto.decision === 'REJECT') {
        return tx.refund.update({ where: { id: refund.id }, data: { status: 'REJECTED', approvedByUserId: ctx.userId, decidedAt: now, decisionNote: dto.note ?? null } });
      }
      const order = await tx.order.findUniqueOrThrow({ where: { id: refund.orderId } });
      const refundable = round4(Number(order.paidTotal) - Number(order.refundTotal));
      if (Number(refund.amount) > refundable + 0.005) conflict('The refundable balance on this order has changed. Reject this request and ask for a new one.', 'REFUND_EXCEEDS_PAID');
      let cashSessionId: string | null = null;
      if (refund.method === 'CASH') {
        const session = await tx.cashSession.findFirst({ where: { outletId: refund.outletId, openedByUserId: ctx.userId, status: 'OPEN' } });
        if (!session) badRequest('Open your cash drawer session before approving a cash refund', 'CASH_SESSION_REQUIRED');
        cashSessionId = session.id;
      }
      if (refund.paymentId) {
        const payment = await tx.payment.findUniqueOrThrow({ where: { id: refund.paymentId } });
        const refunded = round2(Number(payment.refundedAmount) + Number(refund.amount));
        if (refunded > Number(payment.amount) + 0.005) conflict('Refund exceeds the amount collected on the linked payment', 'REFUND_EXCEEDS_PAYMENT');
        await tx.payment.update({ where: { id: payment.id }, data: { refundedAmount: refunded, status: refunded + 0.005 >= Number(payment.amount) ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
      }
      const newRefundTotal = round2(Number(order.refundTotal) + Number(refund.amount));
      await tx.order.update({ where: { id: order.id }, data: { refundTotal: newRefundTotal, paymentStatus: paymentStatusFor(Number(order.grandTotal), Number(order.paidTotal), newRefundTotal) } });
      if (refund.method === 'CASH' && cashSessionId) {
        await tx.cashMovement.create({
          data: { organizationId: refund.organizationId, outletId: refund.outletId, cashSessionId, type: 'CASH_REFUND', amount: round2(Number(refund.amount)), reason: `Refund ${refund.refundNumber}: ${refund.reason}`, referenceType: 'REFUND', referenceId: refund.id, createdByUserId: ctx.userId },
        });
      }
      const done = await tx.refund.update({ where: { id: refund.id }, data: { status: 'PROCESSED', approvedByUserId: ctx.userId, decidedAt: now, decisionNote: dto.note ?? null, cashSessionId } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: refund.outletId, userId: ctx.userId, action: 'refund.approved', entityType: 'REFUND', entityId: refund.id, before: { status: 'PENDING' }, after: { status: 'PROCESSED', amount: Number(refund.amount), method: refund.method }, reason: dto.note ?? null }, tx);
      events.push({ outletId: refund.outletId, event: 'order.updated', payload: { orderId: order.id, orderNumber: order.orderNumber, outletId: refund.outletId, refundTotal: newRefundTotal } });
      return done;
    });
    this.workflow.flush(events);

    if (updated.status === 'REJECTED') {
      await this.audit.log({ organizationId: ctx.organizationId, outletId: updated.outletId, userId: ctx.userId, action: 'refund.rejected', entityType: 'REFUND', entityId: updated.id, reason: dto.note ?? null });
    }
    if (updated.requestedByUserId) {
      await this.notifications.notifyUsers([updated.requestedByUserId], ctx.organizationId, updated.outletId, {
        type: 'REFUND_APPROVAL_REQUIRED',
        title: `Refund ${updated.refundNumber} ${updated.status === 'PROCESSED' ? 'processed' : 'rejected'}`,
        body: updated.status === 'PROCESSED' ? `Your refund request of ${Number(updated.amount).toFixed(2)} has been approved and processed.` : `Your refund request of ${Number(updated.amount).toFixed(2)} was rejected.${dto.note ? ' Note: ' + dto.note : ''}`,
        link: `/orders/${updated.orderId}`,
        entityType: 'REFUND',
        entityId: updated.id,
        severity: updated.status === 'PROCESSED' ? 'INFO' : 'WARNING',
      });
    }
    return updated;
  }
}
