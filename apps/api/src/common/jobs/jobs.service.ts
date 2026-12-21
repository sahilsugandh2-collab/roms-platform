import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EventsGateway } from '../events/events.gateway';
import { dateKeyInTz, dateOnly } from '../dates';

/**
 * Lightweight in-process scheduler for background operational jobs.
 * Runs every minute; safe to run in multiple API replicas because all writes are
 * idempotent (unique constraints / notification de-duplication).
 * When REDIS_URL is configured this can be swapped for a BullMQ worker without
 * changing the job methods.
 */
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('JobsService');
  private timer?: NodeJS.Timeout;
  private initial?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly events: EventsGateway,
  ) {}

  onModuleInit(): void {
    if (process.env.DISABLE_JOBS === 'true') return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref?.();
    this.initial = setTimeout(() => void this.tick(), 4_000);
    this.initial.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.initial) clearTimeout(this.initial);
  }

  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.runSafely('recurring checklists', () => this.ensureChecklistRuns(now));
      await this.runSafely('delayed orders', () => this.alertDelayedOrders(now));
      await this.runSafely('overdue tasks', () => this.notifyOverdueTasks(now));
      await this.runSafely('low stock', () => this.scanLowStock(now));
    } finally {
      this.running = false;
    }
  }

  private async runSafely(name: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.error(`Job "${name}" failed: ${(err as Error).message}`);
    }
  }

  // ── Recurring quality inspections ─────────────────────────────────────────
  async ensureChecklistRuns(now = new Date()): Promise<number> {
    const templates = await this.prisma.checklistTemplate.findMany({
      where: { isActive: true, frequency: { not: 'ADHOC' } },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    let created = 0;
    for (const tpl of templates) {
      const outlets = await this.prisma.outlet.findMany({
        where: { organizationId: tpl.organizationId, isActive: true, ...(tpl.outletId ? { id: tpl.outletId } : {}) },
        select: { id: true, name: true, timezone: true },
      });
      for (const outlet of outlets) {
        const todayKey = dateKeyInTz(now, outlet.timezone || 'Asia/Kolkata');
        const local = new Date(`${todayKey}T00:00:00Z`);
        const dow = local.getUTCDay();
        if (tpl.frequency === 'WEEKLY' && dow !== 1) continue;
        if (tpl.frequency === 'MONTHLY' && local.getUTCDate() !== 1) continue;
        const runDate = dateOnly(local);
        const existing = await this.prisma.checklistRun.findUnique({
          where: { templateId_outletId_runDate: { templateId: tpl.id, outletId: outlet.id, runDate } },
          select: { id: true },
        });
        if (existing) continue;
        try {
          const run = await this.prisma.checklistRun.create({
            data: {
              organizationId: tpl.organizationId,
              outletId: outlet.id,
              templateId: tpl.id,
              runDate,
              status: 'PENDING',
              items: { create: tpl.items.map((ti) => ({ templateItemId: ti.id, label: ti.label })) },
            },
          });
          created += 1;
          await this.notifications.notifyByPermission(tpl.organizationId, outlet.id, 'quality:manage', {
            type: 'QUALITY_INSPECTION_DUE',
            title: 'Inspection due today',
            body: `${tpl.title} (${outlet.name}) is scheduled for today.`,
            link: `/quality?tab=runs&runId=${run.id}`,
            entityType: 'CHECKLIST_RUN',
            entityId: run.id,
            severity: 'INFO',
          });
        } catch (err) {
          // Unique constraint → another replica created it concurrently.
          if ((err as { code?: string }).code !== 'P2002') throw err;
        }
      }
    }
    return created;
  }

  // ── Delayed kitchen orders ────────────────────────────────────────────────
  async alertDelayedOrders(now = new Date()): Promise<number> {
    const since = new Date(now.getTime() - 15 * 60_000);
    const orders = await this.prisma.order.findMany({
      where: {
        status: { in: ['CONFIRMED', 'IN_PROGRESS'] },
        OR: [{ delayAlertedAt: null }, { delayAlertedAt: { lt: since } }],
      },
      include: { outlet: { select: { id: true, name: true, settings: true } } },
      take: 200,
    });
    let count = 0;
    for (const order of orders) {
      const settings = (order.outlet.settings || {}) as Record<string, any>;
      const threshold = Number(settings.delayedOrderMinutes ?? 20) || 20;
      if (now.getTime() - order.createdAt.getTime() < threshold * 60_000) continue;
      await this.prisma.order.update({ where: { id: order.id }, data: { delayAlertedAt: now } });
      count += 1;
      await this.notifications.notifyByPermission(
        order.organizationId,
        order.outletId,
        'kitchen:update',
        {
          type: 'ORDER_DELAYED',
          title: `Order ${order.orderNumber} is delayed`,
          body: `Order ${order.orderNumber} has been open for more than ${threshold} minutes.`,
          link: `/kds`,
          entityType: 'ORDER',
          entityId: order.id,
          severity: 'WARNING',
        },
      );
      this.events.emitToOutlet(order.outletId, 'order.delayed', { orderId: order.id, orderNumber: order.orderNumber, outletId: order.outletId });
    }
    return count;
  }

  // ── Overdue tasks ─────────────────────────────────────────────────────────
  async notifyOverdueTasks(now = new Date()): Promise<number> {
    const tasks = await this.prisma.task.findMany({
      where: {
        dueAt: { lt: now },
        overdueNotifiedAt: null,
        status: { in: ['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'REJECTED'] },
      },
      take: 200,
    });
    let count = 0;
    for (const task of tasks) {
      await this.prisma.task.update({ where: { id: task.id }, data: { overdueNotifiedAt: now } });
      const userIds = [task.assignedToUserId, task.createdByUserId].filter((x): x is string => !!x);
      await this.notifications.notifyUsers(userIds, task.organizationId, task.outletId, {
        type: 'TASK_OVERDUE',
        title: 'Task overdue',
        body: `"${task.title}" is past its due date.`,
        link: `/tasks?taskId=${task.id}`,
        entityType: 'TASK',
        entityId: task.id,
        severity: 'WARNING',
      });
      count += 1;
    }
    return count;
  }

  // ── Low stock alerts ──────────────────────────────────────────────────────
  async scanLowStock(now = new Date()): Promise<number> {
    const since = new Date(now.getTime() - 12 * 60 * 60_000);
    const items = await this.prisma.inventoryItem.findMany({
      where: { isActive: true, reorderLevel: { gt: 0 } },
      include: {
        baseUnit: { select: { code: true } },
        balances: {
          where: { outlet: { isActive: true } },
          include: { outlet: { select: { id: true, name: true } } },
        },
      },
    });
    let count = 0;
    for (const item of items) {
      const byOutlet = new Map<string, { name: string; available: number }>();
      for (const b of item.balances) {
        const cur = byOutlet.get(b.outletId) ?? { name: b.outlet.name, available: 0 };
        cur.available += Number(b.onHand) - Number(b.reserved);
        byOutlet.set(b.outletId, cur);
      }
      for (const [outletId, info] of byOutlet) {
        if (info.available >= Number(item.reorderLevel)) continue;
        const entityId = `${outletId}:${item.id}`;
        const recent = await this.prisma.notification.findFirst({
          where: { type: 'LOW_STOCK', entityType: 'STOCK', entityId, createdAt: { gte: since } },
          select: { id: true },
        });
        if (recent) continue;
        await this.notifications.notifyByPermission(item.organizationId, outletId, 'inventory:read', {
          type: 'LOW_STOCK',
          title: `Low stock: ${item.name}`,
          body: `${item.name} at ${info.name} is down to ${info.available.toFixed(2)} ${item.baseUnit.code} (reorder level ${Number(item.reorderLevel)} ${item.baseUnit.code}).`,
          link: `/inventory?tab=stock&itemId=${item.id}`,
          entityType: 'STOCK',
          entityId,
          severity: 'WARNING',
        });
        count += 1;
      }
    }
    return count;
  }
}
