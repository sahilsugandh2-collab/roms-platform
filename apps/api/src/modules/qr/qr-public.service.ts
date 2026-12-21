import { Injectable } from '@nestjs/common';
import { qrOrderSchema } from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { OrdersService } from '../orders/orders.service';
import { MenuService } from '../menu/menu.service';
import { badRequest, notFound, tooManyRequests } from '../../common/errors';
import { parse } from '../../common/zod';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,80}$/;

export function publicOrderView(order: any) {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    channel: order.channel,
    createdAt: order.createdAt,
    confirmedAt: order.confirmedAt ?? null,
    readyAt: order.readyAt ?? null,
    servedAt: order.servedAt ?? null,
    completedAt: order.completedAt ?? null,
    cancelledAt: order.cancelledAt ?? null,
    subtotal: Number(order.subtotal),
    discountTotal: Number(order.discountTotal),
    taxTotal: Number(order.taxTotal),
    roundOff: Number(order.roundOff),
    grandTotal: Number(order.grandTotal),
    paidTotal: Number(order.paidTotal),
    refundTotal: Number(order.refundTotal),
    orderNote: order.orderNote ?? null,
    tableName: order.tableName ?? null,
    items: (order.items ?? []).map((i: any) => ({
      id: i.id,
      name: i.itemName,
      quantity: i.quantity,
      unitPrice: Number(i.unitPrice),
      lineTotal: Number(i.lineTotal),
      status: i.status,
      instructions: i.instructions ?? null,
      modifiers: (i.modifiers ?? []).map((m: any) => m.optionName),
    })),
  };
}

/** Guest-facing table QR ordering. Never exposes staff, costing, recipe or internal management data. */
@Injectable()
export class QrPublicService {
  private readonly orderHits = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly menu: MenuService,
  ) {}

  private async resolveToken(token: string) {
    if (!token || !TOKEN_PATTERN.test(token)) notFound('This QR code is not valid', 'QR_INVALID');
    const record = await this.prisma.qrTableToken.findUnique({
      where: { token },
      include: { table: true, outlet: true },
    });
    const now = new Date();
    if (!record || !record.isActive || record.revokedAt || (record.expiresAt && record.expiresAt <= now)) {
      notFound('This QR code is no longer active. Please ask our staff for assistance.', 'QR_UNAVAILABLE');
    }
    if (!record.outlet.isActive) notFound('This outlet is not accepting orders right now.', 'OUTLET_UNAVAILABLE');
    if (record.table.status === 'INACTIVE') notFound('This table is not available for ordering. Please ask our staff for assistance.', 'TABLE_UNAVAILABLE');
    return record;
  }

  private publicOutlet(outlet: any) {
    const settings = (outlet.settings ?? {}) as Record<string, any>;
    return {
      name: outlet.name,
      address: [outlet.address, outlet.city, outlet.state, outlet.pincode].filter(Boolean).join(', '),
      phone: outlet.phone ?? null,
      timezone: outlet.timezone,
      currency: 'INR',
      orderingEnabled: settings.enableQrOrdering !== false,
      onlinePaymentEnabled: false, // No payment gateway is integrated; QR orders are settled at the counter.
      paymentNote: settings.qrPaymentNote ?? 'Please pay at the counter or ask your server for assistance.',
    };
  }

  async session(token: string) {
    const record = await this.resolveToken(token);
    const menu = await this.menu.publicMenuForOutlet(record.outletId, record.organizationId);
    return {
      outlet: this.publicOutlet(record.outlet),
      table: { name: record.table.name, section: record.table.section, seats: record.table.seats },
      menu,
      taxNote: 'Prices are exclusive of applicable taxes unless stated otherwise. Taxes are shown at checkout.',
    };
  }

  /** Sliding-window limit to keep anonymous QR ordering from being abused. */
  private consumeRate(key: string, limit: number, windowMs: number) {
    const now = Date.now();
    const hits = (this.orderHits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (hits.length >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000));
      tooManyRequests('Too many order attempts from this table. Please wait a moment and try again.', 'RATE_LIMITED');
    }
    hits.push(now);
    this.orderHits.set(key, hits);
    if (this.orderHits.size > 5000) {
      for (const [k, v] of this.orderHits) if (!v.some((t) => now - t < windowMs)) this.orderHits.delete(k);
    }
  }

  async placeOrder(token: string, body: unknown, ip: string) {
    const dto = parse(qrOrderSchema, body);
    const record = await this.resolveToken(token);
    const settings = (record.outlet.settings ?? {}) as Record<string, any>;
    if (settings.enableQrOrdering === false) badRequest('Online table ordering is currently switched off at this outlet. Please order with our staff.', 'QR_ORDERING_DISABLED');
    this.consumeRate(`${record.id}:${ip}`, 8, 10 * 60 * 1000);
    this.consumeRate(`${record.id}`, 40, 10 * 60 * 1000);

    const order = await this.orders.createOrder(
      { userId: null, organizationId: record.organizationId },
      {
        outletId: record.outletId,
        channel: 'QR',
        tableId: record.tableId,
        qrTokenId: record.id,
        customerName: dto.customerName,
        customerPhone: dto.customerPhone,
        guestCount: dto.guestCount ?? null,
        orderNote: dto.orderNote ?? null,
        items: dto.items.map((i) => ({ menuItemId: i.menuItemId, quantity: i.quantity, modifierOptionIds: i.modifierOptionIds ?? [], instructions: i.instructions ?? null })),
        idempotencyKey: dto.idempotencyKey ? `qr:${record.id}:${dto.idempotencyKey}` : null,
        autoConfirm: false,
      },
    );
    return publicOrderView(order);
  }

  async trackOrder(token: string, orderId: string, phone: string) {
    const record = await this.resolveToken(token);
    const cleanPhone = String(phone ?? '').trim();
    if (!cleanPhone) badRequest('Enter the phone number used while ordering', 'PHONE_REQUIRED');
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, organizationId: record.organizationId, outletId: record.outletId, qrTokenId: record.id, customerPhone: cleanPhone },
      include: { items: { include: { modifiers: true }, orderBy: { createdAt: 'asc' } } },
    });
    if (!order) notFound('We could not find an order matching that reference and phone number.', 'ORDER_NOT_FOUND');
    return publicOrderView(order);
  }
}
