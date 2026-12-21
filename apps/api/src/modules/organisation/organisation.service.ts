import { Injectable } from '@nestjs/common';
import { createOutletSchema, updateOrganizationSchema, updateOutletSchema, updateOutletSettingsSchema } from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { conflict, forbidden, notFound } from '../../common/errors';
import { parse } from '../../common/zod';

const DEFAULT_OUTLET_SETTINGS = {
  consumptionTrigger: 'READY',
  discountLimitPercent: 25,
  delayedOrderMinutes: 20,
  stockAdjustmentApprovalThreshold: 5000,
  enableQrOrdering: true,
  enableQrPayment: false,
  qrPayBeforeSubmit: false,
  lowStockAlerts: true,
  receiptFooter: 'Thank you for dining with us!',
  qrPaymentNote: 'Please pay at the counter or ask your server for a payment link.',
};

const DEFAULT_TAX_CONFIG = { pricesIncludeTax: false, roundOff: false, defaultTaxRate: 5, serviceChargePercent: 0 };

@Injectable()
export class OrganisationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
  ) {}

  async getOrganization(ctx: AuthContext) {
    this.authz.requirePermission(ctx, 'settings:read');
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const outlets = await this.authz.getAccessibleOutlets(ctx);
    return { ...org, accessibleOutlets: outlets };
  }

  async listOutlets(ctx: AuthContext) {
    return this.authz.getAccessibleOutlets(ctx);
  }

  async getOutlet(ctx: AuthContext, id: string) {
    this.authz.requireOutlet(ctx, id);
    const outlet = await this.prisma.outlet.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!outlet) notFound('Outlet not found');
    return outlet;
  }

  async createOutlet(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'outlets:manage');
    const dto = parse(createOutletSchema, body);
    const existing = await this.prisma.outlet.findFirst({ where: { organizationId: ctx.organizationId, code: dto.code }, select: { id: true } });
    if (existing) conflict(`An outlet with code ${dto.code} already exists`, 'OUTLET_CODE_IN_USE');
    const outlet = await this.prisma.$transaction(async (tx) => {
      const created = await tx.outlet.create({
        data: {
          organizationId: ctx.organizationId,
          name: dto.name,
          code: dto.code,
          address: dto.address ?? null,
          city: dto.city ?? null,
          state: dto.state ?? null,
          pincode: dto.pincode ?? null,
          phone: dto.phone ?? null,
          email: dto.email || null,
          timezone: dto.timezone || 'Asia/Kolkata',
          businessHours: dto.businessHours ?? {},
          taxConfig: { ...DEFAULT_TAX_CONFIG, ...(dto.taxConfig ?? {}) },
          settings: { ...DEFAULT_OUTLET_SETTINGS, ...(dto.settings ?? {}) },
          isActive: dto.isActive ?? true,
        },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: created.id, userId: ctx.userId, action: 'outlet.created', entityType: 'OUTLET', entityId: created.id, after: { name: created.name, code: created.code } }, tx);
      return created;
    });
    return outlet;
  }

  async updateOutlet(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'outlets:manage');
    const dto = parse(updateOutletSchema, body);
    const outlet = await this.prisma.outlet.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!outlet) notFound('Outlet not found');
    if (dto.code && dto.code !== outlet.code) {
      const dup = await this.prisma.outlet.findFirst({ where: { organizationId: ctx.organizationId, code: dto.code, id: { not: id } }, select: { id: true } });
      if (dup) conflict(`An outlet with code ${dto.code} already exists`, 'OUTLET_CODE_IN_USE');
    }
    const data: Record<string, unknown> = {};
    for (const key of ['name', 'code', 'address', 'city', 'state', 'pincode', 'phone', 'timezone', 'isActive'] as const) {
      if (dto[key] !== undefined) data[key] = dto[key];
    }
    if (dto.email !== undefined) data.email = dto.email || null;
    if (dto.businessHours !== undefined) data.businessHours = dto.businessHours;
    if (dto.taxConfig !== undefined) data.taxConfig = { ...((outlet.taxConfig as object) ?? {}), ...dto.taxConfig };
    if (dto.settings !== undefined) data.settings = { ...((outlet.settings as object) ?? {}), ...dto.settings };
    const updated = await this.prisma.outlet.update({ where: { id }, data: data as any });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: id, userId: ctx.userId, action: 'outlet.updated', entityType: 'OUTLET', entityId: id, before: { name: outlet.name, taxConfig: outlet.taxConfig, settings: outlet.settings }, after: { name: updated.name, taxConfig: updated.taxConfig, settings: updated.settings } });
    return updated;
  }

  async updateOutletSettings(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(updateOutletSettingsSchema, body);
    this.authz.requirePermission(ctx, 'settings:manage', id);
    const outlet = await this.prisma.outlet.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!outlet) notFound('Outlet not found');
    const before = (outlet.settings as Record<string, unknown>) ?? {};
    const merged = { ...before, ...dto };
    const updated = await this.prisma.outlet.update({ where: { id }, data: { settings: merged as any }, select: { id: true, name: true, settings: true, taxConfig: true } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: id, userId: ctx.userId, action: 'outlet.settings_updated', entityType: 'OUTLET', entityId: id, before, after: merged });
    return updated;
  }

  async updateOrganization(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'settings:manage');
    if (!this.authz.isOrgWide(ctx)) forbidden('Only organization-wide administrators can change organization settings', 'ORG_ADMIN_REQUIRED');
    const dto = parse(updateOrganizationSchema, body);
    const before = await this.prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const data: Record<string, unknown> = {};
    for (const key of ['name', 'legalName', 'phone', 'address', 'gstin', 'currency', 'timezone'] as const) {
      if (dto[key] !== undefined) data[key] = dto[key];
    }
    if (dto.email !== undefined) data.email = dto.email || null;
    if (dto.settings !== undefined) data.settings = { ...((before.settings as object) ?? {}), ...dto.settings };
    const updated = await this.prisma.organization.update({ where: { id: ctx.organizationId }, data: data as any });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'organization.updated', entityType: 'ORGANIZATION', entityId: ctx.organizationId, before: { name: before.name, gstin: before.gstin, settings: before.settings }, after: { name: updated.name, gstin: updated.gstin, settings: updated.settings } });
    return updated;
  }
}
