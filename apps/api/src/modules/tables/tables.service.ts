import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { tableSchema, tableStatusSchema } from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { parse } from '../../common/zod';

export function qrBaseUrl(): string {
  return (process.env.PUBLIC_QR_BASE_URL || process.env.WEB_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');
}

/** Floor tables, their live status and secure QR ordering tokens. */
@Injectable()
export class TablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
  ) {}

  private activeTokenWhere(now = new Date()) {
    return { isActive: true, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
  }

  async list(ctx: AuthContext, query: Record<string, any>) {
    const scope = await this.authz.resolveOutletScope(ctx, 'tables:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = String(query.status);
    if (query.section) where.section = String(query.section);
    const tables = await this.prisma.restaurantTable.findMany({
      where,
      orderBy: [{ outletId: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        outlet: { select: { id: true, name: true, code: true } },
        qrTokens: { where: this.activeTokenWhere(), orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, token: true, createdAt: true, expiresAt: true } },
        orders: { where: { status: { in: ['NEW', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED'] } }, orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, orderNumber: true, status: true, grandTotal: true, createdAt: true } },
      },
    });
    return tables.map((t) => ({
      ...t,
      activeQrToken: t.qrTokens[0] ? { ...t.qrTokens[0], qrUrl: `${qrBaseUrl()}/qr/${t.qrTokens[0].token}` } : null,
    }));
  }

  async create(ctx: AuthContext, body: unknown) {
    const dto = parse(tableSchema, body);
    const outletId = String((body as any)?.outletId ?? '');
    if (!outletId) badRequest('outletId is required', 'OUTLET_REQUIRED');
    this.authz.requirePermission(ctx, 'tables:manage', outletId);
    await this.authz.requireOutletExists(ctx, outletId, 'tables:manage');
    const dup = await this.prisma.restaurantTable.findFirst({ where: { outletId, name: dto.name }, select: { id: true } });
    if (dup) conflict(`A table named "${dto.name}" already exists at this outlet`, 'TABLE_EXISTS');
    const table = await this.prisma.restaurantTable.create({
      data: { organizationId: ctx.organizationId, outletId, name: dto.name, section: dto.section ?? null, seats: dto.seats, status: dto.status, sortOrder: dto.sortOrder },
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId, userId: ctx.userId, action: 'table.created', entityType: 'TABLE', entityId: table.id, after: { name: table.name, section: table.section, seats: table.seats } });
    return table;
  }

  private async load(ctx: AuthContext, id: string) {
    const table = await this.prisma.restaurantTable.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!table) notFound('Table not found');
    return table;
  }

  async update(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(tableSchema, body);
    const table = await this.load(ctx, id);
    this.authz.requirePermission(ctx, 'tables:manage', table.outletId);
    if (dto.name !== table.name) {
      const dup = await this.prisma.restaurantTable.findFirst({ where: { outletId: table.outletId, name: dto.name, id: { not: id } }, select: { id: true } });
      if (dup) conflict(`A table named "${dto.name}" already exists at this outlet`, 'TABLE_EXISTS');
    }
    const updated = await this.prisma.restaurantTable.update({
      where: { id },
      data: { name: dto.name, section: dto.section ?? null, seats: dto.seats, sortOrder: dto.sortOrder, ...(dto.status ? { status: dto.status } : {}) },
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: table.outletId, userId: ctx.userId, action: 'table.updated', entityType: 'TABLE', entityId: id, before: { name: table.name, seats: table.seats, status: table.status }, after: { name: updated.name, seats: updated.seats, status: updated.status } });
    return updated;
  }

  async setStatus(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(tableStatusSchema, body);
    const table = await this.load(ctx, id);
    this.authz.requireAnyPermission(ctx, ['tables:manage', 'orders:serve', 'orders:manage'], table.outletId);
    const updated = await this.prisma.restaurantTable.update({ where: { id }, data: { status: dto.status } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: table.outletId, userId: ctx.userId, action: 'table.status_changed', entityType: 'TABLE', entityId: id, before: { status: table.status }, after: { status: dto.status } });
    return updated;
  }

  async remove(ctx: AuthContext, id: string) {
    const table = await this.load(ctx, id);
    this.authz.requirePermission(ctx, 'tables:manage', table.outletId);
    const orders = await this.prisma.order.count({ where: { tableId: id } });
    if (orders > 0) conflict('This table is linked to historical orders. Set its status to INACTIVE instead of deleting it.', 'TABLE_IN_USE');
    await this.prisma.restaurantTable.delete({ where: { id } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: table.outletId, userId: ctx.userId, action: 'table.deleted', entityType: 'TABLE', entityId: id, before: { name: table.name } });
    return { success: true };
  }

  // ───────────────────────────── QR tokens ─────────────────────────────

  private shapeToken(t: any) {
    return {
      id: t.id,
      tableId: t.tableId,
      outletId: t.outletId,
      token: t.token,
      isActive: t.isActive,
      expiresAt: t.expiresAt,
      revokedAt: t.revokedAt,
      createdAt: t.createdAt,
      qrUrl: `${qrBaseUrl()}/qr/${t.token}`,
    };
  }

  async listQrTokens(ctx: AuthContext, tableId: string) {
    const table = await this.load(ctx, tableId);
    this.authz.requirePermission(ctx, 'tables:read', table.outletId);
    const tokens = await this.prisma.qrTableToken.findMany({ where: { tableId, organizationId: ctx.organizationId }, orderBy: { createdAt: 'desc' } });
    return tokens.map((t) => this.shapeToken(t));
  }

  async generateQrToken(ctx: AuthContext, tableId: string, body: { expiresInHours?: number; revokeExisting?: boolean } = {}) {
    const table = await this.load(ctx, tableId);
    this.authz.requirePermission(ctx, 'qr:manage', table.outletId);
    if (table.status === 'INACTIVE') badRequest('Activate the table before generating a QR code', 'TABLE_INACTIVE');
    let expiresAt: Date | null = null;
    if (body?.expiresInHours !== undefined && body?.expiresInHours !== null) {
      const hours = Number(body.expiresInHours);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365) badRequest('expiresInHours must be between 1 and 8760', 'INVALID_EXPIRY');
      expiresAt = new Date(Date.now() + hours * 3600 * 1000);
    }
    const token = randomBytes(24).toString('base64url');
    const created = await this.prisma.$transaction(async (tx) => {
      if (body?.revokeExisting) {
        await tx.qrTableToken.updateMany({ where: { tableId, isActive: true, revokedAt: null }, data: { isActive: false, revokedAt: new Date() } });
      }
      const t = await tx.qrTableToken.create({ data: { organizationId: ctx.organizationId, outletId: table.outletId, tableId, token, expiresAt } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: table.outletId, userId: ctx.userId, action: 'qr_token.generated', entityType: 'QR_TOKEN', entityId: t.id, after: { tableId, tableName: table.name, expiresAt } }, tx);
      return t;
    });
    return this.shapeToken(created);
  }

  async revokeQrToken(ctx: AuthContext, tokenId: string) {
    const token = await this.prisma.qrTableToken.findFirst({ where: { id: tokenId, organizationId: ctx.organizationId } });
    if (!token) notFound('QR token not found');
    this.authz.requirePermission(ctx, 'qr:manage', token.outletId);
    if (!token.isActive) return this.shapeToken(token);
    const updated = await this.prisma.qrTableToken.update({ where: { id: tokenId }, data: { isActive: false, revokedAt: new Date() } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: token.outletId, userId: ctx.userId, action: 'qr_token.revoked', entityType: 'QR_TOKEN', entityId: tokenId, after: { tableId: token.tableId } });
    return this.shapeToken(updated);
  }

  async renderQrImage(ctx: AuthContext, tokenId: string, format: string): Promise<{ contentType: string; body: string | Buffer; fileName: string }> {
    const token = await this.prisma.qrTableToken.findFirst({ where: { id: tokenId, organizationId: ctx.organizationId } });
    if (!token) notFound('QR token not found');
    this.authz.requirePermission(ctx, 'tables:read', token.outletId);
    const url = `${qrBaseUrl()}/qr/${token.token}`;
    if (format === 'png') {
      const buf = await QRCode.toBuffer(url, { type: 'png', width: 640, margin: 2, errorCorrectionLevel: 'M' });
      return { contentType: 'image/png', body: buf, fileName: `qr-${token.id}.png` };
    }
    const svg = await QRCode.toString(url, { type: 'svg', margin: 2, width: 480, errorCorrectionLevel: 'M' });
    return { contentType: 'image/svg+xml', body: svg, fileName: `qr-${token.id}.svg` };
  }
}
