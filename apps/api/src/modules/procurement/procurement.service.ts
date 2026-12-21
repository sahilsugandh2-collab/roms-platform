import { Injectable } from '@nestjs/common';
import {
  goodsReceiptSchema,
  purchaseOrderSchema,
  purchaseRequestDecisionSchema,
  purchaseRequestSchema,
  supplierInvoiceSchema,
  supplierItemSchema,
  supplierPaymentSchema,
  supplierSchema,
} from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService, getPagination, pageMeta } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { NotificationsService } from '../../common/notifications/notifications.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { round2, round4, dateRangeFilter } from '../../common/dates';
import { docNumber, nextSequence } from '../../common/sequence';
import { convertQuantity, costPerBaseUnit as costPerBase } from '../../common/units';
import { StockLedgerService } from '../inventory/stock-ledger.service';

@Injectable()
export class ProcurementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
    private readonly ledger: StockLedgerService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────────── suppliers ─────────────────────────────

  async listSuppliers(ctx: AuthContext, query: Record<string, any> = {}) {
    this.authz.requirePermission(ctx, 'suppliers:read');
    const where: any = { organizationId: ctx.organizationId };
    if (query.isActive === 'true') where.isActive = true;
    if (query.isActive === 'false') where.isActive = false;
    const search = String(query.search ?? '').trim();
    if (search) where.OR = [{ name: { contains: search, mode: 'insensitive' } }, { contactPerson: { contains: search, mode: 'insensitive' } }, { phone: { contains: search, mode: 'insensitive' } }];
    const suppliers = await this.prisma.supplier.findMany({
      where,
      orderBy: { name: 'asc' },
      include: { items: { include: { inventoryItem: { select: { id: true, sku: true, name: true, baseUnit: { select: { code: true } } } } } }, _count: { select: { purchaseOrders: true } } },
    });
    return suppliers.map((s) => ({ ...s, items: s.items.map((i) => ({ ...i, lastPurchasePrice: i.lastPurchasePrice !== null ? Number(i.lastPurchasePrice) : null })) }));
  }

  async createSupplier(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'suppliers:manage');
    const dto = parse(supplierSchema, body);
    const dup = await this.prisma.supplier.findFirst({ where: { organizationId: ctx.organizationId, name: dto.name }, select: { id: true } });
    if (dup) conflict(`A supplier named "${dto.name}" already exists`, 'SUPPLIER_EXISTS');
    const created = await this.prisma.supplier.create({
      data: { organizationId: ctx.organizationId, name: dto.name, contactPerson: dto.contactPerson ?? null, phone: dto.phone ?? null, email: dto.email || null, address: dto.address ?? null, gstin: dto.gstin ?? null, paymentTermsDays: dto.paymentTermsDays, notes: dto.notes ?? null, isActive: dto.isActive },
    });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'supplier.created', entityType: 'SUPPLIER', entityId: created.id, after: { name: created.name } });
    return created;
  }

  async updateSupplier(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'suppliers:manage');
    const existing = await this.prisma.supplier.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Supplier not found');
    const merged = {
      name: existing.name, contactPerson: existing.contactPerson, phone: existing.phone, email: existing.email, address: existing.address, gstin: existing.gstin,
      paymentTermsDays: existing.paymentTermsDays, notes: existing.notes, isActive: existing.isActive, ...(body as object),
    };
    const dto = parse(supplierSchema, merged);
    if (dto.name !== existing.name) {
      const dup = await this.prisma.supplier.findFirst({ where: { organizationId: ctx.organizationId, name: dto.name, id: { not: id } }, select: { id: true } });
      if (dup) conflict(`A supplier named "${dto.name}" already exists`, 'SUPPLIER_EXISTS');
    }
    const updated = await this.prisma.supplier.update({
      where: { id },
      data: { name: dto.name, contactPerson: dto.contactPerson ?? null, phone: dto.phone ?? null, email: dto.email || null, address: dto.address ?? null, gstin: dto.gstin ?? null, paymentTermsDays: dto.paymentTermsDays, notes: dto.notes ?? null, isActive: dto.isActive },
    });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'supplier.updated', entityType: 'SUPPLIER', entityId: id, before: { name: existing.name, isActive: existing.isActive }, after: { name: updated.name, isActive: updated.isActive } });
    return updated;
  }

  /** Link an inventory item to a supplier (upsert). */
  async upsertSupplierItem(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'suppliers:manage');
    const dto = parse(supplierItemSchema, body);
    const [supplier, item] = await Promise.all([
      this.prisma.supplier.findFirst({ where: { id: dto.supplierId, organizationId: ctx.organizationId }, select: { id: true } }),
      this.prisma.inventoryItem.findFirst({ where: { id: dto.inventoryItemId, organizationId: ctx.organizationId }, select: { id: true } }),
    ]);
    if (!supplier) badRequest('Supplier not found', 'SUPPLIER_NOT_FOUND');
    if (!item) badRequest('Inventory item not found', 'INVENTORY_ITEM_NOT_FOUND');
    const saved = await this.prisma.supplierItem.upsert({
      where: { supplierId_inventoryItemId: { supplierId: dto.supplierId, inventoryItemId: dto.inventoryItemId } },
      create: { supplierId: dto.supplierId, inventoryItemId: dto.inventoryItemId, supplierSku: dto.supplierSku ?? null, lastPurchasePrice: dto.lastPurchasePrice ?? null, leadTimeDays: dto.leadTimeDays ?? null, isPreferred: dto.isPreferred },
      update: { supplierSku: dto.supplierSku ?? null, lastPurchasePrice: dto.lastPurchasePrice ?? null, leadTimeDays: dto.leadTimeDays ?? null, isPreferred: dto.isPreferred },
    });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'supplier_item.saved', entityType: 'SUPPLIER_ITEM', entityId: saved.id, after: { supplierId: dto.supplierId, inventoryItemId: dto.inventoryItemId, isPreferred: dto.isPreferred } });
    return { ...saved, lastPurchasePrice: saved.lastPurchasePrice !== null ? Number(saved.lastPurchasePrice) : null };
  }

  // ───────────────────────────── purchase requests ─────────────────────────────

  async listRequests(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'procurement:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = String(query.status);
    const rows = await this.prisma.purchaseRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        outlet: { select: { id: true, name: true, code: true } },
        lines: { include: { inventoryItem: { select: { id: true, name: true, sku: true } }, unit: { select: { code: true, name: true } } } },
        _count: { select: { purchaseOrders: true } },
      },
    });
    const userIds = Array.from(new Set(rows.flatMap((r) => [r.requestedByUserId, r.approvedByUserId]).filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } });
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map((r) => ({
      ...r,
      totalEstimated: Number(r.totalEstimated),
      requestedByName: names.get(r.requestedByUserId) ?? null,
      approvedByName: r.approvedByUserId ? names.get(r.approvedByUserId) ?? null : null,
      lines: r.lines.map((l) => ({ ...l, quantity: Number(l.quantity), estimatedUnitPrice: Number(l.estimatedUnitPrice), estimatedTotal: Number(l.estimatedTotal), itemName: l.inventoryItem.name, unitCode: l.unit.code })),
    }));
  }

  async createRequest(ctx: AuthContext, body: unknown) {
    const dto = parse(purchaseRequestSchema, body);
    this.authz.requirePermission(ctx, 'procurement:request', dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId, 'procurement:request');
    const itemIds = Array.from(new Set(dto.lines.map((l) => l.inventoryItemId)));
    const unitIds = Array.from(new Set(dto.lines.map((l) => l.unitId)));
    const [items, units] = await Promise.all([
      this.prisma.inventoryItem.findMany({ where: { id: { in: itemIds }, organizationId: ctx.organizationId }, select: { id: true } }),
      this.prisma.unitOfMeasure.findMany({ where: { id: { in: unitIds }, organizationId: ctx.organizationId }, select: { id: true } }),
    ]);
    if (items.length !== itemIds.length) badRequest('One of the selected inventory items does not exist', 'INVENTORY_ITEM_NOT_FOUND');
    if (units.length !== unitIds.length) badRequest('One of the selected units does not exist', 'UNIT_NOT_FOUND');
    const lines = dto.lines.map((l) => ({ ...l, quantity: round4(l.quantity), estimatedUnitPrice: round4(l.estimatedUnitPrice), estimatedTotal: round2(round4(l.quantity) * round4(l.estimatedUnitPrice)) }));
    const totalEstimated = round2(lines.reduce((a, l) => a + l.estimatedTotal, 0));

    const request = await this.prisma.$transaction(async (tx) => {
      const seq = await nextSequence(tx, ctx.organizationId, dto.outletId, 'PURCHASE_REQUEST');
      const req = await tx.purchaseRequest.create({
        data: {
          organizationId: ctx.organizationId,
          outletId: dto.outletId,
          requestNumber: docNumber('PR', seq, 4),
          requestedByUserId: ctx.userId,
          requiredByDate: dto.requiredByDate ? new Date(dto.requiredByDate) : null,
          notes: dto.notes ?? null,
          totalEstimated,
          lines: { create: lines.map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: l.quantity, unitId: l.unitId, estimatedUnitPrice: l.estimatedUnitPrice, estimatedTotal: l.estimatedTotal, notes: l.notes ?? null })) },
        },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'purchase_request.created', entityType: 'PURCHASE_REQUEST', entityId: req.id, after: { requestNumber: req.requestNumber, totalEstimated, lines: lines.length } }, tx);
      return req;
    });

    await this.notifications.notifyByPermission(
      ctx.organizationId,
      dto.outletId,
      'procurement:approve',
      {
        type: 'APPROVAL_REQUIRED',
        title: `Purchase request ${request.requestNumber} needs approval`,
        body: `Estimated value ${totalEstimated.toFixed(2)} across ${lines.length} line(s).`,
        link: '/procurement?tab=requests',
        entityType: 'PURCHASE_REQUEST',
        entityId: request.id,
        severity: 'INFO',
      },
      { excludeUserIds: [ctx.userId] },
    );
    return request;
  }

  async decideRequest(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(purchaseRequestDecisionSchema, body);
    const existing = await this.prisma.purchaseRequest.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Purchase request not found');
    this.authz.requirePermission(ctx, 'procurement:approve', existing.outletId);
    this.authz.assertNotRequester(ctx.userId, existing.requestedByUserId, 'approve or reject');
    const status = dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const updated = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.purchaseRequest.findUniqueOrThrow({ where: { id } });
      if (fresh.status !== 'PENDING_APPROVAL') conflict(`This request was already ${fresh.status.toLowerCase().replace(/_/g, ' ')}`, 'REQUEST_ALREADY_DECIDED');
      const row = await tx.purchaseRequest.update({ where: { id }, data: { status, approvedByUserId: ctx.userId, decidedAt: new Date(), decisionNote: dto.note ?? null } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: existing.outletId, userId: ctx.userId, action: dto.decision === 'APPROVE' ? 'purchase_request.approved' : 'purchase_request.rejected', entityType: 'PURCHASE_REQUEST', entityId: id, before: { status: 'PENDING_APPROVAL' }, after: { status }, reason: dto.note ?? null }, tx);
      return row;
    });
    await this.notifications.notifyUsers([existing.requestedByUserId], ctx.organizationId, existing.outletId, {
      type: 'APPROVAL_DECIDED',
      title: `Purchase request ${existing.requestNumber} ${status.toLowerCase()}`,
      body: dto.decision === 'APPROVE' ? 'Convert the approved request into a purchase order.' : `Rejected.${dto.note ? ' Note: ' + dto.note : ''}`,
      link: '/procurement?tab=requests',
      entityType: 'PURCHASE_REQUEST',
      entityId: id,
      severity: dto.decision === 'APPROVE' ? 'INFO' : 'WARNING',
    });
    return updated;
  }

  // ───────────────────────────── purchase orders ─────────────────────────────

  private async loadPO(id: string, organizationId: string) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, organizationId },
      include: {
        supplier: { select: { id: true, name: true, paymentTermsDays: true } },
        outlet: { select: { id: true, name: true, code: true } },
        purchaseRequest: { select: { id: true, requestNumber: true } },
        lines: { include: { inventoryItem: { select: { id: true, name: true, sku: true, baseUnitId: true } }, unit: { select: { id: true, code: true, name: true, kind: true, factorToBase: true } } } },
        receipts: { orderBy: { receivedAt: 'desc' }, select: { id: true, grnNumber: true, receivedAt: true, totalValue: true } },
      },
    });
    if (!po) notFound('Purchase order not found');
    return po;
  }

  private shapePO(po: any) {
    return {
      ...po,
      subtotal: Number(po.subtotal),
      taxTotal: Number(po.taxTotal),
      grandTotal: Number(po.grandTotal),
      lines: po.lines.map((l: any) => ({
        ...l,
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
        taxRate: Number(l.taxRate),
        lineTotal: Number(l.lineTotal),
        receivedQty: Number(l.receivedQty),
        pendingQty: round4(Number(l.quantity) - Number(l.receivedQty)),
        itemName: l.inventoryItem.name,
        unitCode: l.unit.code,
      })),
      receipts: (po.receipts ?? []).map((r: any) => ({ ...r, totalValue: Number(r.totalValue) })),
    };
  }

  async listOrders(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'procurement:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = { in: String(query.status).split(',').map((s) => s.trim()).filter(Boolean) };
    if (query.supplierId) where.supplierId = String(query.supplierId);
    const range = dateRangeFilter(query.from, query.to);
    if (range) where.issuedAt = range;
    const pos = await this.prisma.purchaseOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        supplier: { select: { id: true, name: true } },
        outlet: { select: { id: true, name: true, code: true } },
        purchaseRequest: { select: { id: true, requestNumber: true } },
        lines: { include: { inventoryItem: { select: { id: true, name: true, sku: true, baseUnitId: true } }, unit: { select: { id: true, code: true, name: true, kind: true, factorToBase: true } } } },
        receipts: { orderBy: { receivedAt: 'desc' }, select: { id: true, grnNumber: true, receivedAt: true, totalValue: true } },
      },
    });
    return pos.map((p) => this.shapePO(p));
  }

  async getOrder(ctx: AuthContext, id: string) {
    const po = await this.loadPO(id, ctx.organizationId);
    this.authz.requirePermission(ctx, 'procurement:read', po.outletId);
    return this.shapePO(po);
  }

  async createOrder(ctx: AuthContext, body: unknown) {
    const dto = parse(purchaseOrderSchema, body);
    this.authz.requirePermission(ctx, 'procurement:manage', dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId, 'procurement:manage');
    const [supplier, items, units] = await Promise.all([
      this.prisma.supplier.findFirst({ where: { id: dto.supplierId, organizationId: ctx.organizationId }, select: { id: true, name: true } }),
      this.prisma.inventoryItem.findMany({ where: { id: { in: Array.from(new Set(dto.lines.map((l) => l.inventoryItemId))) }, organizationId: ctx.organizationId }, select: { id: true } }),
      this.prisma.unitOfMeasure.findMany({ where: { id: { in: Array.from(new Set(dto.lines.map((l) => l.unitId))) }, organizationId: ctx.organizationId }, select: { id: true } }),
    ]);
    if (!supplier) badRequest('Supplier not found', 'SUPPLIER_NOT_FOUND');
    if (items.length !== new Set(dto.lines.map((l) => l.inventoryItemId)).size) badRequest('One of the selected inventory items does not exist', 'INVENTORY_ITEM_NOT_FOUND');
    if (units.length !== new Set(dto.lines.map((l) => l.unitId)).size) badRequest('One of the selected units does not exist', 'UNIT_NOT_FOUND');
    if (dto.purchaseRequestId) {
      const pr = await this.prisma.purchaseRequest.findFirst({ where: { id: dto.purchaseRequestId, organizationId: ctx.organizationId } });
      if (!pr) badRequest('Purchase request not found', 'PURCHASE_REQUEST_NOT_FOUND');
      if (pr.outletId !== dto.outletId) badRequest('The purchase request belongs to a different outlet', 'OUTLET_MISMATCH');
      if (pr.status !== 'APPROVED') badRequest(`Only approved purchase requests can be converted to a purchase order (current status: ${pr.status.toLowerCase().replace(/_/g, ' ')})`, 'REQUEST_NOT_APPROVED');
    }
    const lines = dto.lines.map((l) => {
      const lineTotal = round2(round4(l.quantity) * round4(l.unitPrice));
      return { ...l, quantity: round4(l.quantity), unitPrice: round4(l.unitPrice), taxRate: l.taxRate, lineTotal };
    });
    const subtotal = round2(lines.reduce((a, l) => a + l.lineTotal, 0));
    const taxTotal = round2(lines.reduce((a, l) => a + (l.lineTotal * l.taxRate) / 100, 0));
    const grandTotal = round2(subtotal + taxTotal);

    const po = await this.prisma.$transaction(async (tx) => {
      const seq = await nextSequence(tx, ctx.organizationId, dto.outletId, 'PURCHASE_ORDER');
      const created = await tx.purchaseOrder.create({
        data: {
          organizationId: ctx.organizationId,
          outletId: dto.outletId,
          poNumber: docNumber('PO', seq, 4),
          supplierId: dto.supplierId,
          purchaseRequestId: dto.purchaseRequestId ?? null,
          status: 'ISSUED',
          expectedDeliveryDate: dto.expectedDeliveryDate ? new Date(dto.expectedDeliveryDate) : null,
          notes: dto.notes ?? null,
          subtotal,
          taxTotal,
          grandTotal,
          createdByUserId: ctx.userId,
          approvedByUserId: ctx.userId,
          lines: { create: lines.map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: l.quantity, unitId: l.unitId, unitPrice: l.unitPrice, taxRate: l.taxRate, lineTotal: l.lineTotal })) },
        },
      });
      if (dto.purchaseRequestId) {
        const res = await tx.purchaseRequest.updateMany({ where: { id: dto.purchaseRequestId, status: 'APPROVED' }, data: { status: 'CONVERTED' } });
        if (res.count === 0) conflict('This purchase request has already been converted or is no longer approved', 'REQUEST_NOT_APPROVED');
      }
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'purchase_order.created', entityType: 'PURCHASE_ORDER', entityId: created.id, after: { poNumber: created.poNumber, supplierId: dto.supplierId, grandTotal, purchaseRequestId: dto.purchaseRequestId ?? null } }, tx);
      return created;
    });
    return this.getOrder(ctx, po.id);
  }

  async cancelOrder(ctx: AuthContext, id: string) {
    const existing = await this.prisma.purchaseOrder.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Purchase order not found');
    this.authz.requirePermission(ctx, 'procurement:manage', existing.outletId);
    if (existing.status !== 'ISSUED') conflict('Only purchase orders with no goods received can be cancelled', 'PO_NOT_CANCELLABLE');
    const receipts = await this.prisma.goodsReceipt.count({ where: { purchaseOrderId: id } });
    if (receipts > 0) conflict('Goods have already been received against this purchase order', 'PO_NOT_CANCELLABLE');
    await this.prisma.purchaseOrder.update({ where: { id }, data: { status: 'CANCELLED' } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: existing.outletId, userId: ctx.userId, action: 'purchase_order.cancelled', entityType: 'PURCHASE_ORDER', entityId: id, before: { status: 'ISSUED' }, after: { status: 'CANCELLED' } });
    return this.getOrder(ctx, id);
  }

  // ───────────────────────────── goods receipts (stock increase) ─────────────────────────────

  async listReceipts(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'procurement:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.purchaseOrderId) where.purchaseOrderId = String(query.purchaseOrderId);
    const range = dateRangeFilter(query.from, query.to);
    if (range) where.receivedAt = range;
    const receipts = await this.prisma.goodsReceipt.findMany({
      where,
      orderBy: { receivedAt: 'desc' },
      take: 200,
      include: {
        purchaseOrder: { select: { id: true, poNumber: true, supplier: { select: { id: true, name: true } } } },
        outlet: { select: { id: true, name: true, code: true } },
        location: { select: { id: true, name: true, code: true } },
        lines: { include: { inventoryItem: { select: { id: true, name: true, sku: true, baseUnit: { select: { code: true } } } }, unit: { select: { code: true } } } },
      },
    });
    return receipts.map((r) => ({
      ...r,
      totalValue: Number(r.totalValue),
      lines: r.lines.map((l) => ({ ...l, quantity: Number(l.quantity), baseQuantity: Number(l.baseQuantity), unitCostPerBaseUnit: Number(l.unitCostPerBaseUnit), totalCost: Number(l.totalCost), itemName: l.inventoryItem.name, unitCode: l.unit.code, baseUnitCode: l.inventoryItem.baseUnit.code })),
    }));
  }

  async createReceipt(ctx: AuthContext, body: unknown) {
    const dto = parse(goodsReceiptSchema, body);
    const po = await this.prisma.purchaseOrder.findFirst({ where: { id: dto.purchaseOrderId, organizationId: ctx.organizationId } });
    if (!po) notFound('Purchase order not found');
    this.authz.requirePermission(ctx, 'procurement:receive', po.outletId);
    if (po.status !== 'ISSUED' && po.status !== 'PARTIALLY_RECEIVED') conflict(`Goods cannot be received against a purchase order that is ${po.status.toLowerCase().replace(/_/g, ' ')}`, 'PO_NOT_RECEIVABLE');
    const location = await this.prisma.inventoryLocation.findFirst({ where: { id: dto.locationId, organizationId: ctx.organizationId } });
    if (!location) badRequest('Stock location not found', 'LOCATION_NOT_FOUND');
    if (location.outletId !== po.outletId) badRequest('Goods must be received into a stock location of the purchase order outlet', 'LOCATION_OUTLET_MISMATCH');
    if (!location.isActive) badRequest('The selected stock location is inactive', 'LOCATION_INACTIVE');

    const grnId = await this.prisma.$transaction(async (tx) => {
      const freshPO = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: po.id },
        include: { lines: { include: { inventoryItem: { include: { baseUnit: true } }, unit: true } } },
      });
      if (freshPO.status !== 'ISSUED' && freshPO.status !== 'PARTIALLY_RECEIVED') conflict('This purchase order can no longer receive goods', 'PO_NOT_RECEIVABLE');
      const lineMap = new Map(freshPO.lines.map((l) => [l.id, l]));
      // Validate all lines before writing anything.
      const seen = new Set<string>();
      for (const l of dto.lines) {
        const poLine = lineMap.get(l.purchaseOrderLineId);
        if (!poLine) badRequest('A receipt line refers to a purchase order line that does not exist on this order', 'PO_LINE_NOT_FOUND');
        if (seen.has(l.purchaseOrderLineId)) badRequest('The same purchase order line appears more than once on this receipt', 'DUPLICATE_RECEIPT_LINE');
        seen.add(l.purchaseOrderLineId);
        const remaining = round4(Number(poLine.quantity) - Number(poLine.receivedQty));
        if (round4(l.quantity) > remaining + 0.0001) {
          badRequest(`${poLine.inventoryItem.name}: receiving ${round4(l.quantity)} exceeds the ${remaining} still pending on the purchase order`, 'OVER_RECEIPT', { pending: remaining, requested: l.quantity });
        }
      }
      const seq = await nextSequence(tx, ctx.organizationId, po.outletId, 'GOODS_RECEIPT');
      const grn = await tx.goodsReceipt.create({
        data: {
          organizationId: ctx.organizationId,
          outletId: po.outletId,
          grnNumber: docNumber('GRN', seq, 4),
          purchaseOrderId: po.id,
          locationId: location.id,
          receivedByUserId: ctx.userId,
          invoiceNo: dto.invoiceNo ?? null,
          invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : null,
          notes: dto.notes ?? null,
        },
      });
      let totalValue = 0;
      for (let idx = 0; idx < dto.lines.length; idx++) {
        const l = dto.lines[idx];
        const poLine = lineMap.get(l.purchaseOrderLineId)!;
        const qty = round4(l.quantity);
        const unit = poLine.unit;
        const baseUnit = poLine.inventoryItem.baseUnit;
        const unitCost = l.unitCost !== undefined && l.unitCost !== null ? Number(l.unitCost) : Number(poLine.unitPrice);
        const baseQty = convertQuantity(qty, unit as any, baseUnit as any);
        const costBase = costPerBase(unitCost, unit as any, baseUnit as any);
        const totalCost = round2(qty * unitCost);
        const batchNo = l.batchNo?.trim() || `${grn.grnNumber}-${String(idx + 1).padStart(2, '0')}`;
        const expiryDate = l.expiryDate ? new Date(l.expiryDate) : null;
        const batch = await tx.stockBatch.create({
          data: { organizationId: ctx.organizationId, outletId: po.outletId, locationId: location.id, inventoryItemId: poLine.inventoryItemId, batchNo, expiryDate, receivedQty: baseQty, remainingQty: baseQty, unitCost: costBase, sourceType: 'GOODS_RECEIPT', sourceId: grn.id },
        });
        const grnLine = await tx.goodsReceiptLine.create({
          data: { goodsReceiptId: grn.id, purchaseOrderLineId: poLine.id, inventoryItemId: poLine.inventoryItemId, quantity: qty, unitId: unit.id, baseQuantity: baseQty, unitCostPerBaseUnit: costBase, totalCost, batchId: batch.id, batchNo, expiryDate },
        });
        // The only normal flow that increases stock on hand: receipt of physical goods.
        await this.ledger.post(tx, {
          organizationId: ctx.organizationId,
          outletId: po.outletId,
          locationId: location.id,
          inventoryItemId: poLine.inventoryItemId,
          batchId: batch.id,
          movementType: 'PURCHASE_RECEIPT',
          quantity: baseQty,
          unitCost: costBase,
          totalCost,
          sourceType: 'GOODS_RECEIPT',
          sourceId: grn.id,
          sourceLineId: grnLine.id,
          referenceNo: grn.grnNumber,
          reason: `Goods received against ${freshPO.poNumber}`,
          notes: l.batchNo ? `Batch ${batchNo}` : null,
          createdByUserId: ctx.userId,
        });
        await tx.purchaseOrderLine.update({ where: { id: poLine.id }, data: { receivedQty: round4(Number(poLine.receivedQty) + qty) } });
        // Documented assumption: item cost is updated to the latest receipt cost (not a weighted average).
        await tx.inventoryItem.update({ where: { id: poLine.inventoryItemId }, data: { costPerBaseUnit: costBase } });
        await tx.supplierItem.updateMany({ where: { supplierId: freshPO.supplierId, inventoryItemId: poLine.inventoryItemId }, data: { lastPurchasePrice: unitCost } });
        totalValue += totalCost;
      }
      totalValue = round2(totalValue);
      await tx.goodsReceipt.update({ where: { id: grn.id }, data: { totalValue } });
      const updatedLines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id }, select: { quantity: true, receivedQty: true } });
      const allReceived = updatedLines.every((l) => Number(l.receivedQty) + 0.0001 >= Number(l.quantity));
      const anyReceived = updatedLines.some((l) => Number(l.receivedQty) > 0.0001);
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: allReceived ? 'RECEIVED' : anyReceived ? 'PARTIALLY_RECEIVED' : 'ISSUED' } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: po.outletId, userId: ctx.userId, action: 'goods_receipt.posted', entityType: 'GOODS_RECEIPT', entityId: grn.id, after: { grnNumber: grn.grnNumber, purchaseOrderId: po.id, poNumber: freshPO.poNumber, locationId: location.id, totalValue, lines: dto.lines.length } }, tx);
      return grn.id;
    });

    return this.getReceipt(ctx, grnId);
  }

  async getReceipt(ctx: AuthContext, id: string) {
    const r = await this.prisma.goodsReceipt.findFirst({
      where: { id, organizationId: ctx.organizationId },
      include: {
        purchaseOrder: { select: { id: true, poNumber: true, status: true, supplier: { select: { id: true, name: true } } } },
        outlet: { select: { id: true, name: true, code: true } },
        location: { select: { id: true, name: true, code: true } },
        lines: { include: { inventoryItem: { select: { id: true, name: true, sku: true, baseUnit: { select: { code: true } } } }, unit: { select: { code: true } } } },
      },
    });
    if (!r) notFound('Goods receipt not found');
    this.authz.requirePermission(ctx, 'procurement:read', r.outletId);
    return {
      ...r,
      totalValue: Number(r.totalValue),
      lines: r.lines.map((l) => ({ ...l, quantity: Number(l.quantity), baseQuantity: Number(l.baseQuantity), unitCostPerBaseUnit: Number(l.unitCostPerBaseUnit), totalCost: Number(l.totalCost), itemName: l.inventoryItem.name, unitCode: l.unit.code, baseUnitCode: l.inventoryItem.baseUnit.code })),
    };
  }

  // ───────────────────────────── supplier invoices & payments ─────────────────────────────

  async listInvoices(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'procurement:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = String(query.status);
    if (query.supplierId) where.supplierId = String(query.supplierId);
    const invoices = await this.prisma.supplierInvoice.findMany({
      where,
      orderBy: { invoiceDate: 'desc' },
      take: 200,
      include: { supplier: { select: { id: true, name: true } }, outlet: { select: { id: true, name: true, code: true } }, purchaseOrder: { select: { id: true, poNumber: true } }, payments: { orderBy: { paidAt: 'desc' } } },
    });
    return invoices.map((i) => ({
      ...i,
      subtotal: Number(i.subtotal),
      taxTotal: Number(i.taxTotal),
      grandTotal: Number(i.grandTotal),
      paidAmount: Number(i.paidAmount),
      balance: round2(Number(i.grandTotal) - Number(i.paidAmount)),
      payments: i.payments.map((p) => ({ ...p, amount: Number(p.amount) })),
    }));
  }

  async createInvoice(ctx: AuthContext, body: unknown) {
    const dto = parse(supplierInvoiceSchema, body);
    this.authz.requirePermission(ctx, 'procurement:pay', dto.outletId);
    const [supplier, po, grn] = await Promise.all([
      this.prisma.supplier.findFirst({ where: { id: dto.supplierId, organizationId: ctx.organizationId }, select: { id: true } }),
      dto.purchaseOrderId ? this.prisma.purchaseOrder.findFirst({ where: { id: dto.purchaseOrderId, organizationId: ctx.organizationId } }) : null,
      dto.goodsReceiptId ? this.prisma.goodsReceipt.findFirst({ where: { id: dto.goodsReceiptId, organizationId: ctx.organizationId } }) : null,
    ]);
    if (!supplier) badRequest('Supplier not found', 'SUPPLIER_NOT_FOUND');
    if (dto.purchaseOrderId && (!po || po.outletId !== dto.outletId)) badRequest('Purchase order not found for this outlet', 'PURCHASE_ORDER_NOT_FOUND');
    if (dto.goodsReceiptId && (!grn || grn.outletId !== dto.outletId)) badRequest('Goods receipt not found for this outlet', 'GOODS_RECEIPT_NOT_FOUND');
    const dup = await this.prisma.supplierInvoice.findFirst({ where: { supplierId: dto.supplierId, invoiceNumber: dto.invoiceNumber }, select: { id: true } });
    if (dup) conflict(`Invoice ${dto.invoiceNumber} is already recorded for this supplier`, 'INVOICE_EXISTS');
    const subtotal = round2(dto.subtotal);
    const taxTotal = round2(dto.taxTotal);
    const invoice = await this.prisma.supplierInvoice.create({
      data: {
        organizationId: ctx.organizationId, outletId: dto.outletId, supplierId: dto.supplierId, purchaseOrderId: dto.purchaseOrderId ?? null, goodsReceiptId: dto.goodsReceiptId ?? null,
        invoiceNumber: dto.invoiceNumber, invoiceDate: new Date(dto.invoiceDate), dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        subtotal, taxTotal, grandTotal: round2(subtotal + taxTotal), notes: dto.notes ?? null, createdByUserId: ctx.userId,
      },
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'supplier_invoice.created', entityType: 'SUPPLIER_INVOICE', entityId: invoice.id, after: { invoiceNumber: invoice.invoiceNumber, supplierId: dto.supplierId, grandTotal: Number(invoice.grandTotal) } });
    return { ...invoice, subtotal, taxTotal, grandTotal: Number(invoice.grandTotal), paidAmount: 0, balance: Number(invoice.grandTotal) };
  }

  async payInvoice(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(supplierPaymentSchema, body);
    const invoice = await this.prisma.supplierInvoice.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!invoice) notFound('Supplier invoice not found');
    this.authz.requirePermission(ctx, 'procurement:pay', invoice.outletId);
    if (dto.outletId !== invoice.outletId) badRequest('Payment must be recorded at the invoice outlet', 'OUTLET_MISMATCH');
    const amount = round2(dto.amount);
    const result = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.supplierInvoice.findUniqueOrThrow({ where: { id } });
      const balance = round2(Number(fresh.grandTotal) - Number(fresh.paidAmount));
      if (fresh.status === 'PAID' || balance <= 0.004) conflict('This invoice is already fully paid', 'INVOICE_ALREADY_PAID');
      if (amount > balance + 0.005) badRequest(`Payment ${amount.toFixed(2)} exceeds the outstanding balance ${balance.toFixed(2)}`, 'PAYMENT_EXCEEDS_BALANCE', { balance });
      let cashSessionId: string | null = null;
      if (dto.method === 'CASH') {
        const session = await tx.cashSession.findFirst({ where: { outletId: invoice.outletId, openedByUserId: ctx.userId, status: 'OPEN' } });
        if (!session) badRequest('Open a cash drawer session before making a cash payment', 'CASH_SESSION_REQUIRED');
        cashSessionId = session.id;
      }
      const payment = await tx.supplierPayment.create({
        data: { organizationId: ctx.organizationId, outletId: invoice.outletId, supplierInvoiceId: id, amount, method: dto.method, referenceNo: dto.referenceNo ?? null, paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(), notes: dto.notes ?? null, paidByUserId: ctx.userId },
      });
      if (dto.method === 'CASH' && cashSessionId) {
        await tx.cashMovement.create({ data: { organizationId: ctx.organizationId, outletId: invoice.outletId, cashSessionId, type: 'CASH_OUT', amount, reason: `Supplier payment: ${invoice.invoiceNumber}`, referenceType: 'SUPPLIER_PAYMENT', referenceId: payment.id, createdByUserId: ctx.userId } });
      }
      const paid = round2(Number(fresh.paidAmount) + amount);
      await tx.supplierInvoice.update({ where: { id }, data: { paidAmount: paid, status: paid + 0.005 >= Number(fresh.grandTotal) ? 'PAID' : 'PARTIAL' } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: invoice.outletId, userId: ctx.userId, action: 'supplier_invoice.payment_recorded', entityType: 'SUPPLIER_INVOICE', entityId: id, after: { paymentId: payment.id, amount, method: dto.method, paidAmount: paid, balance: round2(Number(fresh.grandTotal) - paid) } }, tx);
      return payment;
    });
    return { ...result, amount: Number(result.amount) };
  }
}
