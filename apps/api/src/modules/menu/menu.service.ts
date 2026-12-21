import { Injectable } from '@nestjs/common';
import {
  categorySchema,
  menuItemOutletSettingSchema,
  menuItemSchema,
  modifierGroupSchema,
  stationRouteSchema,
  stationSchema,
} from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { parse } from '../../common/zod';

const ITEM_INCLUDE = {
  category: { select: { id: true, name: true, isActive: true } },
  outletSettings: { include: { outlet: { select: { id: true, name: true, code: true } } } },
  modifierGroups: { orderBy: { sortOrder: 'asc' as const }, include: { modifierGroup: { include: { options: { orderBy: { sortOrder: 'asc' as const } } } } } },
  stationRoutes: { include: { station: { select: { id: true, name: true, code: true, outletId: true } } } },
  recipe: { select: { id: true, name: true, currentVersionId: true, currentVersion: { select: { id: true, version: true, costPerServing: true } } } },
};

/** Menu catalogue: categories, items, outlet-specific pricing/availability, modifiers, kitchen stations and station routing. */
@Injectable()
export class MenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
  ) {}

  // ───────────────────────────── categories ─────────────────────────────

  async listCategories(ctx: AuthContext, query: Record<string, any> = {}) {
    this.authz.requirePermission(ctx, 'menu:read');
    const where: any = { organizationId: ctx.organizationId };
    if (query.isActive !== undefined) where.isActive = query.isActive === 'true';
    return this.prisma.menuCategory.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { items: true } } },
    });
  }

  async createCategory(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'menu:manage');
    const dto = parse(categorySchema, body);
    const dup = await this.prisma.menuCategory.findFirst({ where: { organizationId: ctx.organizationId, name: dto.name }, select: { id: true } });
    if (dup) conflict(`A menu category named "${dto.name}" already exists`, 'CATEGORY_EXISTS');
    const created = await this.prisma.menuCategory.create({
      data: { organizationId: ctx.organizationId, name: dto.name, description: dto.description ?? null, imageUrl: dto.imageUrl ?? null, sortOrder: dto.sortOrder, isActive: dto.isActive },
    });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'menu_category.created', entityType: 'MENU_CATEGORY', entityId: created.id, after: { name: created.name } });
    return created;
  }

  async updateCategory(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'menu:manage');
    const dto = parse(categorySchema, body);
    const existing = await this.prisma.menuCategory.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Menu category not found');
    if (dto.name !== existing.name) {
      const dup = await this.prisma.menuCategory.findFirst({ where: { organizationId: ctx.organizationId, name: dto.name, id: { not: id } }, select: { id: true } });
      if (dup) conflict(`A menu category named "${dto.name}" already exists`, 'CATEGORY_EXISTS');
    }
    const updated = await this.prisma.menuCategory.update({
      where: { id },
      data: { name: dto.name, description: dto.description ?? null, imageUrl: dto.imageUrl ?? null, sortOrder: dto.sortOrder, isActive: dto.isActive },
    });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'menu_category.updated', entityType: 'MENU_CATEGORY', entityId: id, before: { name: existing.name, isActive: existing.isActive }, after: { name: updated.name, isActive: updated.isActive } });
    return updated;
  }

  async deleteCategory(ctx: AuthContext, id: string) {
    this.authz.requirePermission(ctx, 'menu:manage');
    const existing = await this.prisma.menuCategory.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { _count: { select: { items: true } } } });
    if (!existing) notFound('Menu category not found');
    if (existing._count.items > 0) conflict('Move or delete the items in this category before deleting it', 'CATEGORY_NOT_EMPTY');
    await this.prisma.menuCategory.delete({ where: { id } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'menu_category.deleted', entityType: 'MENU_CATEGORY', entityId: id, before: { name: existing.name } });
    return { success: true };
  }

  // ───────────────────────────── menu items ─────────────────────────────

  private shapeItem(item: any) {
    if (!item) return item;
    const modGroups = (item.modifierGroups ?? []).map((l: any) => l.modifierGroup);
    return {
      ...item,
      basePrice: Number(item.basePrice),
      taxRate: Number(item.taxRate),
      outletSettings: (item.outletSettings ?? []).map((s: any) => ({
        ...s,
        price: s.price !== null && s.price !== undefined ? Number(s.price) : null,
        taxRate: s.taxRate !== null && s.taxRate !== undefined ? Number(s.taxRate) : null,
      })),
      modifierGroupIds: modGroups.map((g: any) => g.id),
      modifierGroups: modGroups,
    };
  }

  async listItems(ctx: AuthContext, query: Record<string, any> = {}) {
    this.authz.requirePermission(ctx, 'menu:read');
    const where: any = { organizationId: ctx.organizationId };
    if (query.categoryId) where.categoryId = String(query.categoryId);
    if (query.isActive === 'true') where.isActive = true;
    if (query.isActive === 'false') where.isActive = false;
    const search = String(query.search ?? '').trim();
    if (search) where.OR = [{ name: { contains: search, mode: 'insensitive' } }, { sku: { contains: search, mode: 'insensitive' } }];
    if (query.outletId) {
      const outletId = String(query.outletId);
      this.authz.requireOutlet(ctx, outletId, 'menu:read');
      where.outletSettings = { some: { outletId } };
    }
    const items = await this.prisma.menuItem.findMany({ where, include: ITEM_INCLUDE, orderBy: [{ name: 'asc' }] });
    return items.map((i) => this.shapeItem(i));
  }

  async getItem(ctx: AuthContext, id: string) {
    this.authz.requirePermission(ctx, 'menu:read');
    const item = await this.prisma.menuItem.findFirst({ where: { id, organizationId: ctx.organizationId }, include: ITEM_INCLUDE });
    if (!item) notFound('Menu item not found');
    return this.shapeItem(item);
  }

  private async validateRefs(organizationId: string, categoryId: string, modifierGroupIds: string[] = []) {
    const cat = await this.prisma.menuCategory.findFirst({ where: { id: categoryId, organizationId }, select: { id: true } });
    if (!cat) badRequest('Selected category does not exist', 'CATEGORY_NOT_FOUND');
    if (modifierGroupIds.length > 0) {
      const groups = await this.prisma.modifierGroup.findMany({ where: { id: { in: modifierGroupIds }, organizationId }, select: { id: true } });
      if (groups.length !== new Set(modifierGroupIds).size) badRequest('One of the selected modifier groups does not exist', 'MODIFIER_GROUP_NOT_FOUND');
    }
  }

  private async validateOutletSettings(organizationId: string, settings: { outletId: string }[]) {
    for (const s of settings) {
      const outlet = await this.prisma.outlet.findFirst({ where: { id: s.outletId, organizationId }, select: { id: true } });
      if (!outlet) badRequest('One of the selected outlets does not exist', 'OUTLET_NOT_FOUND');
    }
  }

  async createItem(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'menu:manage');
    const dto = parse(menuItemSchema, body);
    await this.validateRefs(ctx.organizationId, dto.categoryId, dto.modifierGroupIds);
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.menuItem.create({
        data: {
          organizationId: ctx.organizationId,
          categoryId: dto.categoryId,
          name: dto.name,
          description: dto.description ?? null,
          sku: dto.sku?.trim() || null,
          imageUrl: dto.imageUrl ?? null,
          basePrice: dto.basePrice,
          taxRate: dto.taxRate,
          isVeg: dto.isVeg,
          isActive: dto.isActive,
          prepMinutes: dto.prepMinutes,
          modifierGroups: dto.modifierGroupIds.length
            ? { create: dto.modifierGroupIds.map((id, idx) => ({ modifierGroupId: id, sortOrder: idx })) }
            : undefined,
        },
        include: ITEM_INCLUDE,
      });
      await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'menu_item.created', entityType: 'MENU_ITEM', entityId: created.id, after: { name: created.name, basePrice: Number(created.basePrice) } }, tx);
      return created;
    });
    return this.shapeItem(item);
  }

  async updateItem(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'menu:manage');
    const dto = parse(menuItemSchema, body);
    const existing = await this.prisma.menuItem.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Menu item not found');
    await this.validateRefs(ctx.organizationId, dto.categoryId, dto.modifierGroupIds);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.menuItem.update({
        where: { id },
        data: {
          categoryId: dto.categoryId,
          name: dto.name,
          description: dto.description ?? null,
          sku: dto.sku?.trim() || null,
          imageUrl: dto.imageUrl ?? null,
          basePrice: dto.basePrice,
          taxRate: dto.taxRate,
          isVeg: dto.isVeg,
          isActive: dto.isActive,
          prepMinutes: dto.prepMinutes,
        },
      });
      await tx.menuItemModifierGroup.deleteMany({ where: { menuItemId: id } });
      if (dto.modifierGroupIds.length > 0) {
        await tx.menuItemModifierGroup.createMany({ data: dto.modifierGroupIds.map((gid, idx) => ({ menuItemId: id, modifierGroupId: gid, sortOrder: idx })) });
      }
      await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'menu_item.updated', entityType: 'MENU_ITEM', entityId: id, before: { name: existing.name, basePrice: Number(existing.basePrice), isActive: existing.isActive }, after: { name: dto.name, basePrice: dto.basePrice, isActive: dto.isActive } }, tx);
      return tx.menuItem.findUniqueOrThrow({ where: { id }, include: ITEM_INCLUDE });
    });
    return this.shapeItem(updated);
  }

  async deleteItem(ctx: AuthContext, id: string) {
    this.authz.requirePermission(ctx, 'menu:manage');
    const existing = await this.prisma.menuItem.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { recipe: { select: { id: true } }, _count: { select: { orderItems: true } } } });
    if (!existing) notFound('Menu item not found');
    if (existing._count.orderItems > 0) conflict('This item has been ordered before and is part of historical orders. Deactivate it instead of deleting it.', 'MENU_ITEM_IN_USE');
    if (existing.recipe) conflict('This item has a recipe. Delete the recipe first or simply deactivate the item.', 'MENU_ITEM_HAS_RECIPE');
    await this.prisma.menuItem.delete({ where: { id } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'menu_item.deleted', entityType: 'MENU_ITEM', entityId: id, before: { name: existing.name } });
    return { success: true };
  }

  /** Upsert this item's price / availability / QR eligibility / tax override for one outlet. */
  async setOutletSetting(ctx: AuthContext, itemId: string, body: unknown) {
    const dto = parse(menuItemOutletSettingSchema, body);
    const item = await this.prisma.menuItem.findFirst({ where: { id: itemId, organizationId: ctx.organizationId }, select: { id: true, name: true } });
    if (!item) notFound('Menu item not found');
    this.authz.requirePermission(ctx, 'menu:manage');
    await this.authz.requireOutletExists(ctx, dto.outletId, 'menu:manage');
    const data: Record<string, unknown> = {};
    if (dto.price !== undefined) data.price = dto.price;
    if (dto.taxRate !== undefined) data.taxRate = dto.taxRate;
    if (dto.isAvailable !== undefined) data.isAvailable = dto.isAvailable;
    if (dto.isQrEnabled !== undefined) data.isQrEnabled = dto.isQrEnabled;
    const saved = await this.prisma.menuItemOutletSetting.upsert({
      where: { menuItemId_outletId: { menuItemId: itemId, outletId: dto.outletId } },
      create: { menuItemId: itemId, outletId: dto.outletId, price: dto.price ?? null, taxRate: dto.taxRate ?? null, isAvailable: dto.isAvailable ?? true, isQrEnabled: dto.isQrEnabled ?? true },
      update: data as any,
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'menu_item.outlet_setting_updated', entityType: 'MENU_ITEM', entityId: itemId, after: { ...dto } });
    return {
      ...saved,
      price: saved.price !== null ? Number(saved.price) : null,
      taxRate: saved.taxRate !== null ? Number(saved.taxRate) : null,
    };
  }

  // ───────────────────────────── modifier groups ─────────────────────────────

  async listModifierGroups(ctx: AuthContext) {
    this.authz.requirePermission(ctx, 'menu:read');
    return this.prisma.modifierGroup.findMany({
      where: { organizationId: ctx.organizationId },
      include: { options: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }, _count: { select: { menuItems: true } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createModifierGroup(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'menu:manage');
    const dto = parse(modifierGroupSchema, body);
    const group = await this.prisma.modifierGroup.create({
      data: {
        organizationId: ctx.organizationId,
        name: dto.name,
        minSelect: dto.minSelect,
        maxSelect: dto.maxSelect,
        isRequired: dto.isRequired,
        sortOrder: dto.sortOrder,
        options: { create: dto.options.map((o, idx) => ({ name: o.name, priceDelta: o.priceDelta, isActive: o.isActive, sortOrder: o.sortOrder ?? idx })) },
      },
      include: { options: { orderBy: { sortOrder: 'asc' } } },
    });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'modifier_group.created', entityType: 'MODIFIER_GROUP', entityId: group.id, after: { name: group.name } });
    return group;
  }

  async updateModifierGroup(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'menu:manage');
    const dto = parse(modifierGroupSchema, body);
    const existing = await this.prisma.modifierGroup.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { options: true } });
    if (!existing) notFound('Modifier group not found');
    // Guard against breaking historical order lines: removing options that were used is allowed (FK becomes NULL)
    // and option names/prices are snapshotted on order lines, so replacing the option set is safe.
    const group = await this.prisma.$transaction(async (tx) => {
      const keepIds = dto.options.map((o) => o.id).filter((x): x is string => !!x);
      const existingIds = existing.options.map((o) => o.id);
      const keepValid = keepIds.filter((kid) => existingIds.includes(kid));
      const removeIds = existingIds.filter((eid) => !keepValid.includes(eid));
      if (removeIds.length > 0) await tx.modifierOption.deleteMany({ where: { id: { in: removeIds } } });
      for (let idx = 0; idx < dto.options.length; idx++) {
        const o = dto.options[idx];
        if (o.id && keepValid.includes(o.id)) {
          await tx.modifierOption.update({ where: { id: o.id }, data: { name: o.name, priceDelta: o.priceDelta, isActive: o.isActive, sortOrder: o.sortOrder ?? idx } });
        } else {
          await tx.modifierOption.create({ data: { groupId: id, name: o.name, priceDelta: o.priceDelta, isActive: o.isActive, sortOrder: o.sortOrder ?? idx } });
        }
      }
      await tx.modifierGroup.update({ where: { id }, data: { name: dto.name, minSelect: dto.minSelect, maxSelect: dto.maxSelect, isRequired: dto.isRequired, sortOrder: dto.sortOrder } });
      await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'modifier_group.updated', entityType: 'MODIFIER_GROUP', entityId: id, before: { name: existing.name, options: existing.options.map((o) => o.name) }, after: { name: dto.name, options: dto.options.map((o) => o.name) } }, tx);
      return tx.modifierGroup.findUniqueOrThrow({ where: { id }, include: { options: { orderBy: { sortOrder: 'asc' } } } });
    });
    return group;
  }

  async deleteModifierGroup(ctx: AuthContext, id: string) {
    this.authz.requirePermission(ctx, 'menu:manage');
    const existing = await this.prisma.modifierGroup.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Modifier group not found');
    await this.prisma.modifierGroup.delete({ where: { id } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'modifier_group.deleted', entityType: 'MODIFIER_GROUP', entityId: id, before: { name: existing.name } });
    return { success: true };
  }

  // ───────────────────────────── kitchen stations & routing ─────────────────────────────

  async listStations(ctx: AuthContext, query: Record<string, any> = {}) {
    this.authz.requireAnyPermission(ctx, ['menu:read', 'kitchen:read', 'tables:read', 'settings:read']);
    let outletIds: string[];
    if (query.outletId) {
      this.authz.requireOutlet(ctx, String(query.outletId));
      outletIds = [String(query.outletId)];
    } else {
      const outlets = await this.authz.getAccessibleOutlets(ctx);
      outletIds = outlets.map((o) => o.id);
    }
    const stations = await this.prisma.kitchenStation.findMany({
      where: { organizationId: ctx.organizationId, outletId: { in: outletIds }, ...(query.includeInactive === 'true' ? {} : { isActive: true }) },
      include: { outlet: { select: { id: true, name: true, code: true } }, _count: { select: { routes: true, employees: true } } },
      orderBy: [{ outletId: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
    const empStation = ctx.employee?.stationId ?? null;
    if (empStation && !this.authz.hasPermission(ctx, 'menu:manage')) return stations.filter((s) => s.id === empStation || this.authz.hasPermission(ctx, 'kitchen:read'));
    return stations;
  }

  async createStation(ctx: AuthContext, body: unknown) {
    const dto = parse(stationSchema, body);
    const outletId = String((body as any)?.outletId ?? '');
    if (!outletId) badRequest('outletId is required', 'OUTLET_REQUIRED');
    this.authz.requirePermission(ctx, 'menu:manage', outletId);
    await this.authz.requireOutletExists(ctx, outletId, 'menu:manage');
    const dup = await this.prisma.kitchenStation.findFirst({ where: { outletId, code: dto.code }, select: { id: true } });
    if (dup) conflict(`A station with code ${dto.code} already exists at this outlet`, 'STATION_CODE_IN_USE');
    const station = await this.prisma.kitchenStation.create({
      data: { organizationId: ctx.organizationId, outletId, name: dto.name, code: dto.code, description: dto.description ?? null, isActive: dto.isActive, sortOrder: dto.sortOrder },
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId, userId: ctx.userId, action: 'kitchen_station.created', entityType: 'KITCHEN_STATION', entityId: station.id, after: { name: station.name, code: station.code } });
    return station;
  }

  async getStation(ctx: AuthContext, id: string) {
    const station = await this.prisma.kitchenStation.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!station) notFound('Kitchen station not found');
    this.authz.requirePermission(ctx, 'menu:read', station.outletId);
    return station;
  }

  async updateStation(ctx: AuthContext, id: string, body: unknown) {
    const station = await this.prisma.kitchenStation.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!station) notFound('Kitchen station not found');
    this.authz.requirePermission(ctx, 'menu:manage', station.outletId);
    const dto = parse(stationSchema, body);
    if (dto.code !== station.code) {
      const dup = await this.prisma.kitchenStation.findFirst({ where: { outletId: station.outletId, code: dto.code, id: { not: id } }, select: { id: true } });
      if (dup) conflict(`A station with code ${dto.code} already exists at this outlet`, 'STATION_CODE_IN_USE');
    }
    const updated = await this.prisma.kitchenStation.update({
      where: { id },
      data: { name: dto.name, code: dto.code, description: dto.description ?? null, isActive: dto.isActive, sortOrder: dto.sortOrder },
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: station.outletId, userId: ctx.userId, action: 'kitchen_station.updated', entityType: 'KITCHEN_STATION', entityId: id, before: { name: station.name, code: station.code, isActive: station.isActive }, after: { name: updated.name, code: updated.code, isActive: updated.isActive } });
    return updated;
  }

  async deleteStation(ctx: AuthContext, id: string) {
    const station = await this.prisma.kitchenStation.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { _count: { select: { tickets: true, employees: true } } } });
    if (!station) notFound('Kitchen station not found');
    this.authz.requirePermission(ctx, 'menu:manage', station.outletId);
    if (station._count.tickets > 0) conflict('This station has kitchen tickets in its history. Deactivate it instead of deleting it.', 'STATION_IN_USE');
    if (station._count.employees > 0) conflict('Employees are still assigned to this station. Reassign them first.', 'STATION_HAS_EMPLOYEES');
    await this.prisma.kitchenStation.delete({ where: { id } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: station.outletId, userId: ctx.userId, action: 'kitchen_station.deleted', entityType: 'KITCHEN_STATION', entityId: id, before: { name: station.name, code: station.code } });
    return { success: true };
  }

  async getStationRoutes(ctx: AuthContext, query: Record<string, any>) {
    const outletId = String(query.outletId ?? '');
    if (!outletId) badRequest('outletId is required', 'OUTLET_REQUIRED');
    this.authz.requirePermission(ctx, 'menu:read', outletId);
    const routes = await this.prisma.menuItemStationRoute.findMany({ where: { organizationId: ctx.organizationId, outletId } });
    const grouped: Record<string, string[]> = {};
    for (const r of routes) (grouped[r.menuItemId] ??= []).push(r.stationId);
    return grouped;
  }

  /** Replace the station routing for one menu item at one outlet. */
  async setStationRoutes(ctx: AuthContext, body: unknown) {
    const dto = parse(stationRouteSchema, body);
    this.authz.requirePermission(ctx, 'menu:manage', dto.outletId);
    const item = await this.prisma.menuItem.findFirst({ where: { id: dto.menuItemId, organizationId: ctx.organizationId }, select: { id: true } });
    if (!item) badRequest('Menu item not found', 'MENU_ITEM_NOT_FOUND');
    const stations = await this.prisma.kitchenStation.findMany({ where: { id: { in: dto.stationIds }, outletId: dto.outletId, organizationId: ctx.organizationId }, select: { id: true } });
    if (stations.length !== new Set(dto.stationIds).size) badRequest('One of the selected stations does not belong to this outlet', 'STATION_NOT_FOUND');
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.menuItemStationRoute.deleteMany({ where: { outletId: dto.outletId, menuItemId: dto.menuItemId } });
      await tx.menuItemStationRoute.createMany({ data: Array.from(new Set(dto.stationIds)).map((stationId) => ({ organizationId: ctx.organizationId, outletId: dto.outletId, menuItemId: dto.menuItemId, stationId })) });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'menu_item.station_routes_updated', entityType: 'MENU_ITEM', entityId: dto.menuItemId, after: { stationIds: dto.stationIds } }, tx);
      return tx.menuItemStationRoute.findMany({ where: { outletId: dto.outletId, menuItemId: dto.menuItemId } });
    });
    return result;
  }

  /** Public-safe menu for an outlet (used by the QR ordering page). Excludes any cost, recipe or staff data. */
  async publicMenuForOutlet(outletId: string, organizationId: string) {
    const categories = await this.prisma.menuCategory.findMany({
      where: { organizationId, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        items: {
          where: { isActive: true, outletSettings: { some: { outletId, isAvailable: true, isQrEnabled: true } } },
          orderBy: { name: 'asc' },
          include: {
            outletSettings: { where: { outletId }, select: { price: true, taxRate: true, isAvailable: true, isQrEnabled: true } },
            modifierGroups: { orderBy: { sortOrder: 'asc' }, include: { modifierGroup: { include: { options: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } } } } },
          },
        },
      },
    });
    return categories
      .filter((c) => c.items.length > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        items: c.items.map((i) => {
          const os = i.outletSettings[0];
          const price = os?.price !== null && os?.price !== undefined ? Number(os.price) : Number(i.basePrice);
          const taxRate = os?.taxRate !== null && os?.taxRate !== undefined ? Number(os.taxRate) : Number(i.taxRate);
          return {
            id: i.id,
            name: i.name,
            description: i.description,
            imageUrl: i.imageUrl,
            price,
            taxRate,
            isVeg: i.isVeg,
            modifierGroups: i.modifierGroups
              .map((l) => l.modifierGroup)
              .filter((g) => g.options.length > 0)
              .map((g) => ({
                id: g.id,
                name: g.name,
                minSelect: g.isRequired ? Math.max(1, g.minSelect) : g.minSelect,
                maxSelect: g.maxSelect,
                isRequired: g.isRequired,
                options: g.options.map((o) => ({ id: o.id, name: o.name, priceDelta: Number(o.priceDelta), isActive: o.isActive })),
              })),
          };
        }),
      }));
  }
}
