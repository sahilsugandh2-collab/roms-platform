import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  adjustmentDecisionSchema,
  inventoryCategorySchema,
  inventoryItemSchema,
  inventoryLocationSchema,
  manualStockMovementSchema,
  openingStockSchema,
  stockAdjustmentSchema,
  stockCountCreateSchema,
  stockCountSubmitSchema,
  stockTransferSchema,
  uomSchema,
} from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService, getPagination, pageMeta } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { NotificationsService, NotifyPayload } from '../../common/notifications/notifications.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { round2, round4, dateRangeFilter } from '../../common/dates';
import { docNumber, nextSequence } from '../../common/sequence';
import { StockLedgerService } from './stock-ledger.service';

const ITEM_INCLUDE = {
  category: { select: { id: true, name: true } },
  baseUnit: { select: { id: true, code: true, name: true, kind: true, factorToBase: true } },
  purchaseUnit: { select: { id: true, code: true, name: true, kind: true, factorToBase: true } },
  defaultSupplier: { select: { id: true, name: true } },
};

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
    private readonly ledger: StockLedgerService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────────── units of measure ─────────────────────────────

  async listUoms(ctx: AuthContext) {
    this.authz.requirePermission(ctx, 'inventory:read');
    const units = await this.prisma.unitOfMeasure.findMany({ where: { organizationId: ctx.organizationId }, orderBy: [{ kind: 'asc' }, { factorToBase: 'asc' }] });
    return units.map((u) => ({ ...u, factorToBase: Number(u.factorToBase) }));
  }

  async createUom(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'inventory:manage');
    const dto = parse(uomSchema, body);
    const dup = await this.prisma.unitOfMeasure.findFirst({ where: { organizationId: ctx.organizationId, code: dto.code }, select: { id: true } });
    if (dup) conflict(`A unit with code "${dto.code}" already exists`, 'UOM_CODE_IN_USE');
    const unit = await this.prisma.unitOfMeasure.create({ data: { organizationId: ctx.organizationId, code: dto.code, name: dto.name, kind: dto.kind, factorToBase: dto.factorToBase } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'uom.created', entityType: 'UOM', entityId: unit.id, after: { code: unit.code, name: unit.name } });
    return { ...unit, factorToBase: Number(unit.factorToBase) };
  }

  // ───────────────────────────── categories ─────────────────────────────

  async listCategories(ctx: AuthContext) {
    this.authz.requirePermission(ctx, 'inventory:read');
    return this.prisma.inventoryCategory.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { name: 'asc' }, include: { _count: { select: { items: true } } } });
  }

  async createCategory(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'inventory:manage');
    const dto = parse(inventoryCategorySchema, body);
    const dup = await this.prisma.inventoryCategory.findFirst({ where: { organizationId: ctx.organizationId, name: dto.name }, select: { id: true } });
    if (dup) conflict(`An inventory category named "${dto.name}" already exists`, 'INVENTORY_CATEGORY_EXISTS');
    const cat = await this.prisma.inventoryCategory.create({ data: { organizationId: ctx.organizationId, name: dto.name, description: dto.description ?? null } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'inventory_category.created', entityType: 'INVENTORY_CATEGORY', entityId: cat.id, after: { name: cat.name } });
    return cat;
  }

  // ───────────────────────────── items ─────────────────────────────

  async listItems(ctx: AuthContext, query: Record<string, any> = {}) {
    this.authz.requirePermission(ctx, 'inventory:read');
    const where: any = { organizationId: ctx.organizationId };
    if (query.isActive === 'true') where.isActive = true;
    if (query.isActive === 'false') where.isActive = false;
    if (query.categoryId) where.categoryId = String(query.categoryId);
    const search = String(query.search ?? '').trim();
    if (search) where.OR = [{ name: { contains: search, mode: 'insensitive' } }, { sku: { contains: search, mode: 'insensitive' } }];
    const items = await this.prisma.inventoryItem.findMany({ where, include: ITEM_INCLUDE, orderBy: { name: 'asc' } });
    return items.map((i) => ({
      ...i,
      reorderLevel: Number(i.reorderLevel),
      reorderQty: i.reorderQty !== null ? Number(i.reorderQty) : null,
      costPerBaseUnit: Number(i.costPerBaseUnit),
      baseUnit: { ...i.baseUnit, factorToBase: Number(i.baseUnit.factorToBase) },
      purchaseUnit: i.purchaseUnit ? { ...i.purchaseUnit, factorToBase: Number(i.purchaseUnit.factorToBase) } : null,
    }));
  }

  async getItem(ctx: AuthContext, id: string) {
    this.authz.requirePermission(ctx, 'inventory:read');
    const item = await this.prisma.inventoryItem.findFirst({ where: { id, organizationId: ctx.organizationId }, include: ITEM_INCLUDE });
    if (!item) notFound('Inventory item not found');
    const balances = await this.prisma.stockBalance.findMany({
      where: { inventoryItemId: id, organizationId: ctx.organizationId },
      include: { location: { select: { id: true, name: true, code: true } }, outlet: { select: { id: true, name: true, code: true } } },
    });
    const accessible = balances.filter((b) => this.authz.canAccessOutlet(ctx, b.outletId));
    return {
      ...item,
      reorderLevel: Number(item.reorderLevel),
      reorderQty: item.reorderQty !== null ? Number(item.reorderQty) : null,
      costPerBaseUnit: Number(item.costPerBaseUnit),
      balances: accessible.map((b) => ({ ...b, onHand: Number(b.onHand), reserved: Number(b.reserved), available: round4(Number(b.onHand) - Number(b.reserved)) })),
    };
  }

  private async validateItemRefs(ctx: AuthContext, dto: { categoryId: string | null; baseUnitId: string; purchaseUnitId: string | null; defaultSupplierId: string | null }) {
    const [units, cat, sup] = await Promise.all([
      this.prisma.unitOfMeasure.findMany({ where: { id: { in: [dto.baseUnitId, dto.purchaseUnitId].filter(Boolean) as string[] }, organizationId: ctx.organizationId } }),
      dto.categoryId ? this.prisma.inventoryCategory.findFirst({ where: { id: dto.categoryId, organizationId: ctx.organizationId }, select: { id: true } }) : null,
      dto.defaultSupplierId ? this.prisma.supplier.findFirst({ where: { id: dto.defaultSupplierId, organizationId: ctx.organizationId }, select: { id: true } }) : null,
    ]);
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const base = unitMap.get(dto.baseUnitId);
    if (!base) badRequest('Base unit not found', 'BASE_UNIT_NOT_FOUND');
    let purchase = null;
    if (dto.purchaseUnitId) {
      purchase = unitMap.get(dto.purchaseUnitId);
      if (!purchase) badRequest('Purchase unit not found', 'PURCHASE_UNIT_NOT_FOUND');
      if (purchase.kind !== base.kind) badRequest(`Purchase unit (${purchase.code}) must measure the same kind (${base.kind}) as the base unit (${base.code})`, 'UNIT_MISMATCH');
    }
    if (dto.categoryId && !cat) badRequest('Inventory category not found', 'INVENTORY_CATEGORY_NOT_FOUND');
    if (dto.defaultSupplierId && !sup) badRequest('Default supplier not found', 'SUPPLIER_NOT_FOUND');
    return { base, purchase };
  }

  async createItem(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'inventory:manage');
    const dto = parse(inventoryItemSchema, body);
    await this.validateItemRefs(ctx, dto);
    const dup = await this.prisma.inventoryItem.findFirst({ where: { organizationId: ctx.organizationId, sku: dto.sku }, select: { id: true } });
    if (dup) conflict(`An inventory item with SKU ${dto.sku} already exists`, 'SKU_IN_USE');
    const created = await this.prisma.inventoryItem.create({
      data: {
        organizationId: ctx.organizationId,
        sku: dto.sku,
        name: dto.name,
        categoryId: dto.categoryId,
        baseUnitId: dto.baseUnitId,
        purchaseUnitId: dto.purchaseUnitId,
        defaultSupplierId: dto.defaultSupplierId,
        reorderLevel: dto.reorderLevel,
        reorderQty: dto.reorderQty ?? null,
        costPerBaseUnit: dto.costPerBaseUnit,
        storageType: dto.storageType ?? null,
        isActive: dto.isActive,
      },
      include: ITEM_INCLUDE,
    });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'inventory_item.created', entityType: 'INVENTORY_ITEM', entityId: created.id, after: { sku: created.sku, name: created.name, costPerBaseUnit: Number(created.costPerBaseUnit) } });
    return { ...created, reorderLevel: Number(created.reorderLevel), costPerBaseUnit: Number(created.costPerBaseUnit), reorderQty: created.reorderQty !== null ? Number(created.reorderQty) : null };
  }

  async updateItem(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'inventory:manage');
    const existing = await this.prisma.inventoryItem.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Inventory item not found');
    const base = {
      sku: existing.sku,
      name: existing.name,
      categoryId: existing.categoryId,
      baseUnitId: existing.baseUnitId,
      purchaseUnitId: existing.purchaseUnitId,
      reorderLevel: Number(existing.reorderLevel),
      reorderQty: existing.reorderQty !== null ? Number(existing.reorderQty) : null,
      costPerBaseUnit: Number(existing.costPerBaseUnit),
      isActive: existing.isActive,
      storageType: existing.storageType,
      defaultSupplierId: existing.defaultSupplierId,
    };
    const dto = parse(inventoryItemSchema, { ...base, ...(body as object) });
    await this.validateItemRefs(ctx, dto);
    if (dto.sku !== existing.sku) {
      const dup = await this.prisma.inventoryItem.findFirst({ where: { organizationId: ctx.organizationId, sku: dto.sku, id: { not: id } }, select: { id: true } });
      if (dup) conflict(`An inventory item with SKU ${dto.sku} already exists`, 'SKU_IN_USE');
    }
    const updated = await this.prisma.inventoryItem.update({
      where: { id },
      data: {
        sku: dto.sku,
        name: dto.name,
        categoryId: dto.categoryId,
        baseUnitId: dto.baseUnitId,
        purchaseUnitId: dto.purchaseUnitId,
        defaultSupplierId: dto.defaultSupplierId,
        reorderLevel: dto.reorderLevel,
        reorderQty: dto.reorderQty ?? null,
        costPerBaseUnit: dto.costPerBaseUnit,
        storageType: dto.storageType ?? null,
        isActive: dto.isActive,
      },
      include: ITEM_INCLUDE,
    });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'inventory_item.updated', entityType: 'INVENTORY_ITEM', entityId: id, before: { name: existing.name, reorderLevel: Number(existing.reorderLevel), costPerBaseUnit: Number(existing.costPerBaseUnit), isActive: existing.isActive }, after: { name: updated.name, reorderLevel: dto.reorderLevel, costPerBaseUnit: dto.costPerBaseUnit, isActive: dto.isActive } });
    return { ...updated, reorderLevel: Number(updated.reorderLevel), costPerBaseUnit: Number(updated.costPerBaseUnit), reorderQty: updated.reorderQty !== null ? Number(updated.reorderQty) : null };
  }

  // ───────────────────────────── locations ─────────────────────────────

  async listLocations(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'inventory:read', query.outletId || null);
    const locations = await this.prisma.inventoryLocation.findMany({
      where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } },
      include: { outlet: { select: { id: true, name: true, code: true } } },
      orderBy: [{ outletId: 'asc' }, { type: 'asc' }, { name: 'asc' }],
    });
    return locations;
  }

  async createLocation(ctx: AuthContext, body: unknown) {
    const dto = parse(inventoryLocationSchema, body);
    this.authz.requirePermission(ctx, 'inventory:manage', dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId, 'inventory:manage');
    const dup = await this.prisma.inventoryLocation.findFirst({ where: { outletId: dto.outletId, code: dto.code }, select: { id: true } });
    if (dup) conflict(`A stock location with code ${dto.code} already exists at this outlet`, 'LOCATION_CODE_IN_USE');
    const loc = await this.prisma.inventoryLocation.create({
      data: { organizationId: ctx.organizationId, outletId: dto.outletId, name: dto.name, code: dto.code, type: dto.type, isActive: dto.isActive },
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'inventory_location.created', entityType: 'INVENTORY_LOCATION', entityId: loc.id, after: { name: loc.name, code: loc.code } });
    return loc;
  }

  private async loadLocation(ctx: AuthContext, locationId: string, outletId?: string) {
    const loc = await this.prisma.inventoryLocation.findFirst({ where: { id: locationId, organizationId: ctx.organizationId } });
    if (!loc) badRequest('Stock location not found', 'LOCATION_NOT_FOUND');
    if (outletId && loc.outletId !== outletId) badRequest('The stock location does not belong to the selected outlet', 'LOCATION_OUTLET_MISMATCH');
    return loc;
  }

  private async loadItem(ctx: AuthContext, itemId: string) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id: itemId, organizationId: ctx.organizationId } });
    if (!item) badRequest('Inventory item not found', 'INVENTORY_ITEM_NOT_FOUND');
    return item;
  }

  // ───────────────────────────── stock levels & ledger ─────────────────────────────

  async stockLevels(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'inventory:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.locationId) {
      const loc = await this.loadLocation(ctx, String(query.locationId));
      if (!scope.outletIds.includes(loc.outletId)) forbidden('You do not have access to this outlet', 'OUTLET_FORBIDDEN');
      where.locationId = loc.id;
    }
    const rows = await this.prisma.stockBalance.findMany({
      where,
      include: {
        inventoryItem: { select: { id: true, sku: true, name: true, reorderLevel: true, reorderQty: true, costPerBaseUnit: true, isActive: true, baseUnit: { select: { code: true } }, category: { select: { name: true } } } },
        location: { select: { id: true, name: true, code: true, type: true } },
        outlet: { select: { id: true, name: true, code: true } },
      },
      orderBy: [{ outletId: 'asc' }, { locationId: 'asc' }, { inventoryItem: { name: 'asc' } }],
    });
    const search = String(query.search ?? '').trim().toLowerCase();
    let result = rows.map((r) => {
      const onHand = Number(r.onHand);
      const reserved = Number(r.reserved);
      const cost = Number(r.inventoryItem.costPerBaseUnit);
      const reorderLevel = Number(r.inventoryItem.reorderLevel);
      const lowStock = reorderLevel > 0 && onHand <= reorderLevel;
      return {
        id: r.id,
        outletId: r.outletId,
        outlet: r.outlet,
        locationId: r.locationId,
        location: r.location,
        inventoryItemId: r.inventoryItemId,
        inventoryItem: { ...r.inventoryItem, reorderLevel, costPerBaseUnit: cost },
        onHand: round4(onHand),
        reserved: round4(reserved),
        available: round4(onHand - reserved),
        reorderLevel,
        lowStock,
        stockValue: round2(onHand * cost),
      };
    });
    if (search) result = result.filter((r) => r.inventoryItem.name.toLowerCase().includes(search) || r.inventoryItem.sku.toLowerCase().includes(search));
    if (query.lowStock === 'true') result = result.filter((r) => r.lowStock);
    if (query.onlyInStock === 'true') result = result.filter((r) => r.onHand !== 0 || r.reserved !== 0);
    return result;
  }

  async movements(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'inventory:read', query.outletId || null);
    const { page, pageSize, skip, take } = getPagination(query, 30);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.inventoryItemId) where.inventoryItemId = String(query.inventoryItemId);
    if (query.locationId) where.locationId = String(query.locationId);
    if (query.type) where.movementType = { in: String(query.type).split(',').map((s) => s.trim()).filter(Boolean) };
    if (query.sourceType) where.sourceType = String(query.sourceType);
    const range = dateRangeFilter(query.from, query.to);
    if (range) where.createdAt = range;
    const [total, rows] = await Promise.all([
      this.prisma.stockMovement.count({ where }),
      this.prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          inventoryItem: { select: { id: true, sku: true, name: true, baseUnit: { select: { code: true } } } },
          location: { select: { id: true, name: true, code: true } },
        },
      }),
    ]);
    const data = rows.map((m) => ({
      id: m.id,
      createdAt: m.createdAt,
      outletId: m.outletId,
      locationId: m.locationId,
      locationName: m.location.name,
      inventoryItemId: m.inventoryItemId,
      itemName: m.inventoryItem.name,
      itemSku: m.inventoryItem.sku,
      unit: m.inventoryItem.baseUnit.code,
      movementType: m.movementType,
      quantity: Number(m.quantity),
      reservedDelta: Number(m.reservedDelta),
      onHandAfter: Number(m.onHandAfter),
      reservedAfter: Number(m.reservedAfter),
      unitCost: m.unitCost !== null ? Number(m.unitCost) : null,
      totalCost: m.totalCost !== null ? Number(m.totalCost) : null,
      sourceType: m.sourceType,
      sourceId: m.sourceId,
      referenceNo: m.referenceNo,
      reason: m.reason,
      notes: m.notes,
      reversalOfId: m.reversalOfId,
    }));
    return { data, meta: pageMeta(total, page, pageSize) };
  }

  // ───────────────────────────── stock in / out ─────────────────────────────

  async openingStock(ctx: AuthContext, body: unknown) {
    const dto = parse(openingStockSchema, body);
    this.authz.requirePermission(ctx, 'inventory:adjust', dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId, 'inventory:adjust');
    const [loc, item] = await Promise.all([this.loadLocation(ctx, dto.locationId, dto.outletId), this.loadItem(ctx, dto.inventoryItemId)]);
    const cost = Number(item.costPerBaseUnit);
    const res = await this.prisma.$transaction(async (tx) => {
      const ref = randomUUID();
      const posted = await this.ledger.post(tx, {
        organizationId: ctx.organizationId,
        outletId: dto.outletId,
        locationId: loc.id,
        inventoryItemId: item.id,
        movementType: 'OPENING',
        quantity: round4(dto.quantity),
        unitCost: cost,
        totalCost: round2(round4(dto.quantity) * cost),
        sourceType: 'OPENING',
        sourceId: ref,
        sourceLineId: ref,
        referenceNo: 'OPENING STOCK',
        reason: dto.note ?? 'Opening stock',
        notes: dto.note ?? null,
        createdByUserId: ctx.userId,
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'stock.opening_posted', entityType: 'STOCK_MOVEMENT', entityId: posted.movementId, after: { inventoryItemId: item.id, locationId: loc.id, quantity: dto.quantity, onHandAfter: posted.onHandAfter } }, tx);
      return posted;
    });
    return { ...res, inventoryItemId: item.id, locationId: loc.id, unit: item.baseUnitId };
  }

  async manualMovement(ctx: AuthContext, body: unknown) {
    const dto = parse(manualStockMovementSchema, body);
    this.authz.requirePermission(ctx, 'inventory:adjust', dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId, 'inventory:adjust');
    const [loc, item] = await Promise.all([this.loadLocation(ctx, dto.locationId, dto.outletId), this.loadItem(ctx, dto.inventoryItemId)]);
    const qty = round4(dto.quantity);
    const cost = Number(item.costPerBaseUnit);
    const res = await this.prisma.$transaction(async (tx) => {
      const ref = randomUUID();
      const posted = await this.ledger.post(tx, {
        organizationId: ctx.organizationId,
        outletId: dto.outletId,
        locationId: loc.id,
        inventoryItemId: item.id,
        movementType: dto.movementType,
        quantity: -qty,
        unitCost: cost,
        totalCost: -round2(qty * cost),
        sourceType: dto.movementType === 'WASTAGE' ? 'WASTAGE' : 'MANUAL_ISSUE',
        sourceId: ref,
        sourceLineId: ref,
        reason: dto.reason,
        notes: dto.notes ?? null,
        createdByUserId: ctx.userId,
      });
      let wastageId: string | null = null;
      if (dto.movementType === 'WASTAGE') {
        const w = await tx.wastageRecord.create({ data: { organizationId: ctx.organizationId, outletId: dto.outletId, locationId: loc.id, inventoryItemId: item.id, quantity: qty, reason: dto.reason, notes: dto.notes ?? null, movementId: posted.movementId, recordedByUserId: ctx.userId } });
        wastageId = w.id;
      }
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: dto.movementType === 'WASTAGE' ? 'stock.wastage_recorded' : 'stock.manual_issue', entityType: 'STOCK_MOVEMENT', entityId: posted.movementId, after: { inventoryItemId: item.id, locationId: loc.id, quantity: qty, movementType: dto.movementType, reason: dto.reason, onHandAfter: posted.onHandAfter } }, tx);
      return { ...posted, wastageId };
    });
    return res;
  }

  // ───────────────────────────── stock adjustments (approval threshold) ─────────────────────────────

  private async shapeAdjustments(rows: any[]) {
    const userIds = Array.from(new Set(rows.flatMap((r) => [r.requestedByUserId, r.approvedByUserId]).filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } });
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map((a) => ({
      id: a.id,
      outletId: a.outletId,
      locationId: a.locationId,
      locationName: a.location?.name ?? null,
      inventoryItemId: a.inventoryItemId,
      itemName: a.inventoryItem?.name ?? null,
      itemSku: a.inventoryItem?.sku ?? null,
      unit: a.inventoryItem?.baseUnit?.code ?? null,
      quantityDelta: Number(a.quantityDelta),
      reason: a.reason,
      status: a.status,
      requestedByUserId: a.requestedByUserId,
      requestedByName: names.get(a.requestedByUserId) ?? null,
      approvedByUserId: a.approvedByUserId ?? null,
      approvedByName: a.approvedByUserId ? names.get(a.approvedByUserId) ?? null : null,
      decidedAt: a.decidedAt ?? null,
      decisionNote: a.decisionNote ?? null,
      movementId: a.movementId ?? null,
      createdAt: a.createdAt,
      estimatedValue: round2(Math.abs(Number(a.quantityDelta)) * Number(a.inventoryItem?.costPerBaseUnit ?? 0)),
    }));
  }

  async listAdjustments(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'inventory:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = String(query.status);
    const rows = await this.prisma.stockAdjustment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { inventoryItem: { include: { baseUnit: { select: { code: true } } } }, location: { select: { name: true } } },
    });
    return this.shapeAdjustments(rows);
  }

  async createAdjustment(ctx: AuthContext, body: unknown) {
    const dto = parse(stockAdjustmentSchema, body);
    this.authz.requirePermission(ctx, 'inventory:adjust', dto.outletId);
    const outlet = await this.authz.requireOutletExists(ctx, dto.outletId, 'inventory:adjust');
    const [loc, item] = await Promise.all([this.loadLocation(ctx, dto.locationId, dto.outletId), this.loadItem(ctx, dto.inventoryItemId)]);
    const settings = (outlet.settings ?? {}) as Record<string, any>;
    const threshold = settings.stockAdjustmentApprovalThreshold !== undefined ? Number(settings.stockAdjustmentApprovalThreshold) : 5000;
    const qty = round4(dto.quantity);
    const signed = dto.direction === 'IN' ? qty : -qty;
    const cost = Number(item.costPerBaseUnit);
    const value = round2(qty * cost);
    const needsApproval = value >= threshold && threshold > 0;

    const result = await this.prisma.$transaction(async (tx) => {
      const adj = await tx.stockAdjustment.create({
        data: { organizationId: ctx.organizationId, outletId: dto.outletId, locationId: loc.id, inventoryItemId: item.id, quantityDelta: signed, reason: dto.reason, status: needsApproval ? 'PENDING' : 'APPROVED', requestedByUserId: ctx.userId, approvedByUserId: needsApproval ? null : ctx.userId, decidedAt: needsApproval ? null : new Date(), decisionNote: needsApproval ? null : 'Auto-approved: below outlet approval threshold' },
      });
      let posted: any = null;
      if (!needsApproval) {
        posted = await this.ledger.post(tx, {
          organizationId: ctx.organizationId,
          outletId: dto.outletId,
          locationId: loc.id,
          inventoryItemId: item.id,
          movementType: dto.direction === 'IN' ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
          quantity: signed,
          unitCost: cost,
          totalCost: round2(signed * cost),
          sourceType: 'ADJUSTMENT',
          sourceId: adj.id,
          sourceLineId: adj.id,
          reason: dto.reason,
          createdByUserId: ctx.userId,
          approvedByUserId: ctx.userId,
        });
        await tx.stockAdjustment.update({ where: { id: adj.id }, data: { movementId: posted.movementId } });
      }
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: needsApproval ? 'stock_adjustment.requested' : 'stock_adjustment.posted', entityType: 'STOCK_ADJUSTMENT', entityId: adj.id, after: { inventoryItemId: item.id, locationId: loc.id, quantityDelta: signed, reason: dto.reason, value, threshold, status: needsApproval ? 'PENDING' : 'APPROVED' } }, tx);
      return { adj, posted, needsApproval };
    });

    if (result.needsApproval) {
      await this.notifications.notifyByPermission(
        ctx.organizationId,
        dto.outletId,
        'inventory:approve_adjustment',
        {
          type: 'APPROVAL_REQUIRED',
          title: 'Stock adjustment needs approval',
          body: `${item.name}: ${dto.direction === 'IN' ? '+' : '-'}${qty} (approx. ${value.toFixed(2)}) requires approval. Reason: ${dto.reason}`,
          link: '/inventory?tab=adjustments',
          entityType: 'STOCK_ADJUSTMENT',
          entityId: result.adj.id,
          severity: 'WARNING',
        },
        { excludeUserIds: [ctx.userId] },
      );
    }
    const rows = await this.prisma.stockAdjustment.findMany({ where: { id: result.adj.id }, include: { inventoryItem: { include: { baseUnit: { select: { code: true } } } }, location: { select: { name: true } } } });
    const shaped = await this.shapeAdjustments(rows);
    return { ...shaped[0], requiresApproval: result.needsApproval, threshold, onHandAfter: result.posted?.onHandAfter ?? null };
  }

  async decideAdjustment(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(adjustmentDecisionSchema, body);
    const existing = await this.prisma.stockAdjustment.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Stock adjustment not found');
    this.authz.requirePermission(ctx, 'inventory:approve_adjustment', existing.outletId);
    this.authz.assertNotRequester(ctx.userId, existing.requestedByUserId, 'approve or reject');
    const shared = (itemName: string, signed: number): NotifyPayload => ({
      type: dto.decision === 'APPROVE' ? 'APPROVAL_DECIDED' : 'APPROVAL_DECIDED',
      title: `Stock adjustment ${dto.decision === 'APPROVE' ? 'approved' : 'rejected'}`,
      body: `${itemName}: ${signed > 0 ? '+' : ''}${signed}.${dto.note ? ' Note: ' + dto.note : ''}`,
      link: '/inventory?tab=adjustments',
      entityType: 'STOCK_ADJUSTMENT',
      entityId: existing.id,
      severity: dto.decision === 'APPROVE' ? 'INFO' : 'WARNING',
    });

    if (dto.decision === 'REJECT') {
      const updated = await this.prisma.$transaction(async (tx) => {
        const a = await tx.stockAdjustment.findUniqueOrThrow({ where: { id } });
        if (a.status !== 'PENDING') conflict(`This adjustment was already ${a.status.toLowerCase()}`, 'ADJUSTMENT_ALREADY_DECIDED');
        const row = await tx.stockAdjustment.update({ where: { id }, data: { status: 'REJECTED', approvedByUserId: ctx.userId, decidedAt: new Date(), decisionNote: dto.note ?? null } });
        await this.audit.log({ organizationId: ctx.organizationId, outletId: a.outletId, userId: ctx.userId, action: 'stock_adjustment.rejected', entityType: 'STOCK_ADJUSTMENT', entityId: id, before: { status: 'PENDING' }, after: { status: 'REJECTED' }, reason: dto.note ?? null }, tx);
        return row;
      });
      const item = await this.prisma.inventoryItem.findUnique({ where: { id: updated.inventoryItemId }, select: { name: true } });
      await this.notifications.notifyUsers([existing.requestedByUserId], ctx.organizationId, existing.outletId, shared(item?.name ?? 'Item', Number(updated.quantityDelta)));
      return { id: updated.id, status: updated.status, movementId: null };
    }

    const { adj, itemName, posted } = await this.prisma.$transaction(async (tx) => {
      const a = await tx.stockAdjustment.findUniqueOrThrow({ where: { id }, include: { inventoryItem: { select: { name: true, costPerBaseUnit: true } } } });
      if (a.status !== 'PENDING') conflict(`This adjustment was already ${a.status.toLowerCase()}`, 'ADJUSTMENT_ALREADY_DECIDED');
      const signed = Number(a.quantityDelta);
      const cost = Number(a.inventoryItem.costPerBaseUnit);
      const p = await this.ledger.post(tx, {
        organizationId: ctx.organizationId,
        outletId: a.outletId,
        locationId: a.locationId,
        inventoryItemId: a.inventoryItemId,
        movementType: signed >= 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
        quantity: signed,
        unitCost: cost,
        totalCost: round2(signed * cost),
        sourceType: 'ADJUSTMENT',
        sourceId: a.id,
        sourceLineId: a.id,
        reason: a.reason,
        createdByUserId: a.requestedByUserId,
        approvedByUserId: ctx.userId,
      });
      const row = await tx.stockAdjustment.update({ where: { id }, data: { status: 'APPROVED', approvedByUserId: ctx.userId, decidedAt: new Date(), decisionNote: dto.note ?? null, movementId: p.movementId } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: a.outletId, userId: ctx.userId, action: 'stock_adjustment.approved', entityType: 'STOCK_ADJUSTMENT', entityId: id, before: { status: 'PENDING' }, after: { status: 'APPROVED', movementId: p.movementId, onHandAfter: p.onHandAfter }, reason: dto.note ?? null }, tx);
      return { adj: row, itemName: a.inventoryItem.name, posted: p };
    });
    await this.notifications.notifyUsers([existing.requestedByUserId], ctx.organizationId, existing.outletId, shared(itemName, Number(adj.quantityDelta)));
    return { id: adj.id, status: adj.status, movementId: adj.movementId, onHandAfter: posted.onHandAfter };
  }

  // ───────────────────────────── physical stock counts ─────────────────────────────

  private async countDetail(id: string) {
    const count = await this.prisma.stockCount.findUniqueOrThrow({
      where: { id },
      include: {
        outlet: { select: { id: true, name: true, code: true } },
        location: { select: { id: true, name: true, code: true } },
        lines: { include: { inventoryItem: { include: { baseUnit: { select: { code: true } } } } }, orderBy: { inventoryItem: { name: 'asc' } } },
      },
    });
    return {
      ...count,
      lines: count.lines.map((l) => ({ ...l, systemQty: Number(l.systemQty), countedQty: l.countedQty !== null ? Number(l.countedQty) : null, variance: l.variance !== null ? Number(l.variance) : null, itemName: l.inventoryItem.name, itemSku: l.inventoryItem.sku, unit: l.inventoryItem.baseUnit.code, costPerBaseUnit: Number(l.inventoryItem.costPerBaseUnit) })),
    };
  }

  async listCounts(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'inventory:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = String(query.status);
    const counts = await this.prisma.stockCount.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { location: { select: { name: true, code: true } }, outlet: { select: { name: true, code: true } }, _count: { select: { lines: true } } },
    });
    return counts;
  }

  async getCount(ctx: AuthContext, id: string) {
    const count = await this.prisma.stockCount.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!count) notFound('Stock count not found');
    this.authz.requirePermission(ctx, 'inventory:read', count.outletId);
    return this.countDetail(id);
  }

  async createCount(ctx: AuthContext, body: unknown) {
    const dto = parse(stockCountCreateSchema, body);
    this.authz.requirePermission(ctx, 'inventory:count', dto.outletId);
    const loc = await this.loadLocation(ctx, dto.locationId, dto.outletId);
    const balances = await this.prisma.stockBalance.findMany({ where: { locationId: loc.id, inventoryItem: { organizationId: ctx.organizationId, isActive: true } }, include: { inventoryItem: { select: { name: true } } }, orderBy: { inventoryItem: { name: 'asc' } } });
    if (balances.length === 0) badRequest('This location has no stocked items to count yet', 'NOTHING_TO_COUNT');
    const count = await this.prisma.stockCount.create({
      data: {
        organizationId: ctx.organizationId,
        outletId: dto.outletId,
        locationId: loc.id,
        notes: dto.notes ?? null,
        createdByUserId: ctx.userId,
        lines: { create: balances.map((b) => ({ inventoryItemId: b.inventoryItemId, systemQty: b.onHand })) },
      },
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'stock_count.created', entityType: 'STOCK_COUNT', entityId: count.id, after: { locationId: loc.id, lines: balances.length } });
    return this.countDetail(count.id);
  }

  async submitCount(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(stockCountSubmitSchema, body);
    const existing = await this.prisma.stockCount.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { lines: true } });
    if (!existing) notFound('Stock count not found');
    this.authz.requirePermission(ctx, 'inventory:count', existing.outletId);
    if (existing.status !== 'DRAFT') conflict(`This count is already ${existing.status.toLowerCase()}`, 'COUNT_NOT_DRAFT');
    const lineByItem = new Map(existing.lines.map((l) => [l.inventoryItemId, l]));
    const seen = new Set<string>();
    for (const l of dto.lines) {
      if (!lineByItem.has(l.inventoryItemId)) badRequest('One of the counted items is not part of this stock count', 'ITEM_NOT_IN_COUNT');
      if (seen.has(l.inventoryItemId)) badRequest('Duplicate counted item', 'DUPLICATE_COUNT_LINE');
      seen.add(l.inventoryItemId);
    }
    await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.stockCount.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      if (fresh.status !== 'DRAFT') conflict('This count is no longer editable', 'COUNT_NOT_DRAFT');
      for (const l of dto.lines) {
        const line = fresh.lines.find((x) => x.inventoryItemId === l.inventoryItemId)!;
        const counted = round4(l.countedQty);
        const variance = round4(counted - Number(line.systemQty));
        await tx.stockCountLine.update({ where: { id: line.id }, data: { countedQty: counted, variance } });
      }
      await tx.stockCount.update({ where: { id }, data: { status: 'SUBMITTED', submittedByUserId: ctx.userId, submittedAt: new Date() } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: existing.outletId, userId: ctx.userId, action: 'stock_count.submitted', entityType: 'STOCK_COUNT', entityId: id, after: { lines: dto.lines.length } }, tx);
    });
    return this.countDetail(id);
  }

  async approveCount(ctx: AuthContext, id: string) {
    const existing = await this.prisma.stockCount.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Stock count not found');
    this.authz.requirePermission(ctx, 'inventory:approve_adjustment', existing.outletId);
    this.authz.assertNotRequester(ctx.userId, existing.submittedByUserId ?? existing.createdByUserId, 'approve');
    const result = await this.prisma.$transaction(async (tx) => {
      const count = await tx.stockCount.findUniqueOrThrow({ where: { id }, include: { lines: { include: { inventoryItem: { select: { costPerBaseUnit: true } } } } } });
      if (count.status !== 'SUBMITTED') conflict(`Only submitted counts can be approved (current status: ${count.status.toLowerCase()})`, 'COUNT_NOT_SUBMITTED');
      let adjusted = 0;
      for (const line of count.lines) {
        if (line.countedQty === null) continue;
        // Re-base the variance on the live ledger balance in case stock moved between submit and approve.
        const bal = await tx.stockBalance.findUnique({ where: { locationId_inventoryItemId: { locationId: count.locationId, inventoryItemId: line.inventoryItemId } }, include: { inventoryItem: { select: { costPerBaseUnit: true } } } });
        const systemNow = bal ? Number(bal.onHand) : 0;
        const variance = round4(Number(line.countedQty) - systemNow);
        if (Math.abs(variance) < 0.00005) {
          await tx.stockCountLine.update({ where: { id: line.id }, data: { variance: 0 } });
          continue;
        }
        const cost = Number(line.inventoryItem.costPerBaseUnit);
        const posted = await this.ledger.post(tx, {
          organizationId: ctx.organizationId,
          outletId: count.outletId,
          locationId: count.locationId,
          inventoryItemId: line.inventoryItemId,
          movementType: 'COUNT_ADJUSTMENT',
          quantity: variance,
          unitCost: cost,
          totalCost: round2(variance * cost),
          sourceType: 'STOCK_COUNT',
          sourceId: count.id,
          sourceLineId: line.id,
          referenceNo: count.id.slice(0, 8).toUpperCase(),
          reason: 'Physical count adjustment',
          createdByUserId: count.submittedByUserId,
          approvedByUserId: ctx.userId,
        });
        await tx.stockCountLine.update({ where: { id: line.id }, data: { variance, movementId: posted.movementId } });
        adjusted += 1;
      }
      await tx.stockCount.update({ where: { id }, data: { status: 'APPROVED', approvedByUserId: ctx.userId, approvedAt: new Date() } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: count.outletId, userId: ctx.userId, action: 'stock_count.approved', entityType: 'STOCK_COUNT', entityId: id, before: { status: 'SUBMITTED' }, after: { status: 'APPROVED', adjustedLines: adjusted } }, tx);
      return { adjustedLines: adjusted };
    });
    return { ...(await this.countDetail(id)), ...result };
  }

  // ───────────────────────────── inter-outlet transfers ─────────────────────────────

  private async transferDetail(id: string) {
    const tr = await this.prisma.stockTransfer.findUniqueOrThrow({
      where: { id },
      include: {
        fromOutlet: { select: { id: true, name: true, code: true } },
        toOutlet: { select: { id: true, name: true, code: true } },
        fromLocation: { select: { id: true, name: true, code: true } },
        toLocation: { select: { id: true, name: true, code: true } },
        lines: { include: { inventoryItem: { include: { baseUnit: { select: { code: true } } } } } },
      },
    });
    return { ...tr, lines: tr.lines.map((l) => ({ ...l, quantity: Number(l.quantity), unitCost: l.unitCost !== null ? Number(l.unitCost) : null, itemName: l.inventoryItem.name, itemSku: l.inventoryItem.sku, unit: l.inventoryItem.baseUnit.code })) };
  }

  async listTransfers(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'inventory:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId };
    if (query.outletId) where.OR = [{ fromOutletId: scope.outletIds[0] }, { toOutletId: scope.outletIds[0] }];
    else where.OR = [{ fromOutletId: { in: scope.outletIds } }, { toOutletId: { in: scope.outletIds } }];
    if (query.status) where.status = String(query.status);
    const rows = await this.prisma.stockTransfer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        fromOutlet: { select: { id: true, name: true, code: true } },
        toOutlet: { select: { id: true, name: true, code: true } },
        fromLocation: { select: { name: true, code: true } },
        toLocation: { select: { name: true, code: true } },
        lines: { include: { inventoryItem: { include: { baseUnit: { select: { code: true } } } } } },
      },
    });
    return rows.map((t) => ({ ...t, lines: t.lines.map((l) => ({ ...l, quantity: Number(l.quantity), itemName: l.inventoryItem.name, unit: l.inventoryItem.baseUnit.code })) }));
  }

  async createTransfer(ctx: AuthContext, body: unknown) {
    const dto = parse(stockTransferSchema, body);
    this.authz.requirePermission(ctx, 'inventory:adjust', dto.fromOutletId);
    if (dto.fromOutletId === dto.toOutletId) badRequest('Source and destination outlets must be different', 'SAME_OUTLET_TRANSFER');
    this.authz.requireOutlet(ctx, dto.toOutletId, 'inventory:adjust');
    const [fromLoc, toLoc] = await Promise.all([this.loadLocation(ctx, dto.fromLocationId, dto.fromOutletId), this.loadLocation(ctx, dto.toLocationId, dto.toOutletId)]);
    const itemIds = Array.from(new Set(dto.items.map((i) => i.inventoryItemId)));
    const items = await this.prisma.inventoryItem.findMany({ where: { id: { in: itemIds }, organizationId: ctx.organizationId } });
    if (items.length !== itemIds.length) badRequest('One of the selected inventory items does not exist', 'INVENTORY_ITEM_NOT_FOUND');
    const itemMap = new Map(items.map((i) => [i.id, i]));
    const created = await this.prisma.$transaction(async (tx) => {
      const seq = await nextSequence(tx, ctx.organizationId, dto.fromOutletId, 'TRANSFER');
      const tr = await tx.stockTransfer.create({
        data: {
          organizationId: ctx.organizationId,
          transferNumber: docNumber('TRF', seq, 4),
          fromOutletId: dto.fromOutletId,
          fromLocationId: fromLoc.id,
          toOutletId: dto.toOutletId,
          toLocationId: toLoc.id,
          requestedByUserId: ctx.userId,
          notes: dto.notes ?? null,
          lines: { create: dto.items.map((i) => ({ inventoryItemId: i.inventoryItemId, quantity: round4(i.quantity), unitCost: Number(itemMap.get(i.inventoryItemId)?.costPerBaseUnit ?? 0) })) },
        },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.fromOutletId, userId: ctx.userId, action: 'stock_transfer.created', entityType: 'STOCK_TRANSFER', entityId: tr.id, after: { transferNumber: tr.transferNumber, toOutletId: dto.toOutletId, lines: dto.items } }, tx);
      return tr;
    });
    return this.transferDetail(created.id);
  }

  async shipTransfer(ctx: AuthContext, id: string) {
    const existing = await this.prisma.stockTransfer.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Stock transfer not found');
    this.authz.requirePermission(ctx, 'inventory:adjust', existing.fromOutletId);
    await this.prisma.$transaction(async (tx) => {
      const tr = await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      if (tr.status !== 'REQUESTED') conflict(`Only requested transfers can be shipped (current status: ${tr.status.toLowerCase()})`, 'TRANSFER_NOT_REQUESTED');
      for (const line of tr.lines) {
        const cost = Number(line.unitCost ?? 0);
        const posted = await this.ledger.post(tx, {
          organizationId: ctx.organizationId,
          outletId: tr.fromOutletId,
          locationId: tr.fromLocationId,
          inventoryItemId: line.inventoryItemId,
          movementType: 'TRANSFER_OUT',
          quantity: -Number(line.quantity),
          unitCost: cost,
          totalCost: -round2(Number(line.quantity) * cost),
          sourceType: 'TRANSFER',
          sourceId: tr.id,
          sourceLineId: line.id,
          referenceNo: tr.transferNumber,
          reason: 'Stock transfer dispatched',
          createdByUserId: ctx.userId,
        });
        await tx.stockTransferLine.update({ where: { id: line.id }, data: { outMovementId: posted.movementId } });
      }
      await tx.stockTransfer.update({ where: { id }, data: { status: 'IN_TRANSIT', shippedByUserId: ctx.userId, shippedAt: new Date() } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: tr.fromOutletId, userId: ctx.userId, action: 'stock_transfer.shipped', entityType: 'STOCK_TRANSFER', entityId: id, before: { status: 'REQUESTED' }, after: { status: 'IN_TRANSIT' } }, tx);
    });
    return this.transferDetail(id);
  }

  async receiveTransfer(ctx: AuthContext, id: string) {
    const existing = await this.prisma.stockTransfer.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Stock transfer not found');
    this.authz.requirePermission(ctx, 'inventory:adjust', existing.toOutletId);
    await this.prisma.$transaction(async (tx) => {
      const tr = await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      if (tr.status !== 'IN_TRANSIT') conflict(`Only in-transit transfers can be received (current status: ${tr.status.toLowerCase()})`, 'TRANSFER_NOT_IN_TRANSIT');
      for (const line of tr.lines) {
        const cost = Number(line.unitCost ?? 0);
        const posted = await this.ledger.post(tx, {
          organizationId: ctx.organizationId,
          outletId: tr.toOutletId,
          locationId: tr.toLocationId,
          inventoryItemId: line.inventoryItemId,
          movementType: 'TRANSFER_IN',
          quantity: Number(line.quantity),
          unitCost: cost,
          totalCost: round2(Number(line.quantity) * cost),
          sourceType: 'TRANSFER',
          sourceId: tr.id,
          sourceLineId: line.id,
          referenceNo: tr.transferNumber,
          reason: 'Stock transfer received',
          createdByUserId: ctx.userId,
        });
        await tx.stockTransferLine.update({ where: { id: line.id }, data: { inMovementId: posted.movementId } });
      }
      await tx.stockTransfer.update({ where: { id }, data: { status: 'RECEIVED', receivedByUserId: ctx.userId, receivedAt: new Date() } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: tr.toOutletId, userId: ctx.userId, action: 'stock_transfer.received', entityType: 'STOCK_TRANSFER', entityId: id, before: { status: 'IN_TRANSIT' }, after: { status: 'RECEIVED' } }, tx);
    });
    return this.transferDetail(id);
  }

  async cancelTransfer(ctx: AuthContext, id: string) {
    const existing = await this.prisma.stockTransfer.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Stock transfer not found');
    this.authz.requirePermission(ctx, 'inventory:adjust', existing.fromOutletId);
    if (existing.status !== 'REQUESTED') conflict('Only transfers that have not been dispatched can be cancelled. Receive the transfer and transfer stock back instead.', 'TRANSFER_NOT_CANCELLABLE');
    await this.prisma.stockTransfer.update({ where: { id }, data: { status: 'CANCELLED' } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: existing.fromOutletId, userId: ctx.userId, action: 'stock_transfer.cancelled', entityType: 'STOCK_TRANSFER', entityId: id, before: { status: 'REQUESTED' }, after: { status: 'CANCELLED' } });
    return this.transferDetail(id);
  }
}
