import { Injectable } from '@nestjs/common';
import { OrderItemStatus } from '@roms/shared-types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { conflict, forbidden, notFound } from '../../common/errors';
import { OrderWorkflowService, OutletEvent } from '../orders/workflow.service';

const KITCHEN_TICKET_INCLUDE = {
  station: { select: { id: true, name: true, code: true } },
  order: { select: { id: true, orderNumber: true, tableName: true, channel: true, status: true, orderNote: true, customerName: true, createdAt: true } },
  items: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      orderItem: {
        select: {
          id: true,
          itemName: true,
          quantity: true,
          instructions: true,
          status: true,
          modifiers: { select: { id: true, groupName: true, optionName: true } },
        },
      },
    },
  },
};

@Injectable()
export class KitchenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
    private readonly workflow: OrderWorkflowService,
  ) {}

  /** Chefs are scoped to the station on their employee profile unless they can manage kitchens. */
  private assertStationScope(ctx: AuthContext, outletId: string, stationId: string): void {
    const empStation = ctx.employee?.stationId;
    if (empStation && empStation !== stationId && !this.authz.hasPermission(ctx, 'kitchen:manage', outletId)) {
      forbidden('This ticket belongs to another kitchen station', 'STATION_FORBIDDEN');
    }
  }

  private async findTicket(ctx: AuthContext, ticketId: string, permission: string) {
    const ticket = await this.prisma.kitchenTicket.findFirst({ where: { id: ticketId, organizationId: ctx.organizationId } });
    if (!ticket) notFound('Kitchen ticket not found');
    this.authz.requirePermission(ctx, permission, ticket.outletId);
    this.assertStationScope(ctx, ticket.outletId, ticket.stationId);
    return ticket;
  }

  async getTicket(ctx: AuthContext, ticketId: string) {
    await this.findTicket(ctx, ticketId, 'kitchen:read');
    return this.prisma.kitchenTicket.findUniqueOrThrow({ where: { id: ticketId }, include: KITCHEN_TICKET_INCLUDE });
  }

  async list(ctx: AuthContext, query: Record<string, any>) {
    const scope = await this.authz.resolveOutletScope(ctx, 'kitchen:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    const empStation = ctx.employee?.stationId ?? null;
    const canManageAll = scope.outletIds.some((id) => this.authz.hasPermission(ctx, 'kitchen:manage', id));
    if (query.stationId) {
      if (empStation && query.stationId !== empStation && !this.authz.hasPermission(ctx, 'kitchen:manage', String(query.stationId))) {
        forbidden('This ticket belongs to another kitchen station', 'STATION_FORBIDDEN');
      }
      where.stationId = String(query.stationId);
    } else if (empStation && !canManageAll) {
      where.stationId = empStation;
    }
    if (query.status) where.status = { in: String(query.status).split(',').map((s) => s.trim()).filter(Boolean) };
    else if (query.includeCompleted !== 'true') where.status = { in: ['PENDING', 'IN_PROGRESS', 'PARTIALLY_READY'] };

    const tickets = await this.prisma.kitchenTicket.findMany({ where, include: KITCHEN_TICKET_INCLUDE, orderBy: { createdAt: 'asc' }, take: 200 });
    const stations = await this.prisma.kitchenStation.findMany({
      where: { outletId: { in: scope.outletIds }, isActive: true, ...(empStation && !canManageAll ? { id: empStation } : {}) },
      select: { id: true, name: true, code: true, outletId: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const countGroups = await this.prisma.kitchenTicket.groupBy({
      by: ['status'],
      where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, ...(where.stationId ? { stationId: where.stationId } : {}), ...(query.stationId ? { stationId: String(query.stationId) } : empStation && !canManageAll ? { stationId: empStation } : {}) },
      _count: { _all: true },
    });
    const counts: Record<string, number> = { PENDING: 0, IN_PROGRESS: 0, PARTIALLY_READY: 0, READY: 0, CANCELLED: 0 };
    for (const g of countGroups) counts[g.status] = g._count._all;
    return { data: tickets, meta: { stations, counts } };
  }

  private async runAction(ctx: AuthContext, ticketId: string, mutate: (tx: any, ticket: any, events: OutletEvent[]) => Promise<void>, auditAction: string, auditAfter: Record<string, unknown> = {}) {
    const events: OutletEvent[] = [];
    await this.prisma.$transaction(async (tx) => {
      const ticket = await tx.kitchenTicket.findFirst({ where: { id: ticketId, organizationId: ctx.organizationId }, include: { items: true, order: true } });
      if (!ticket) notFound('Kitchen ticket not found');
      this.authz.requirePermission(ctx, 'kitchen:update', ticket.outletId);
      this.assertStationScope(ctx, ticket.outletId, ticket.stationId);
      if (ticket.status === 'READY' || ticket.status === 'CANCELLED') conflict(`Ticket is already ${ticket.status.toLowerCase()}`, 'TICKET_CLOSED');
      const order = await tx.order.findUnique({ where: { id: ticket.orderId }, select: { status: true } });
      if (!order || order.status === 'CANCELLED' || order.status === 'COMPLETED') conflict('This order is closed', 'ORDER_LOCKED');
      await mutate(tx, ticket, events);
      await this.workflow.recomputeOrder(tx, ticket.orderId, ctx.userId, events);
      await this.audit.log({ organizationId: ctx.organizationId, outletId: ticket.outletId, userId: ctx.userId, action: auditAction, entityType: 'KITCHEN_TICKET', entityId: ticket.id, after: auditAfter }, tx);
      events.push({ outletId: ticket.outletId, event: 'kitchen.ticket.updated', payload: { ticketId: ticket.id, orderId: ticket.orderId, outletId: ticket.outletId } });
    });
    this.workflow.flush(events);
    return this.prisma.kitchenTicket.findUniqueOrThrow({ where: { id: ticketId }, include: KITCHEN_TICKET_INCLUDE });
  }

  async accept(ctx: AuthContext, ticketId: string) {
    return this.runAction(
      ctx,
      ticketId,
      async (tx, ticket, events) => {
        for (const ti of ticket.items as any[]) {
          if (ti.status === 'PENDING') await this.workflow.setTicketItemStatus(tx, ctx.userId, ti.id, 'ACCEPTED', events);
        }
      },
      'kitchen.ticket_accepted',
    );
  }

  async start(ctx: AuthContext, ticketId: string) {
    return this.runAction(
      ctx,
      ticketId,
      async (tx, ticket, events) => {
        const items = ticket.items as any[];
        if (items.some((i) => i.status === 'PENDING')) conflict('Accept the ticket before starting preparation', 'TICKET_NOT_ACCEPTED');
        for (const ti of items) {
          if (ti.status === 'ACCEPTED') await this.workflow.setTicketItemStatus(tx, ctx.userId, ti.id, 'IN_PROGRESS', events);
        }
      },
      'kitchen.ticket_started',
    );
  }

  async ready(ctx: AuthContext, ticketId: string) {
    return this.runAction(
      ctx,
      ticketId,
      async (tx, ticket, events) => {
        const items = (ticket.items as any[]).filter((i) => i.status !== 'CANCELLED');
        if (items.length === 0) conflict('Ticket has no active items', 'TICKET_EMPTY');
        if (items.some((i) => i.status === 'PENDING' || i.status === 'ACCEPTED')) conflict('Start all items before marking the ticket ready', 'TICKET_NOT_STARTED');
        for (const ti of items) {
          if (ti.status === 'IN_PROGRESS') await this.workflow.setTicketItemStatus(tx, ctx.userId, ti.id, 'READY', events);
        }
      },
      'kitchen.ticket_ready',
    );
  }

  async readyItem(ctx: AuthContext, ticketItemId: string) {
    const events: OutletEvent[] = [];
    const ticketId = await this.prisma.$transaction(async (tx) => {
      const ti = await tx.kitchenTicketItem.findUnique({ where: { id: ticketItemId }, include: { ticket: true } });
      if (!ti) notFound('Kitchen ticket item not found');
      this.authz.requirePermission(ctx, 'kitchen:update', ti.ticket.outletId);
      this.assertStationScope(ctx, ti.ticket.outletId, ti.ticket.stationId);
      const order = await tx.order.findUnique({ where: { id: ti.ticket.orderId }, select: { status: true } });
      if (!order || order.status === 'CANCELLED' || order.status === 'COMPLETED') conflict('This order is closed', 'ORDER_LOCKED');
      if (ti.status === 'READY') return ti.ticketId as string;
      if (ti.status !== 'IN_PROGRESS') conflict('Item must be in progress before it can be marked ready', 'INVALID_ITEM_TRANSITION');
      await this.workflow.setTicketItemStatus(tx, ctx.userId, ti.id, 'READY' as OrderItemStatus, events);
      await this.workflow.recomputeOrder(tx, ti.ticket.orderId, ctx.userId, events);
      await this.audit.log({ organizationId: ctx.organizationId, outletId: ti.ticket.outletId, userId: ctx.userId, action: 'kitchen.item_ready', entityType: 'KITCHEN_TICKET_ITEM', entityId: ti.id }, tx);
      events.push({ outletId: ti.ticket.outletId, event: 'kitchen.ticket.updated', payload: { ticketId: ti.ticketId, orderId: ti.ticket.orderId, outletId: ti.ticket.outletId } });
      return ti.ticketId as string;
    });
    this.workflow.flush(events);
    return this.prisma.kitchenTicket.findUniqueOrThrow({ where: { id: ticketId }, include: KITCHEN_TICKET_INCLUDE });
  }
}
