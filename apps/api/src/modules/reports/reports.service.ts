import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { badRequest } from '../../common/errors';
import { addDays, dateKeyInTz, dateOnly, dayRangeInTz, parseDateRange, round2 } from '../../common/dates';

const num = (v: any): number => (v === null || v === undefined ? 0 : Number(v));
const csvCell = (v: any): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (headers: string[], rows: any[][]): string => [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');

const RECOGNIZED = ['CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED', 'COMPLETED'];
const OPEN_STATUSES = ['NEW', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED'];

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService, private readonly authz: AuthzService) {}

  private async outletInfo(scopeOutletIds: string[]) {
    return this.prisma.outlet.findMany({ where: { id: { in: scopeOutletIds } }, select: { id: true, name: true, code: true, timezone: true } });
  }

  private range(query: Record<string, any>, defaultDays: number) {
    const r = parseDateRange(query.from, query.to, 'Asia/Kolkata', defaultDays);
    return { gte: r.from, lte: new Date(r.to.getTime() - 1), fromKey: r.fromKey, toKey: r.toKey };
  }

  // ───────────────────────────── shared aggregates ─────────────────────────────

  private async recognizedOrders(organizationId: string, outletIds: string[], gte: Date, lte: Date, extraWhere: any = {}) {
    return this.prisma.order.findMany({
      where: { organizationId, outletId: { in: outletIds }, status: { in: RECOGNIZED as any }, placedAt: { gte, lte }, ...extraWhere },
      select: {
        id: true, orderNumber: true, outletId: true, channel: true, status: true, paymentStatus: true, placedAt: true, completedAt: true, cancelledAt: true,
        subtotal: true, discountTotal: true, taxTotal: true, roundOff: true, grandTotal: true, paidTotal: true, refundTotal: true, customerName: true,
        items: { select: { id: true, menuItemId: true, itemName: true, quantity: true, netAmount: true, taxAmount: true, lineTotal: true, discountAmount: true, estimatedCost: true, consumedCost: true, status: true, menuItem: { select: { categoryId: true } } } },
        payments: { select: { id: true, method: true, amount: true, refundedAmount: true, status: true, createdAt: true } },
      },
    });
  }

  private orderAgg(orders: any[]) {
    let subtotal = 0, discountTotal = 0, taxTotal = 0, roundOff = 0, grandTotal = 0, paidTotal = 0, refundTotal = 0, cogs = 0, itemsSold = 0, cogsEstimated = 0;
    for (const o of orders) {
      subtotal += num(o.subtotal); discountTotal += num(o.discountTotal); taxTotal += num(o.taxTotal); roundOff += num(o.roundOff); grandTotal += num(o.grandTotal); paidTotal += num(o.paidTotal); refundTotal += num(o.refundTotal);
      for (const it of o.items) {
        if (it.status === 'CANCELLED') continue;
        itemsSold += it.quantity;
        cogs += it.consumedCost !== null ? num(it.consumedCost) : 0;
        if (it.consumedCost === null) cogsEstimated += num(it.estimatedCost);
      }
    }
    return { ordersCount: orders.length, itemsSold, subtotal: round2(subtotal), discountTotal: round2(discountTotal), taxTotal: round2(taxTotal), roundOff: round2(roundOff), grandTotal: round2(grandTotal), paidTotal: round2(paidTotal), refundTotal: round2(refundTotal), netRevenue: round2(grandTotal - refundTotal), cogs: round2(cogs), estimatedUnconsumedCogs: round2(cogsEstimated), grossProfit: round2(subtotal - cogs), avgTicket: orders.length ? round2(grandTotal / orders.length) : 0 };
  }

  // ───────────────────────────── dashboard ─────────────────────────────

  async dashboard(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'dashboard:read', query.outletId || null);
    const outlets = await this.outletInfo(scope.outletIds);
    const tz = outlets.length === 1 ? outlets[0].timezone : 'Asia/Kolkata';
    const todayKey = dateKeyInTz(new Date(), tz);
    const today = dayRangeInTz(todayKey, tz);
    const range = this.range(query, 13);

    const [todayOrders, rangeOrders, openOrders, pendingTasks, balances, pendingAdj, pendingExp, pendingPR, pendingRefunds, recentOrders] = await Promise.all([
      this.recognizedOrders(ctx.organizationId, scope.outletIds, today.start, new Date(today.end.getTime() - 1)),
      this.recognizedOrders(ctx.organizationId, scope.outletIds, range.gte, range.lte),
      this.prisma.order.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: { in: OPEN_STATUSES as any } }, select: { id: true, orderNumber: true, outletId: true, status: true, channel: true, grandTotal: true, placedAt: true, tableId: true } }),
      this.prisma.task.count({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: { in: ['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'REJECTED'] } } }),
      this.prisma.stockBalance.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } }, select: { outletId: true, inventoryItemId: true, locationId: true, onHand: true, reserved: true, inventoryItem: { select: { name: true, sku: true, reorderLevel: true, costPerBaseUnit: true, baseUnit: { select: { code: true } } } } } }),
      this.prisma.stockAdjustment.count({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: 'PENDING' } }),
      this.prisma.expense.count({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: 'PENDING' } }),
      this.prisma.purchaseRequest.count({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: 'PENDING_APPROVAL' } }),
      this.prisma.refund.count({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: 'PENDING' } }),
      this.prisma.order.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } }, orderBy: { placedAt: 'desc' }, take: 8, select: { id: true, orderNumber: true, outletId: true, channel: true, status: true, paymentStatus: true, grandTotal: true, placedAt: true } }),
    ]);

    const todayAgg = this.orderAgg(todayOrders);
    const rangeAgg = this.orderAgg(rangeOrders);
    const lowStock = balances.filter((b) => num(b.inventoryItem.reorderLevel) > 0 && num(b.onHand) <= num(b.inventoryItem.reorderLevel));
    const stockValue = balances.reduce((a, b) => a + num(b.onHand) * num(b.inventoryItem.costPerBaseUnit), 0);

    // Sales trend (one point per day, zero-filled)
    const trendMap = new Map<string, { date: string; sales: number; orders: number }>();
    for (let i = 0; i <= 30; i++) {
      const key = dateKeyInTz(addDays(range.gte, i), tz);
      if (key > range.toKey) break;
      trendMap.set(key, { date: key, sales: 0, orders: 0 });
    }
    for (const o of rangeOrders) {
      const key = dateKeyInTz(o.placedAt, tz);
      const row = trendMap.get(key);
      if (row) { row.sales = round2(row.sales + num(o.grandTotal) - num(o.refundTotal)); row.orders += 1; }
    }
    const salesTrend = [...trendMap.values()];

    // Top items
    const itemMap = new Map<string, { menuItemId: string; name: string; qty: number; revenue: number }>();
    for (const o of rangeOrders) for (const it of o.items) {
      if (it.status === 'CANCELLED') continue;
      const row = itemMap.get(it.menuItemId) ?? { menuItemId: it.menuItemId, name: it.itemName, qty: 0, revenue: 0 };
      row.qty += it.quantity; row.revenue = round2(row.revenue + num(it.lineTotal));
      itemMap.set(it.menuItemId, row);
    }
    const topItems = [...itemMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 8);

    // Payment mix over range
    const payMap = new Map<string, { method: string; amount: number; count: number }>();
    for (const o of rangeOrders) for (const p of o.payments) {
      if (p.status === 'FAILED') continue;
      const row = payMap.get(p.method) ?? { method: p.method, amount: 0, count: 0 };
      row.amount = round2(row.amount + num(p.amount) - num(p.refundedAmount)); row.count += 1;
      payMap.set(p.method, row);
    }

    const outletSummary = outlets.map((o) => {
      const todays = todayOrders.filter((x) => x.outletId === o.id);
      return { outletId: o.id, name: o.name, code: o.code, todaySales: this.orderAgg(todays).grandTotal, todayOrders: todays.length, openOrders: openOrders.filter((x) => x.outletId === o.id).length };
    });
    const outletNames = new Map(outlets.map((o) => [o.id, o.name]));

    return {
      generatedAt: new Date().toISOString(),
      range: { from: range.fromKey, to: range.toKey, timezone: tz },
      today: { date: todayKey, ...todayAgg },
      rangeSummary: rangeAgg,
      openOrders: openOrders.map((o) => ({ ...o, grandTotal: num(o.grandTotal), outletName: outletNames.get(o.outletId) ?? null })).sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime()),
      counts: { openOrders: openOrders.length, pendingTasks, lowStock: lowStock.length, pendingApprovals: pendingAdj + pendingExp + pendingPR + pendingRefunds, pendingAdjustments: pendingAdj, pendingExpenses: pendingExp, pendingPurchaseRequests: pendingPR, pendingRefunds },
      inventory: { stockValue: round2(stockValue), lowStockItems: lowStock.slice(0, 20).map((b) => ({ outletId: b.outletId, locationId: b.locationId, inventoryItemId: b.inventoryItemId, name: b.inventoryItem.name, sku: b.inventoryItem.sku, unit: b.inventoryItem.baseUnit.code, onHand: num(b.onHand), reserved: num(b.reserved), reorderLevel: num(b.inventoryItem.reorderLevel) })) },
      salesTrend,
      topItems,
      paymentMix: [...payMap.values()].sort((a, b) => b.amount - a.amount),
      outletSummary,
      recentOrders: recentOrders.map((o) => ({ ...o, grandTotal: num(o.grandTotal), outletName: outletNames.get(o.outletId) ?? null })),
    };
  }

  // ───────────────────────────── sales report ─────────────────────────────

  async sales(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'reports:read', query.outletId || null);
    const outlets = await this.outletInfo(scope.outletIds);
    const range = this.range(query, 29);
    const orders = await this.recognizedOrders(ctx.organizationId, scope.outletIds, range.gte, range.lte);
    const summary = this.orderAgg(orders);
    const outletName = new Map(outlets.map((o) => [o.id, o.name]));
    const groupBy = String(query.groupBy || 'day');
    const tz = outlets.length === 1 ? outlets[0].timezone : 'Asia/Kolkata';
    const out: { key: string; label: string; orders: number; itemsSold: number; subtotal: number; discountTotal: number; taxTotal: number; grandTotal: number; refundTotal: number; netRevenue: number; cogs: number; grossProfit: number }[] = [];
    const bucket = (key: string, label: string) => {
      let row = out.find((r) => r.key === key);
      if (!row) { row = { key, label, orders: 0, itemsSold: 0, subtotal: 0, discountTotal: 0, taxTotal: 0, grandTotal: 0, refundTotal: 0, netRevenue: 0, cogs: 0, grossProfit: 0 }; out.push(row); }
      return row;
    };
    const addOrder = (row: any, o: any, item?: any) => {
      row.orders += 1;
      if (!item) {
        row.subtotal += num(o.subtotal); row.discountTotal += num(o.discountTotal); row.taxTotal += num(o.taxTotal); row.grandTotal += num(o.grandTotal); row.refundTotal += num(o.refundTotal); row.netRevenue += num(o.grandTotal) - num(o.refundTotal);
        for (const it of o.items) if (it.status !== 'CANCELLED') { row.itemsSold += it.quantity; row.cogs += it.consumedCost !== null ? num(it.consumedCost) : num(it.estimatedCost); }
        row.grossProfit = round2(row.subtotal - row.cogs);
      } else {
        row.subtotal += num(item.netAmount); row.discountTotal += num(item.discountAmount); row.taxTotal += num(item.taxAmount); row.grandTotal += num(item.lineTotal); row.netRevenue += num(item.lineTotal); row.itemsSold += item.quantity; row.cogs += item.consumedCost !== null ? num(item.consumedCost) : num(item.estimatedCost);
      }
    };

    if (groupBy === 'item' || groupBy === 'category') {
      for (const o of orders) for (const it of o.items) {
        if (it.status === 'CANCELLED') continue;
        const key = groupBy === 'item' ? it.menuItemId : it.menuItem?.categoryId ?? 'uncategorised';
        const row = bucket(key, groupBy === 'item' ? it.itemName : (it.menuItem?.categoryId ?? 'Uncategorised'));
        addOrder(row, o, it);
      }
      if (groupBy === 'category') {
        const catIds = out.map((r) => r.key).filter((k) => k !== 'uncategorised');
        const cats = await this.prisma.menuCategory.findMany({ where: { id: { in: catIds } }, select: { id: true, name: true } });
        const names = new Map(cats.map((c) => [c.id, c.name]));
        for (const r of out) r.label = names.get(r.key) ?? 'Uncategorised';
      }
    } else {
      for (const o of orders) {
        let key: string, label: string;
        if (groupBy === 'channel') { key = o.channel; label = o.channel; }
        else if (groupBy === 'outlet') { key = o.outletId; label = outletName.get(o.outletId) ?? o.outletId; }
        else if (groupBy === 'payment') { key = o.paymentStatus; label = o.paymentStatus; }
        else if (groupBy === 'hour') { const hk = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(o.placedAt); key = hk; label = `${hk}:00`; }
        else { key = dateKeyInTz(o.placedAt, tz); label = key; }
        addOrder(bucket(key, label), o, undefined);
      }
    }
    const rows = out.map((r) => ({ ...r, subtotal: round2(r.subtotal), discountTotal: round2(r.discountTotal), taxTotal: round2(r.taxTotal), grandTotal: round2(r.grandTotal), refundTotal: round2(r.refundTotal), netRevenue: round2(r.netRevenue), cogs: round2(r.cogs), grossProfit: round2(r.subtotal - r.cogs) })).sort((a, b) => (groupBy === 'day' || groupBy === 'hour' ? a.key.localeCompare(b.key) : b.grandTotal - a.grandTotal));
    return { range: { from: range.fromKey, to: range.toKey, timezone: tz }, groupBy, summary, rows, outlets: outlets.map((o) => ({ id: o.id, name: o.name, code: o.code })) };
  }

  // ───────────────────────────── inventory report ─────────────────────────────

  async inventory(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'reports:read', query.outletId || null);
    const outlets = await this.outletInfo(scope.outletIds);
    const range = this.range(query, 29);
    const [balances, movements, wastages] = await Promise.all([
      this.prisma.stockBalance.findMany({
        where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } },
        include: { inventoryItem: { select: { id: true, name: true, sku: true, reorderLevel: true, reorderQty: true, costPerBaseUnit: true, baseUnit: { select: { code: true } }, category: { select: { name: true } } } }, location: { select: { id: true, name: true, code: true, type: true } } },
      }),
      this.prisma.stockMovement.findMany({
        where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, createdAt: { gte: range.gte, lte: range.lte } },
        select: { movementType: true, quantity: true, totalCost: true, inventoryItemId: true, outletId: true, inventoryItem: { select: { name: true, sku: true, baseUnit: { select: { code: true } } } } },
      }),
      this.prisma.wastageRecord.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, createdAt: { gte: range.gte, lte: range.lte } }, include: { inventoryItem: { select: { name: true, sku: true, costPerBaseUnit: true, baseUnit: { select: { code: true } } } } } }),
    ]);
    const outletName = new Map(outlets.map((o) => [o.id, o.name]));

    const byOutlet = new Map<string, { outletId: string; outletName: string; stockValue: number; items: number; lowStock: number }>();
    const lowStock: any[] = [];
    const valuation: any[] = [];
    for (const b of balances) {
      const onHand = num(b.onHand), reserved = num(b.reserved), cost = num(b.inventoryItem.costPerBaseUnit);
      const value = round2((onHand - reserved) * cost);
      const reorder = num(b.inventoryItem.reorderLevel);
      const isLow = reorder > 0 && onHand <= reorder;
      const row = byOutlet.get(b.outletId) ?? { outletId: b.outletId, outletName: outletName.get(b.outletId) ?? '', stockValue: 0, items: 0, lowStock: 0 };
      row.stockValue = round2(row.stockValue + value); row.items += 1; if (isLow) row.lowStock += 1;
      byOutlet.set(b.outletId, row);
      if (onHand !== 0 || reserved !== 0) {
        valuation.push({ outletId: b.outletId, outletName: outletName.get(b.outletId) ?? '', locationId: b.locationId, locationName: b.location.name, inventoryItemId: b.inventoryItemId, sku: b.inventoryItem.sku, name: b.inventoryItem.name, category: b.inventoryItem.category?.name ?? '', unit: b.inventoryItem.baseUnit.code, onHand, reserved, available: onHand - reserved, costPerBaseUnit: cost, stockValue: value, reorderLevel: reorder, lowStock: isLow });
      }
      if (isLow) lowStock.push({ outletId: b.outletId, outletName: outletName.get(b.outletId) ?? '', locationName: b.location.name, inventoryItemId: b.inventoryItemId, sku: b.inventoryItem.sku, name: b.inventoryItem.name, unit: b.inventoryItem.baseUnit.code, onHand, reserved, reorderLevel: reorder, reorderQty: num(b.inventoryItem.reorderQty), shortfall: Math.max(0, reorder - onHand) });
    }

    const typeMap = new Map<string, { movementType: string; quantity: number; totalCost: number; count: number }>();
    const consumptionMap = new Map<string, { inventoryItemId: string; name: string; sku: string; unit: string; quantity: number; cost: number }>();
    for (const m of movements) {
      const t = typeMap.get(m.movementType) ?? { movementType: m.movementType, quantity: 0, totalCost: 0, count: 0 };
      t.quantity = round2(t.quantity + num(m.quantity)); t.totalCost = round2(t.totalCost + num(m.totalCost)); t.count += 1;
      typeMap.set(m.movementType, t);
      if (m.movementType === 'CONSUMPTION') {
        const c = consumptionMap.get(m.inventoryItemId) ?? { inventoryItemId: m.inventoryItemId, name: m.inventoryItem.name, sku: m.inventoryItem.sku, unit: m.inventoryItem.baseUnit.code, quantity: 0, cost: 0 };
        c.quantity = round2(c.quantity + Math.abs(num(m.quantity))); c.cost = round2(c.cost + Math.abs(num(m.totalCost)));
        consumptionMap.set(m.inventoryItemId, c);
      }
    }
    const movementSummary = [...typeMap.values()].sort((a, b) => Math.abs(b.totalCost) - Math.abs(a.totalCost));
    const purchaseValue = round2(movementSummary.filter((m) => m.movementType === 'PURCHASE_RECEIPT').reduce((a, m) => a + m.totalCost, 0));
    const consumptionValue = round2(movementSummary.filter((m) => m.movementType === 'CONSUMPTION').reduce((a, m) => a + Math.abs(m.totalCost), 0));
    const wastageValue = round2(wastages.reduce((a, w) => a + num(w.quantity) * num(w.inventoryItem.costPerBaseUnit), 0));
    const wastageByItem = new Map<string, { inventoryItemId: string; name: string; sku: string; unit: string; quantity: number; cost: number; reasons: string[] }>();
    for (const w of wastages) {
      const row = wastageByItem.get(w.inventoryItemId) ?? { inventoryItemId: w.inventoryItemId, name: w.inventoryItem.name, sku: w.inventoryItem.sku, unit: w.inventoryItem.baseUnit.code, quantity: 0, cost: 0, reasons: [] as string[] };
      row.quantity = round2(row.quantity + num(w.quantity)); row.cost = round2(row.cost + num(w.quantity) * num(w.inventoryItem.costPerBaseUnit));
      if (row.reasons.length < 3 && !row.reasons.includes(w.reason)) row.reasons.push(w.reason);
      wastageByItem.set(w.inventoryItemId, row);
    }

    return {
      range: { from: range.fromKey, to: range.toKey },
      totals: { stockValue: round2([...byOutlet.values()].reduce((a, r) => a + r.stockValue, 0)), lowStockCount: lowStock.length, purchaseValue, consumptionValue, wastageValue, wastageCount: wastages.length },
      byOutlet: [...byOutlet.values()].sort((a, b) => b.stockValue - a.stockValue),
      lowStock: lowStock.sort((a, b) => b.shortfall - a.shortfall),
      valuation: valuation.sort((a, b) => b.stockValue - a.stockValue),
      movementSummary,
      consumption: [...consumptionMap.values()].sort((a, b) => b.cost - a.cost),
      wastage: { totalValue: wastageValue, byItem: [...wastageByItem.values()].sort((a, b) => b.cost - a.cost) },
    };
  }

  // ───────────────────────────── finance report ─────────────────────────────

  async finance(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'reports:read', query.outletId || null);
    const outlets = await this.outletInfo(scope.outletIds);
    const range = this.range(query, 29);
    const [orders, refunds, expenses, cashSessions, invoices, payments] = await Promise.all([
      this.recognizedOrders(ctx.organizationId, scope.outletIds, range.gte, range.lte),
      this.prisma.refund.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: { in: ['PROCESSED', 'APPROVED'] as any }, createdAt: { gte: range.gte, lte: range.lte } }, select: { amount: true, method: true, outletId: true, status: true } }),
      this.prisma.expense.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: 'APPROVED', expenseDate: { gte: dateOnly(range.fromKey), lte: dateOnly(range.toKey) } }, include: { category: { select: { name: true } } } }),
      this.prisma.cashSession.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: 'CLOSED', closedAt: { gte: range.gte, lte: range.lte } }, select: { outletId: true, openingFloat: true, countedCash: true, expectedCash: true, variance: true } }),
      this.prisma.supplierInvoice.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, status: { in: ['UNPAID', 'PARTIAL'] } }, select: { outletId: true, grandTotal: true, paidAmount: true, dueDate: true } }),
      this.prisma.payment.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, createdAt: { gte: range.gte, lte: range.lte }, status: { not: 'FAILED' } }, select: { outletId: true, method: true, amount: true, refundedAmount: true } }),
    ]);
    const agg = this.orderAgg(orders);
    const processedRefunds = refunds.filter((r) => r.status === 'PROCESSED');
    const refundByMethod = new Map<string, number>();
    for (const r of processedRefunds) refundByMethod.set(r.method, round2((refundByMethod.get(r.method) ?? 0) + num(r.amount)));
    const totalRefunds = round2(processedRefunds.reduce((a, r) => a + num(r.amount), 0));
    const expenseByCategory = new Map<string, { category: string; amount: number; count: number }>();
    let totalExpenses = 0;
    for (const e of expenses) {
      totalExpenses += num(e.amount);
      const row = expenseByCategory.get(e.category.name) ?? { category: e.category.name, amount: 0, count: 0 };
      row.amount = round2(row.amount + num(e.amount)); row.count += 1;
      expenseByCategory.set(e.category.name, row);
    }
    totalExpenses = round2(totalExpenses);
    const netSales = round2(agg.subtotal - totalRefunds);
    const grossProfit = round2(netSales - agg.cogs);
    const operatingProfit = round2(grossProfit - totalExpenses);
    const cashVariance = round2(cashSessions.reduce((a, s) => a + num(s.variance), 0));
    const payables = round2(invoices.reduce((a, i) => a + (num(i.grandTotal) - num(i.paidAmount)), 0));
    const collectionByMethod = new Map<string, { method: string; collected: number; refunded: number; net: number }>();
    for (const p of payments) {
      const row = collectionByMethod.get(p.method) ?? { method: p.method, collected: 0, refunded: 0, net: 0 };
      row.collected = round2(row.collected + num(p.amount)); row.refunded = round2(row.refunded + num(p.refundedAmount)); row.net = round2(row.collected - row.refunded);
      collectionByMethod.set(p.method, row);
    }
    const expenseByMonthOrDay = [...expenses.reduce((m: Map<string, number>, e) => { const k = e.expenseDate.toISOString().slice(0, 10); m.set(k, round2((m.get(k) ?? 0) + num(e.amount))); return m; }, new Map()).entries()].map(([date, amount]) => ({ date, amount })).sort((a, b) => a.date.localeCompare(b.date));

    // Revenue vs expenses by outlet
    const outletRows = outlets.map((o) => {
      const oOrders = orders.filter((x) => x.outletId === o.id);
      const oa = this.orderAgg(oOrders);
      const oRefunds = round2(processedRefunds.filter((r) => r.outletId === o.id).reduce((a, r) => a + num(r.amount), 0));
      const oExp = round2(expenses.filter((e) => e.outletId === o.id).reduce((a, e) => a + num(e.amount), 0));
      const oPay = invoices.filter((i) => i.outletId === o.id).reduce((a, i) => a + (num(i.grandTotal) - num(i.paidAmount)), 0);
      return { outletId: o.id, name: o.name, code: o.code, orders: oa.ordersCount, netSales: round2(oa.subtotal - oRefunds), taxCollected: oa.taxTotal, cogs: oa.cogs, grossProfit: round2(oa.subtotal - oRefunds - oa.cogs), expenses: oExp, operatingProfit: round2(oa.subtotal - oRefunds - oa.cogs - oExp), payables: round2(oPay) };
    });

    return {
      range: { from: range.fromKey, to: range.toKey },
      summary: {
        recognizedOrders: agg.ordersCount,
        grossSalesBeforeTax: agg.subtotal,
        discounts: agg.discountTotal,
        taxCollected: agg.taxTotal,
        grandTotalBilled: agg.grandTotal,
        refunds: totalRefunds,
        netSales,
        cogs: agg.cogs,
        estimatedUnconsumedCogs: agg.estimatedUnconsumedCogs,
        grossProfit,
        grossMarginPercent: netSales > 0 ? round2((grossProfit / netSales) * 100) : 0,
        approvedExpenses: totalExpenses,
        operatingProfit,
        cashVariance,
        closedSessions: cashSessions.length,
        supplierPayables: payables,
        unpaidInvoiceCount: invoices.length,
      },
      refundsByMethod: [...refundByMethod.entries()].map(([method, amount]) => ({ method, amount })),
      expensesByCategory: [...expenseByCategory.values()].sort((a, b) => b.amount - a.amount),
      collectionByMethod: [...collectionByMethod.values()],
      expensesByDay: expenseByMonthOrDay,
      outletSummary: outletRows,
      note: 'Management view only. Not a statutory financial statement; taxes are tracked as recorded on bills without jurisdiction-specific filing rules.',
    };
  }

  // ───────────────────────────── CSV export ─────────────────────────────

  async exportCsv(ctx: AuthContext, query: Record<string, any> = {}): Promise<{ fileName: string; csv: string }> {
    const scope = await this.authz.resolveOutletScope(ctx, 'reports:export', query.outletId || null);
    const type = String(query.type || 'sales');
    const range = this.range(query, 29);
    const stamp = `${range.fromKey}_to_${range.toKey}`;
    const outlets = await this.auditOutletNames(ctx.organizationId);
    const outletLabel = (id: string) => outlets.get(id) ?? id;

    if (type === 'sales') {
      const orders = await this.recognizedOrders(ctx.organizationId, scope.outletIds, range.gte, range.lte);
      const rows = orders.map((o) => [o.orderNumber, o.placedAt.toISOString(), outletLabel(o.outletId), o.channel, o.status, o.paymentStatus, num(o.subtotal).toFixed(2), num(o.discountTotal).toFixed(2), num(o.taxTotal).toFixed(2), num(o.grandTotal).toFixed(2), num(o.paidTotal).toFixed(2), num(o.refundTotal).toFixed(2), o.customerName ?? '']);
      return { fileName: `sales_${stamp}.csv`, csv: toCsv(['OrderNo', 'PlacedAt', 'Outlet', 'Channel', 'Status', 'PaymentStatus', 'Subtotal', 'Discount', 'Tax', 'GrandTotal', 'Paid', 'Refunded', 'Customer'], rows) };
    }
    if (type === 'orders') {
      const orders = await this.prisma.order.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, placedAt: { gte: range.gte, lte: range.lte } }, orderBy: { placedAt: 'asc' }, include: { items: { select: { itemName: true, quantity: true, status: true, lineTotal: true } } } });
      const rows: any[][] = [];
      for (const o of orders) for (const it of o.items) rows.push([o.orderNumber, o.placedAt.toISOString(), outletLabel(o.outletId), o.channel, o.status, o.paymentStatus, it.itemName, it.quantity, it.status, num(it.lineTotal).toFixed(2), num(o.grandTotal).toFixed(2)]);
      return { fileName: `orders_${stamp}.csv`, csv: toCsv(['OrderNo', 'PlacedAt', 'Outlet', 'Channel', 'OrderStatus', 'PaymentStatus', 'Item', 'Qty', 'ItemStatus', 'LineTotal', 'OrderGrandTotal'], rows) };
    }
    if (type === 'inventory' || type === 'movements') {
      if (type === 'inventory') {
        const report = await this.inventory(ctx, query);
        const rows = report.valuation.map((v) => [v.outletName, v.locationName, v.sku, v.name, v.category, v.unit, v.onHand, v.reserved, v.available, v.costPerBaseUnit.toFixed(2), v.stockValue.toFixed(2), v.reorderLevel]);
        return { fileName: `inventory_valuation.csv`, csv: toCsv(['Outlet', 'Location', 'SKU', 'Item', 'Category', 'Unit', 'OnHand', 'Reserved', 'Available', 'CostPerBaseUnit', 'StockValue', 'ReorderLevel'], rows) };
      }
      const movements = await this.prisma.stockMovement.findMany({
        where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, createdAt: { gte: range.gte, lte: range.lte } },
        orderBy: { createdAt: 'asc' }, take: 20000,
        include: { inventoryItem: { select: { sku: true, name: true, baseUnit: { select: { code: true } } } }, location: { select: { name: true } } },
      });
      const rows = movements.map((m) => [m.createdAt.toISOString(), outletLabel(m.outletId), m.location.name, m.inventoryItem.sku, m.inventoryItem.name, m.inventoryItem.baseUnit.code, m.movementType, num(m.quantity), num(m.reservedDelta), num(m.onHandAfter), num(m.reservedAfter), m.unitCost !== null ? num(m.unitCost).toFixed(4) : '', m.totalCost !== null ? num(m.totalCost).toFixed(2) : '', m.sourceType, m.referenceNo ?? '', m.reason ?? '']);
      return { fileName: `stock_movements_${stamp}.csv`, csv: toCsv(['CreatedAt', 'Outlet', 'Location', 'SKU', 'Item', 'Unit', 'Type', 'Quantity', 'ReservedDelta', 'OnHandAfter', 'ReservedAfter', 'UnitCost', 'TotalCost', 'SourceType', 'Reference', 'Reason'], rows) };
    }
    if (type === 'finance') {
      const fin = await this.finance(ctx, query);
      const rows: any[][] = [
        ['Recognized orders', '', fin.summary.recognizedOrders],
        ['Gross sales before tax', '', fin.summary.grossSalesBeforeTax.toFixed(2)],
        ['Discounts', '', fin.summary.discounts.toFixed(2)],
        ['Tax collected', '', fin.summary.taxCollected.toFixed(2)],
        ['Refunds', '', fin.summary.refunds.toFixed(2)],
        ['Net sales', '', fin.summary.netSales.toFixed(2)],
        ['Cost of goods consumed', '', fin.summary.cogs.toFixed(2)],
        ['Gross profit', '', fin.summary.grossProfit.toFixed(2)],
        ['Approved expenses', '', fin.summary.approvedExpenses.toFixed(2)],
        ['Operating profit', '', fin.summary.operatingProfit.toFixed(2)],
        ['Cash variance (closed sessions)', '', fin.summary.cashVariance.toFixed(2)],
        ['Supplier payables (open invoices)', '', fin.summary.supplierPayables.toFixed(2)],
      ];
      return { fileName: `finance_summary_${stamp}.csv`, csv: toCsv(['Metric', 'Outlet', 'Value'], rows) };
    }
    if (type === 'expenses') {
      const expenses = await this.prisma.expense.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, expenseDate: { gte: dateOnly(range.fromKey), lte: dateOnly(range.toKey) } }, orderBy: { expenseDate: 'asc' }, include: { category: { select: { name: true } } } });
      const rows = expenses.map((e) => [e.expenseDate.toISOString().slice(0, 10), outletLabel(e.outletId), e.category.name, e.vendorName ?? '', e.description, e.paymentMethod, num(e.amount).toFixed(2), e.status]);
      return { fileName: `expenses_${stamp}.csv`, csv: toCsv(['ExpenseDate', 'Outlet', 'Category', 'Vendor', 'Description', 'PaymentMethod', 'Amount', 'Status'], rows) };
    }
    badRequest('Unsupported export type. Use sales, orders, inventory, movements, finance or expenses.', 'UNSUPPORTED_EXPORT_TYPE');
  }

  private async auditOutletNames(organizationId: string) {
    const outlets = await this.prisma.outlet.findMany({ where: { organizationId }, select: { id: true, name: true, code: true } });
    return new Map(outlets.map((o) => [o.id, `${o.name} (${o.code})`]));
  }
}
