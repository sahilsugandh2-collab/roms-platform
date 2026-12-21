import { Injectable } from '@nestjs/common';
import {
  checklistRunCreateSchema,
  checklistRunSubmitSchema,
  checklistTemplateSchema,
  checklistVerifySchema,
} from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { NotificationsService } from '../../common/notifications/notifications.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { dateKeyInTz, dateOnly, dateRangeFilter } from '../../common/dates';

@Injectable()
export class QualityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────────── templates ─────────────────────────────

  async listTemplates(ctx: AuthContext, query: Record<string, any> = {}) {
    this.authz.requirePermission(ctx, 'quality:read');
    const where: any = { organizationId: ctx.organizationId };
    if (query.outletId) {
      this.authz.requireOutlet(ctx, String(query.outletId), 'quality:read');
      where.OR = [{ outletId: String(query.outletId) }, { outletId: null }];
    } else if (!this.authz.isOrgWide(ctx)) {
      where.OR = [{ outletId: { in: this.authz.getAccessibleOutlets(ctx) } }, { outletId: null }];
    }
    if (query.active === 'true') where.isActive = true;
    if (query.category) where.category = String(query.category);
    const templates = await this.prisma.checklistTemplate.findMany({
      where,
      orderBy: [{ category: 'asc' }, { title: 'asc' }],
      include: {
        outlet: { select: { id: true, name: true, code: true } },
        assigneeRole: { select: { id: true, name: true } },
        items: { orderBy: { sortOrder: 'asc' } },
        _count: { select: { runs: true } },
      },
    });
    return templates;
  }

  async getTemplate(ctx: AuthContext, id: string) {
    const t = await this.prisma.checklistTemplate.findFirst({
      where: { id, organizationId: ctx.organizationId },
      include: {
        outlet: { select: { id: true, name: true, code: true } },
        assigneeRole: { select: { id: true, name: true } },
        items: { orderBy: { sortOrder: 'asc' } },
        _count: { select: { runs: true } },
      },
    });
    if (!t) notFound('Checklist template not found');
    if (t.outletId) this.authz.requirePermission(ctx, 'quality:read', t.outletId);
    else this.authz.requirePermission(ctx, 'quality:read');
    return t;
  }

  private async validateTemplateRefs(ctx: AuthContext, outletId: string | null, assigneeRoleId: string | null) {
    if (outletId) await this.authz.requireOutlet(ctx, outletId, 'quality:manage');
    if (assigneeRoleId) {
      const role = await this.prisma.role.findFirst({ where: { id: assigneeRoleId, organizationId: ctx.organizationId }, select: { id: true } });
      if (!role) badRequest('Assigned role not found', 'ROLE_NOT_FOUND');
    }
  }

  async createTemplate(ctx: AuthContext, body: unknown) {
    const dto = parse(checklistTemplateSchema, body);
    this.authz.requirePermission(ctx, 'quality:manage', dto.outletId ?? undefined);
    await this.validateTemplateRefs(ctx, dto.outletId, dto.assigneeRoleId);
    const dup = await this.prisma.checklistTemplate.findFirst({ where: { organizationId: ctx.organizationId, outletId: dto.outletId, title: dto.title }, select: { id: true } });
    if (dup) conflict(`A checklist template titled "${dto.title}" already exists`, 'CHECKLIST_TEMPLATE_EXISTS');
    const created = await this.prisma.$transaction(async (tx) => {
      const t = await tx.checklistTemplate.create({
        data: {
          organizationId: ctx.organizationId,
          outletId: dto.outletId,
          title: dto.title,
          description: dto.description ?? null,
          category: dto.category,
          frequency: dto.frequency,
          assigneeRoleId: dto.assigneeRoleId,
          isActive: dto.isActive,
          createdByUserId: ctx.userId,
          items: { create: dto.items.map((it, idx) => ({ label: it.label, requiresPhoto: it.requiresPhoto, requiresValue: it.requiresValue, valueUnit: it.valueUnit ?? null, sortOrder: idx })) },
        },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'checklist_template.created', entityType: 'CHECKLIST_TEMPLATE', entityId: t.id, after: { title: t.title, category: t.category, items: dto.items.length } }, tx);
      return t;
    });
    return this.getTemplate(ctx, created.id);
  }

  async updateTemplate(ctx: AuthContext, id: string, body: unknown) {
    const existing = await this.prisma.checklistTemplate.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { _count: { select: { runs: true } } } });
    if (!existing) notFound('Checklist template not found');
    this.authz.requirePermission(ctx, 'quality:manage', existing.outletId ?? undefined);
    const raw = (body ?? {}) as Record<string, any>;
    const dto = parse(checklistTemplateSchema, {
      outletId: raw.outletId !== undefined ? raw.outletId : existing.outletId,
      title: raw.title ?? existing.title,
      description: raw.description !== undefined ? raw.description : existing.description,
      category: raw.category ?? existing.category,
      frequency: raw.frequency ?? existing.frequency,
      assigneeRoleId: raw.assigneeRoleId !== undefined ? raw.assigneeRoleId : existing.assigneeRoleId,
      isActive: raw.isActive ?? existing.isActive,
      items: raw.items, // items are required so structure changes stay explicit
    });
    await this.validateTemplateRefs(ctx, dto.outletId, dto.assigneeRoleId);
    if (existing._count.runs > 0 && raw.items) {
      // Keep labels stable for historical runs: snapshot labels live on run items, so structure edits are safe.
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const t = await tx.checklistTemplate.update({
        where: { id },
        data: { outletId: dto.outletId, title: dto.title, description: dto.description ?? null, category: dto.category, frequency: dto.frequency, assigneeRoleId: dto.assigneeRoleId, isActive: dto.isActive },
      });
      if (raw.items) {
        // Template items referenced by any run item cannot be deleted (FK restrict); rebuild only when untouched.
        const oldItems = await tx.checklistTemplateItem.findMany({ where: { templateId: id }, include: { _count: { select: { runItems: true } } } });
        const used = oldItems.filter((o) => o._count.runItems > 0);
        if (used.length > 0) {
          // Match by label and update in place, keep old ones; add new labels.
          for (let idx = 0; idx < dto.items.length; idx++) {
            const it = dto.items[idx];
            const match = oldItems.find((o) => o.label === it.label);
            if (match) {
              await tx.checklistTemplateItem.update({ where: { id: match.id }, data: { requiresPhoto: it.requiresPhoto, requiresValue: it.requiresValue, valueUnit: it.valueUnit ?? null, sortOrder: idx } });
            } else {
              await tx.checklistTemplateItem.create({ data: { templateId: id, label: it.label, requiresPhoto: it.requiresPhoto, requiresValue: it.requiresValue, valueUnit: it.valueUnit ?? null, sortOrder: idx } });
            }
          }
          const keepLabels = new Set(dto.items.map((i) => i.label));
          for (const o of oldItems) if (!keepLabels.has(o.label) && o._count.runItems === 0) await tx.checklistTemplateItem.delete({ where: { id: o.id } });
        } else {
          await tx.checklistTemplateItem.deleteMany({ where: { templateId: id } });
          for (let idx = 0; idx < dto.items.length; idx++) {
            const it = dto.items[idx];
            await tx.checklistTemplateItem.create({ data: { templateId: id, label: it.label, requiresPhoto: it.requiresPhoto, requiresValue: it.requiresValue, valueUnit: it.valueUnit ?? null, sortOrder: idx } });
          }
        }
      }
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'checklist_template.updated', entityType: 'CHECKLIST_TEMPLATE', entityId: id, before: { title: existing.title, category: existing.category, isActive: existing.isActive }, after: { title: t.title, category: t.category, isActive: t.isActive } }, tx);
      return t;
    });
    return this.getTemplate(ctx, updated.id);
  }

  async removeTemplate(ctx: AuthContext, id: string) {
    const existing = await this.prisma.checklistTemplate.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { _count: { select: { runs: true } } } });
    if (!existing) notFound('Checklist template not found');
    this.authz.requirePermission(ctx, 'quality:manage', existing.outletId ?? undefined);
    if (existing._count.runs > 0) conflict('This template has runs against it and cannot be deleted. Deactivate it instead.', 'TEMPLATE_IN_USE');
    await this.prisma.checklistTemplate.delete({ where: { id } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: existing.outletId, userId: ctx.userId, action: 'checklist_template.deleted', entityType: 'CHECKLIST_TEMPLATE', entityId: id, before: { title: existing.title } });
    return { success: true };
  }

  // ───────────────────────────── runs ─────────────────────────────

  private shapeRun(run: any, names: Map<string, string>) {
    return {
      ...run,
      startedByName: run.startedByUserId ? names.get(run.startedByUserId) ?? null : null,
      submittedByName: run.submittedByUserId ? names.get(run.submittedByUserId) ?? null : null,
      verifiedByName: run.verifiedByUserId ? names.get(run.verifiedByUserId) ?? null : null,
    };
  }

  private async namesFor(rows: any[]) {
    const ids = Array.from(new Set(rows.flatMap((r) => [r.startedByUserId, r.submittedByUserId, r.verifiedByUserId]).filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
    return new Map(users.map((u) => [u.id, u.fullName]));
  }

  async listRuns(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'quality:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = { in: String(query.status).split(',').map((s) => s.trim()).filter(Boolean) };
    if (query.templateId) where.templateId = String(query.templateId);
    if (query.category) where.template = { category: String(query.category) };
    if (query.date) where.runDate = dateOnly(String(query.date));
    else {
      const range = dateRangeFilter(query.from, query.to);
      if (range) where.runDate = range;
    }
    if (query.assignedToMe === 'true') {
      const empId = ctx.employee?.id;
      where.OR = [{ assignedToEmployeeId: empId ?? '00000000-0000-0000-0000-000000000000' }, { submittedByUserId: ctx.userId }];
    }
    const rows = await this.prisma.checklistRun.findMany({
      where,
      orderBy: [{ runDate: 'desc' }, { createdAt: 'desc' }],
      take: 300,
      include: {
        template: { select: { id: true, title: true, category: true, frequency: true, description: true } },
        outlet: { select: { id: true, name: true, code: true } },
        assignedEmployee: { select: { id: true, fullName: true, employeeCode: true } },
        items: true,
      },
    });
    const names = await this.namesFor(rows);
    const view = rows.map((r) => {
      const total = r.items.length;
      const done = r.items.filter((i) => i.result).length;
      const failed = r.items.filter((i) => i.result === 'NOT_OK').length;
      return { ...this.shapeRun(r, names), totalItems: total, completedItems: done, failedItems: failed };
    });
    return view;
  }

  async getRun(ctx: AuthContext, id: string) {
    const run = await this.prisma.checklistRun.findFirst({
      where: { id, organizationId: ctx.organizationId },
      include: {
        template: { select: { id: true, title: true, category: true, frequency: true, description: true } },
        outlet: { select: { id: true, name: true, code: true } },
        assignedEmployee: { select: { id: true, fullName: true, employeeCode: true } },
        items: { include: { templateItem: { select: { sortOrder: true, requiresPhoto: true, requiresValue: true, valueUnit: true } } } },
      },
    });
    if (!run) notFound('Checklist run not found');
    this.authz.requirePermission(ctx, 'quality:read', run.outletId);
    const names = await this.namesFor([run]);
    const items = run.items
      .slice()
      .sort((a, b) => a.templateItem.sortOrder - b.templateItem.sortOrder)
      .map((i) => ({ id: i.id, runId: i.runId, templateItemId: i.templateItemId, label: i.label, result: i.result, value: i.value, remarks: i.remarks, photoUrl: i.photoUrl, requiresPhoto: i.templateItem.requiresPhoto, requiresValue: i.templateItem.requiresValue, valueUnit: i.templateItem.valueUnit }));
    return { ...this.shapeRun(run, names), items };
  }

  async createRun(ctx: AuthContext, body: unknown) {
    const dto = parse(checklistRunCreateSchema, body);
    this.authz.requirePermission(ctx, 'quality:manage', dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId, 'quality:manage');
    const template = await this.prisma.checklistTemplate.findFirst({ where: { id: dto.templateId, organizationId: ctx.organizationId }, include: { items: { orderBy: { sortOrder: 'asc' } } } });
    if (!template) badRequest('Checklist template not found', 'TEMPLATE_NOT_FOUND');
    if (!template.isActive) badRequest('This checklist template is inactive', 'TEMPLATE_INACTIVE');
    if (template.outletId && template.outletId !== dto.outletId) badRequest('This checklist template belongs to a different outlet', 'TEMPLATE_OUTLET_MISMATCH');
    if (dto.assignedToEmployeeId) {
      const emp = await this.prisma.employee.findFirst({ where: { id: dto.assignedToEmployeeId, organizationId: ctx.organizationId } });
      if (!emp) badRequest('Assigned employee not found', 'EMPLOYEE_NOT_FOUND');
      if (emp.employmentStatus === 'EXITED') badRequest('Cannot assign a checklist to an employee who has exited', 'EMPLOYEE_EXITED');
    }
    const runDate = dateOnly(dto.runDate ?? dateKeyInTz(new Date()));
    const dup = await this.prisma.checklistRun.findUnique({ where: { templateId_outletId_runDate: { templateId: template.id, outletId: dto.outletId, runDate } } });
    if (dup) conflict(`This checklist was already generated for ${runDate.toISOString().slice(0, 10)} at this outlet`, 'CHECKLIST_RUN_EXISTS');
    const run = await this.prisma.$transaction(async (tx) => {
      const r = await tx.checklistRun.create({
        data: {
          organizationId: ctx.organizationId,
          outletId: dto.outletId,
          templateId: template.id,
          runDate,
          status: 'PENDING',
          assignedToEmployeeId: dto.assignedToEmployeeId,
          items: { create: template.items.map((i) => ({ templateItemId: i.id, label: i.label })) },
        },
      });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'checklist_run.created', entityType: 'CHECKLIST_RUN', entityId: r.id, after: { templateId: template.id, title: template.title, runDate: runDate.toISOString().slice(0, 10) } }, tx);
      return r;
    });
    return this.getRun(ctx, run.id);
  }

  async startRun(ctx: AuthContext, id: string) {
    const run = await this.prisma.checklistRun.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!run) notFound('Checklist run not found');
    this.authz.requirePermission(ctx, 'quality:read', run.outletId);
    this.authz.requireAnyPermission(ctx, ['quality:manage', 'quality:verify'], run.outletId);
    if (run.status !== 'PENDING') conflict(`Only a pending checklist can be started (current status: ${run.status.toLowerCase()})`, 'RUN_NOT_PENDING');
    const res = await this.prisma.checklistRun.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'IN_PROGRESS', startedByUserId: ctx.userId } });
    if (res.count === 0) conflict('This checklist was already started', 'RUN_NOT_PENDING');
    await this.audit.log({ organizationId: ctx.organizationId, outletId: run.outletId, userId: ctx.userId, action: 'checklist_run.started', entityType: 'CHECKLIST_RUN', entityId: id, before: { status: 'PENDING' }, after: { status: 'IN_PROGRESS' } });
    return this.getRun(ctx, id);
  }

  async submitRun(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(checklistRunSubmitSchema, body);
    const run = await this.prisma.checklistRun.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!run) notFound('Checklist run not found');
    this.authz.requirePermission(ctx, 'quality:manage', run.outletId);
    if (run.status !== 'PENDING' && run.status !== 'IN_PROGRESS') conflict(`This checklist is already ${run.status.toLowerCase().replace(/_/g, ' ')}`, 'RUN_NOT_OPEN');
    const isAssigned = !!ctx.employee?.id && ctx.employee.id === run.assignedToEmployeeId;
    if (run.assignedToEmployeeId && !isAssigned && !this.authz.isOrgWide(ctx)) {
      // Managers with quality:manage at the outlet may submit on behalf only when unassigned; otherwise keep ownership clear.
      forbidden('This checklist is assigned to another employee', 'NOT_CHECKLIST_ASSIGNEE');
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.checklistRun.findUniqueOrThrow({ where: { id }, include: { items: { include: { templateItem: true } } } });
      if (fresh.status !== 'PENDING' && fresh.status !== 'IN_PROGRESS') conflict('This checklist was already submitted', 'RUN_NOT_OPEN');
      const itemMap = new Map(fresh.items.map((i) => [i.id, i]));
      const seen = new Set<string>();
      for (const it of dto.items) {
        const target = itemMap.get(it.runItemId);
        if (!target) badRequest('One of the submitted items does not belong to this checklist', 'RUN_ITEM_NOT_FOUND');
        if (seen.has(it.runItemId)) badRequest('Duplicate checklist item in submission', 'DUPLICATE_RUN_ITEM');
        seen.add(it.runItemId);
        if (target.templateItem.requiresValue && it.result === 'OK' && !it.value?.trim()) badRequest(`"${target.label}" requires a reading/value`, 'VALUE_REQUIRED', { runItemId: target.id });
        if (target.templateItem.requiresPhoto && it.result === 'NOT_OK' && !it.photoUrl?.trim()) badRequest(`"${target.label}" needs a photo when marked not OK`, 'PHOTO_REQUIRED', { runItemId: target.id });
        if (it.photoUrl && !it.photoUrl.startsWith('/uploads/') && !/^https?:\/\//i.test(it.photoUrl)) badRequest('photoUrl must be an uploaded file path or an http(s) URL', 'INVALID_PHOTO_URL');
      }
      // Require every item to have a result on submission.
      const missing = fresh.items.filter((i) => { const s = dto.items.find((x) => x.runItemId === i.id); return !s; });
      if (missing.length > 0) badRequest(`${missing.length} checklist item(s) have not been answered`, 'INCOMPLETE_CHECKLIST', { missing: missing.map((m) => ({ id: m.id, label: m.label })) });
      for (const it of dto.items) {
        await tx.checklistRunItem.update({ where: { id: it.runItemId }, data: { result: it.result, value: it.value?.trim() || null, remarks: it.remarks || null, photoUrl: it.photoUrl || null } });
      }
      const res = await tx.checklistRun.updateMany({ where: { id, status: { in: ['PENDING', 'IN_PROGRESS'] } }, data: { status: 'SUBMITTED', submittedByUserId: ctx.userId, submittedAt: new Date(), notes: dto.notes ?? null } });
      if (res.count === 0) conflict('This checklist was already submitted', 'RUN_NOT_OPEN');
      await this.audit.log({ organizationId: ctx.organizationId, outletId: run.outletId, userId: ctx.userId, action: 'checklist_run.submitted', entityType: 'CHECKLIST_RUN', entityId: id, before: { status: fresh.status }, after: { status: 'SUBMITTED', items: dto.items.length, failures: dto.items.filter((x) => x.result === 'NOT_OK').length } }, tx);
      return { failures: dto.items.filter((x) => x.result === 'NOT_OK').length };
    });
    await this.notifications.notifyByPermission(ctx.organizationId, run.outletId, 'quality:verify', {
      type: 'CHECKLIST_VERIFICATION_REQUIRED',
      title: 'Checklist submitted for verification',
      body: `${result.failures > 0 ? `${result.failures} item(s) marked NOT OK. ` : 'All items answered. '}Review and verify the run.`,
      link: `/quality?run=${id}`,
      entityType: 'CHECKLIST_RUN',
      entityId: id,
      severity: result.failures > 0 ? 'WARNING' : 'INFO',
    }, { excludeUserIds: [ctx.userId] });
    return this.getRun(ctx, id);
  }

  async verifyRun(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(checklistVerifySchema, body);
    const run = await this.prisma.checklistRun.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!run) notFound('Checklist run not found');
    this.authz.requirePermission(ctx, 'quality:verify', run.outletId);
    if (run.status !== 'SUBMITTED') conflict(`Only a submitted checklist can be verified (current status: ${run.status.toLowerCase().replace(/_/g, ' ')})`, 'RUN_NOT_SUBMITTED');
    if (run.submittedByUserId) this.authz.assertNotRequester(ctx.userId, run.submittedByUserId, 'verify');
    const status = dto.decision === 'VERIFY' ? 'VERIFIED' : 'REJECTED';
    const updated = await this.prisma.$transaction(async (tx) => {
      const res = await tx.checklistRun.updateMany({ where: { id, status: 'SUBMITTED' }, data: { status, verifiedByUserId: ctx.userId, verifiedAt: new Date(), verificationNote: dto.note ?? null } });
      if (res.count === 0) conflict('This checklist was already verified', 'RUN_NOT_SUBMITTED');
      await this.audit.log({ organizationId: ctx.organizationId, outletId: run.outletId, userId: ctx.userId, action: dto.decision === 'VERIFY' ? 'checklist_run.verified' : 'checklist_run.rejected', entityType: 'CHECKLIST_RUN', entityId: id, before: { status: 'SUBMITTED' }, after: { status }, reason: dto.note ?? null }, tx);
      return tx.checklistRun.findUniqueOrThrow({ where: { id } });
    });
    if (run.submittedByUserId) {
      await this.notifications.notifyUsers([run.submittedByUserId], ctx.organizationId, run.outletId, {
        type: 'CHECKLIST_DECIDED',
        title: `Checklist ${status.toLowerCase()}`,
        body: `${status === 'VERIFIED' ? 'Your checklist was verified.' : 'Your checklist was returned.'}${dto.note ? ' Note: ' + dto.note : ''}`,
        link: `/quality?run=${id}`,
        entityType: 'CHECKLIST_RUN',
        entityId: id,
        severity: status === 'VERIFIED' ? 'INFO' : 'WARNING',
      });
    }
    return this.getRun(ctx, updated.id);
  }
}
