import { Injectable } from '@nestjs/common';
import { OrderItemStatus, OrderStatus } from '@roms/shared-types';
import { ORDER_ITEM_TRANSITIONS } from '@roms/shared-types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EventsGateway } from '../../common/events/events.gateway';
import { conflict, notFound } from '../../common/errors';
import { round2, round4 } from '../../common/dates';
import { StockLedgerService } from '../inventory/stock-ledger.service';
import { computeRecipeVersionById, scaleRequirements } from '../recipes/recipe-calculator';

export interface OutletEvent {
  outletId: string;
  event: string;
  payload: Record<string, unknown>;
}

const STATUS_RANK: Record<string, number> = { NEW: 0, CONFIRMED: 1, IN_PROGRESS: 2, READY: 3, SERVED: 4, COMPLETED: 5, CANCELLED: 9 };
const ITEM_RANK: Record<string, number> = { PENDING: 0, ACCEPTED: 1, IN_PROGRESS: 2, READY: 3, SERVED: 4, CANCELLED: 9 };
const CONSUMPTION_RANK: Record<string, number> = { ACCEPTED: 1, IN_PROGRESS: 2, READY: 3, SERVED: 4 };

/**
 * Order lifecycle logic shared by POS, kitchen display and QR ordering:
 *  - confirmation: reserve recipe ingredients + split items into station tickets
 *  - item status transitions with aggregate sync across station tickets
 *  - recipe consumption on the outlet's configured trigger (default READY)
 *  - reservation release on cancellation before consumption (never auto-restored after)
 */
@Injectable()
export class OrderWorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: StockLedgerService,
    private readonly events: EventsGateway,
  ) {}

  flush(events: OutletEvent[]): void {
    for (const e of events) this.events.emitToOutlet(e.outletId, e.event, e.payload);
  }

  // ───────────────────────────── confirmation ─────────────────────────────

  async confirmOrder(tx: any, actorUserId: string | null, orderId: string, events: OutletEvent[] = []): Promise<void> {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true, outlet: true } });
    if (!order) notFound('Order not found');
    if (order.status !== 'NEW') conflict(`Only NEW orders can be confirmed (current status: ${order.status})`, 'INVALID_ORDER_TRANSITION');
    const activeItems = order.items.filter((i: any) => i.status !== 'CANCELLED');
    if (activeItems.length === 0) conflict('An order needs at least one active item to be confirmed', 'EMPTY_ORDER');

    await this.reserveForOrder(tx, actorUserId, order);
    await this.createTickets(tx, order, activeItems);

    const now = new Date();
    await tx.order.update({ where: { id: order.id }, data: { status: 'CONFIRMED', confirmedAt: now } });
    await tx.orderStatusEvent.create({
      data: { organizationId: order.organizationId, outletId: order.outletId, orderId: order.id, fromStatus: 'NEW', toStatus: 'CONFIRMED', changedByUserId: actorUserId },
    });
    events.push({ outletId: order.outletId, event: 'order.updated', payload: { orderId: order.id, orderNumber: order.orderNumber, status: 'CONFIRMED', outletId: order.outletId } });
  }

  /** Reserve recipe ingredients for every tracked item (uses the recipe version pinned at order time). */
  async reserveForOrder(tx: any, actorUserId: string | null, order: any): Promise<void> {
    const items = order.items ?? (await tx.orderItem.findMany({ where: { orderId: order.id } }));
    let locationId: string | null = null;
    for (const item of items) {
      if (item.status === 'CANCELLED' || item.inventoryState !== 'NOT_TRACKED' || !item.recipeVersionId) continue;
      const comp = await computeRecipeVersionById(tx, item.recipeVersionId);
      if (!comp || comp.requirements.length === 0) continue;
      if (!locationId) locationId = await this.ledger.defaultLocationId(tx, order.outletId);
      const reqs = scaleRequirements(comp, item.quantity);
      const snapshot: { inventoryItemId: string; locationId: string; quantity: number; movementId: string }[] = [];
      for (const r of reqs) {
        const posted = await this.ledger.post(tx, {
          organizationId: order.organizationId,
          outletId: order.outletId,
          locationId,
          inventoryItemId: r.inventoryItemId,
          movementType: 'RESERVATION',
          quantity: 0,
          reservedDelta: r.quantity,
          sourceType: 'ORDER_ITEM',
          sourceId: item.id,
          sourceLineId: r.inventoryItemId,
          referenceNo: order.orderNumber,
          reason: 'Order confirmed: ingredient reservation',
          createdByUserId: actorUserId,
        });
        snapshot.push({ inventoryItemId: r.inventoryItemId, locationId, quantity: r.quantity, movementId: posted.movementId });
      }
      await tx.orderItem.update({ where: { id: item.id }, data: { inventoryState: 'RESERVED', reservationSnapshot: snapshot } });
    }
  }

  /** Route each order item to its station(s) and create one kitchen ticket per (order, station). */
  async createTickets(tx: any, order: any, activeItems: any[]): Promise<void> {
    const stations = await tx.kitchenStation.findMany({ where: { outletId: order.outletId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    if (stations.length === 0) return; // kitchen display not configured for outlet: items can still be progressed via Orders API
    const stationById = new Map<string, any>(stations.map((s: any) => [s.id, s]));
    const routes: any[] = await tx.menuItemStationRoute.findMany({ where: { outletId: order.outletId, menuItemId: { in: activeItems.map((i) => i.menuItemId) } } });
    const defaultStation = stations[0];

    const groups = new Map<string, { station: any; itemIds: string[] }>();
    for (const item of activeItems) {
      const explicit = routes.filter((r) => r.menuItemId === item.menuItemId).map((r) => stationById.get(r.stationId)).filter(Boolean);
      const targets = explicit.length > 0 ? explicit : [defaultStation];
      const seen = new Set<string>();
      for (const st of targets) {
        if (seen.has(st.id)) continue;
        seen.add(st.id);
        const g = groups.get(st.id) ?? { station: st, itemIds: [] };
        g.itemIds.push(item.id);
        groups.set(st.id, g);
      }
    }
    for (const { station, itemIds } of groups.values()) {
      const existing = await tx.kitchenTicket.findUnique({ where: { orderId_stationId: { orderId: order.id, stationId: station.id } } });
      if (existing) continue;
      const ticket = await tx.kitchenTicket.create({
        data: {
          organizationId: order.organizationId,
          outletId: order.outletId,
          orderId: order.id,
          stationId: station.id,
          ticketNumber: `${order.orderNumber}-${station.code}`,
          status: 'PENDING',
          items: { create: itemIds.map((orderItemId) => ({ orderItemId, stationId: station.id })) },
        },
      });
      await tx.kitchenStatusEvent.create({
        data: { organizationId: order.organizationId, outletId: order.outletId, ticketId: ticket.id, toStatus: 'PENDING', changedByUserId: null, note: 'Ticket created on order confirmation' },
      });
    }
  }

  // ───────────────────────────── ticket item status ─────────────────────────────

  /** Update one kitchen ticket item, then move the parent order item to its aggregated status. */
  async setTicketItemStatus(tx: any, actorUserId: string | null, ticketItemId: string, toStatus: OrderItemStatus, events: OutletEvent[] = []): Promise<void> {
    const ti = await tx.kitchenTicketItem.findUnique({ where: { id: ticketItemId }, include: { ticket: true } });
    if (!ti) notFound('Kitchen ticket item not found');
    if (ti.status === toStatus) return;
    const order = await tx.order.findUnique({ where: { id: ti.ticket.orderId }, select: { status: true } });
    if (!order || order.status === 'CANCELLED' || order.status === 'COMPLETED') conflict('This order is closed and cannot be changed', 'ORDER_LOCKED');
    const allowed = ORDER_ITEM_TRANSITIONS[ti.status as OrderItemStatus] ?? [];
    if (!allowed.includes(toStatus)) conflict(`Cannot move kitchen item from ${ti.status} to ${toStatus}`, 'INVALID_ITEM_TRANSITION');
    const now = new Date();
    const data: Record<string, unknown> = { status: toStatus };
    if (toStatus === 'ACCEPTED') data.acceptedAt = now;
    if (toStatus === 'IN_PROGRESS') data.startedAt = now;
    if (toStatus === 'READY') data.readyAt = now;
    await tx.kitchenTicketItem.update({ where: { id: ti.id }, data });
    await tx.kitchenStatusEvent.create({
      data: { organizationId: ti.ticket.organizationId, outletId: ti.ticket.outletId, ticketId: ti.ticketId, orderItemId: ti.orderItemId, fromStatus: ti.status, toStatus, changedByUserId: actorUserId },
    });
    await this.refreshTicket(tx, ti.ticketId);

    const siblings = await tx.kitchenTicketItem.findMany({ where: { orderItemId: ti.orderItemId }, select: { status: true } });
    const aggregate = this.aggregateFromTicketItems(siblings);
    const item = await tx.orderItem.findUnique({ where: { id: ti.orderItemId }, select: { status: true } });
    if (!item) return;
    if (aggregate !== item.status && (ITEM_RANK[aggregate] ?? 0) > (ITEM_RANK[item.status] ?? 0)) {
      await this.applyItemStatus(tx, actorUserId, ti.orderItemId, aggregate, { syncTicketItems: false, events });
    }
    await this.refreshTicket(tx, ti.ticketId);
  }

  private aggregateFromTicketItems(items: { status: string }[]): OrderItemStatus {
    const active = items.filter((i) => i.status !== 'CANCELLED');
    if (active.length === 0) return 'CANCELLED';
    if (active.every((i) => i.status === 'READY')) return 'READY';
    if (active.some((i) => i.status === 'IN_PROGRESS' || i.status === 'READY')) return 'IN_PROGRESS';
    if (active.some((i) => i.status === 'ACCEPTED')) return 'ACCEPTED';
    return 'PENDING';
  }

  async refreshTicket(tx: any, ticketId: string): Promise<void> {
    const ticket = await tx.kitchenTicket.findUnique({ where: { id: ticketId }, include: { items: true } });
    if (!ticket) return;
    const items = ticket.items as any[];
    const active = items.filter((i) => i.status !== 'CANCELLED');
    let status: string;
    if (active.length === 0) status = 'CANCELLED';
    else if (active.every((i) => i.status === 'READY')) status = 'READY';
    else if (active.some((i) => i.status === 'READY')) status = 'PARTIALLY_READY';
    else if (active.every((i) => i.status === 'PENDING')) status = 'PENDING';
    else status = 'IN_PROGRESS';
    const minDate = (vals: (Date | null | undefined)[]) => {
      const ds = vals.filter((v): v is Date => !!v).map((v) => v.getTime());
      return ds.length ? new Date(Math.min(...ds)) : null;
    };
    const maxDate = (vals: (Date | null | undefined)[]) => {
      const ds = vals.filter((v): v is Date => !!v).map((v) => v.getTime());
      return ds.length ? new Date(Math.max(...ds)) : null;
    };
    const data: Record<string, unknown> = {
      status,
      acceptedAt: minDate(active.map((i) => i.acceptedAt)),
      startedAt: minDate(active.map((i) => i.startedAt)),
      readyAt: status === 'READY' ? maxDate(active.map((i) => i.readyAt)) : null,
    };
    if (ticket.status !== status) {
      await tx.kitchenStatusEvent.create({
        data: { organizationId: ticket.organizationId, outletId: ticket.outletId, ticketId: ticket.id, fromStatus: ticket.status, toStatus: status, changedByUserId: null },
      });
    }
    await tx.kitchenTicket.update({ where: { id: ticket.id }, data });
  }

  // ───────────────────────────── item status (order level) ─────────────────────────────

  /** Order-level item transition (serving, cancelling). Syncs all kitchen ticket items. */
  async setItemStatus(tx: any, actorUserId: string | null, orderItemId: string, toStatus: OrderItemStatus, opts: { reason?: string | null; events?: OutletEvent[] } = {}): Promise<void> {
    await this.applyItemStatus(tx, actorUserId, orderItemId, toStatus, { syncTicketItems: true, ...opts });
  }

  private async applyItemStatus(
    tx: any,
    actorUserId: string | null,
    orderItemId: string,
    toStatus: OrderItemStatus,
    opts: { reason?: string | null; events?: OutletEvent[]; syncTicketItems?: boolean } = {},
  ): Promise<void> {
    const item = await tx.orderItem.findUnique({ where: { id: orderItemId }, include: { order: { include: { outlet: true } } } });
    if (!item) notFound('Order item not found');
    if (item.status === toStatus) return;
    const order = item.order;
    if (order.status === 'CANCELLED' || order.status === 'COMPLETED') {
      conflict(`Order ${order.orderNumber} is ${order.status} and can no longer be modified`, 'ORDER_LOCKED');
    }
    const allowed = ORDER_ITEM_TRANSITIONS[item.status as OrderItemStatus] ?? [];
    if (!allowed.includes(toStatus)) {
      conflict(`Cannot move item from ${item.status} to ${toStatus}`, 'INVALID_ITEM_TRANSITION');
    }
    const outlet = order.outlet;
    const now = new Date();
    const data: Record<string, unknown> = { status: toStatus };
    if (toStatus === 'ACCEPTED') data.acceptedAt = now;
    if (toStatus === 'IN_PROGRESS') data.startedAt = now;
    if (toStatus === 'READY') data.readyAt = now;
    if (toStatus === 'SERVED') data.servedAt = now;
    if (toStatus === 'CANCELLED') {
      data.cancelledAt = now;
      data.cancelReason = opts.reason ?? null;
    }
    await tx.orderItem.update({ where: { id: item.id }, data });
    const updated = { ...item, ...data };

    if (opts.syncTicketItems !== false) {
      const ticketItems = await tx.kitchenTicketItem.findMany({ where: { orderItemId: item.id } });
      const touched = new Set<string>();
      for (const ti of ticketItems) {
        if (ti.status === toStatus || ti.status === 'CANCELLED') continue;
        const tdata: Record<string, unknown> = { status: toStatus };
        if (toStatus === 'ACCEPTED') tdata.acceptedAt = now;
        if (toStatus === 'IN_PROGRESS') tdata.startedAt = now;
        if (toStatus === 'READY') tdata.readyAt = now;
        await tx.kitchenTicketItem.update({ where: { id: ti.id }, data: tdata });
        touched.add(ti.ticketId);
      }
      for (const tid of touched) await this.refreshTicket(tx, tid);
    }

    if (toStatus === 'CANCELLED') {
      await this.releaseReservation(tx, actorUserId, updated, order.orderNumber);
    } else {
      const trigger = String(((outlet?.settings as any) ?? {}).consumptionTrigger ?? 'READY');
      const triggerRank = CONSUMPTION_RANK[trigger] ?? 3;
      if ((CONSUMPTION_RANK[toStatus] ?? 0) >= triggerRank) {
        await this.consumeItem(tx, actorUserId, updated, order, outlet);
      }
    }
  }

  /** Convert a RESERVED item's reservation into posted consumption. Idempotent via item state. */
  private async consumeItem(tx: any, actorUserId: string | null, item: any, order: any, _outlet: any): Promise<void> {
    if (item.inventoryState !== 'RESERVED' || !item.recipeVersionId) return;
    const comp = await computeRecipeVersionById(tx, item.recipeVersionId);
    const snapshot = Array.isArray(item.reservationSnapshot) ? (item.reservationSnapshot as any[]) : [];
    const locationId: string = snapshot[0]?.locationId ?? (await this.ledger.defaultLocationId(tx, order.outletId));
    const movements: any[] = [];
    let totalCost = 0;
    if (comp && comp.requirements.length > 0) {
      const reqs = scaleRequirements(comp, item.quantity);
      for (const r of reqs) {
        const inv = await tx.inventoryItem.findUnique({ where: { id: r.inventoryItemId }, select: { costPerBaseUnit: true } });
        const unitCost = Number(inv?.costPerBaseUnit ?? 0);
        const posted = await this.ledger.post(tx, {
          organizationId: order.organizationId,
          outletId: order.outletId,
          locationId,
          inventoryItemId: r.inventoryItemId,
          movementType: 'CONSUMPTION',
          quantity: -r.quantity,
          reservedDelta: -r.quantity,
          unitCost,
          totalCost: round4(r.quantity * unitCost),
          sourceType: 'ORDER_ITEM',
          sourceId: item.id,
          sourceLineId: r.inventoryItemId,
          referenceNo: order.orderNumber,
          reason: `Recipe consumption: ${item.itemName}`,
          createdByUserId: actorUserId,
        });
        totalCost += r.quantity * unitCost;
        movements.push({ inventoryItemId: r.inventoryItemId, locationId, quantity: r.quantity, unitCost, movementId: posted.movementId });
      }
    }
    await tx.orderItem.update({
      where: { id: item.id },
      data: {
        inventoryState: 'CONSUMED',
        consumedCost: round2(totalCost),
        consumptionSnapshot: { recipeVersionId: item.recipeVersionId, recipeVersion: comp?.version ?? null, consumedAt: new Date().toISOString(), totalCost: round4(totalCost), movements },
      },
    });
  }

  /** Release a reservation when an item/order is cancelled BEFORE consumption. Consumed items are never auto-restored. */
  async releaseReservation(tx: any, actorUserId: string | null, item: any, orderNumber: string): Promise<void> {
    if (item.inventoryState !== 'RESERVED') return;
    const snapshot = Array.isArray(item.reservationSnapshot) ? (item.reservationSnapshot as any[]) : [];
    for (const s of snapshot) {
      await this.ledger.post(tx, {
        organizationId: item.organizationId,
        outletId: item.outletId,
        locationId: s.locationId,
        inventoryItemId: s.inventoryItemId,
        movementType: 'RESERVATION_RELEASE',
        quantity: 0,
        reservedDelta: -Number(s.quantity),
        sourceType: 'ORDER_ITEM',
        sourceId: item.id,
        sourceLineId: s.inventoryItemId,
        referenceNo: orderNumber,
        reason: 'Reservation released on cancellation',
        createdByUserId: actorUserId,
      });
    }
    await tx.orderItem.update({ where: { id: item.id }, data: { inventoryState: 'RELEASED' } });
  }

  // ───────────────────────────── order aggregation ─────────────────────────────

  /** Derive the order-level status from its items (never regresses) and record a status event. */
  async recomputeOrder(tx: any, orderId: string, actorUserId: string | null, events: OutletEvent[] = []): Promise<void> {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: { select: { status: true } } } });
    if (!order) return;
    if (!['CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED'].includes(order.status)) return;
    const active = (order.items as { status: string }[]).filter((i) => i.status !== 'CANCELLED');
    if (active.length === 0) return;
    let next: OrderStatus = order.status;
    if (active.every((i) => i.status === 'SERVED')) next = 'SERVED';
    else if (active.every((i) => i.status === 'READY' || i.status === 'SERVED')) next = 'READY';
    else if (active.some((i) => ['IN_PROGRESS', 'READY', 'SERVED'].includes(i.status))) next = 'IN_PROGRESS';
    next = next === 'READY' && active.some((i) => i.status === 'SERVED') && active.every((i) => i.status === 'SERVED') ? 'SERVED' : next;
    if (STATUS_RANK[next] <= STATUS_RANK[order.status]) return;
    const now = new Date();
    const data: Record<string, unknown> = { status: next };
    if (next === 'READY') data.readyAt = now;
    if (next === 'SERVED') data.servedAt = now;
    await tx.order.update({ where: { id: order.id }, data });
    await tx.orderStatusEvent.create({
      data: { organizationId: order.organizationId, outletId: order.outletId, orderId: order.id, fromStatus: order.status, toStatus: next, changedByUserId: actorUserId, reason: 'Derived from item progress' },
    });
    events.push({ outletId: order.outletId, event: 'order.updated', payload: { orderId: order.id, orderNumber: order.orderNumber, status: next, outletId: order.outletId } });
  }

  /** Used inside a transaction by kitchen service to push derived changes after item edits. */
  static readonly ranks = { STATUS_RANK, ITEM_RANK };

  // keeps the injected Prisma reference used by consumers that call helpers on the same context
  get db(): PrismaService {
    return this.prisma;
  }
}
