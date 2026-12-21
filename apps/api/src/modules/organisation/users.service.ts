import { Injectable } from '@nestjs/common';
import { ALL_PERMISSION_CODES, PERMISSIONS } from '@roms/shared-types';
import { adminResetPasswordSchema, createUserSchema, roleSchema, updateRoleSchema, updateUserSchema } from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { hashPassword } from '../../common/password';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
  ) {}

  private sanitize(user: any) {
    if (!user) return user;
    const { passwordHash: _ph, mfaSecret: _ms, ...safe } = user;
    return safe;
  }

  private userInclude() {
    return {
      roleAssignments: {
        include: {
          role: { include: { permissions: { include: { permission: { select: { code: true } } } } } },
          outlet: { select: { id: true, name: true, code: true } },
        },
      },
      employee: { select: { id: true, employeeCode: true, fullName: true, outletId: true, designation: true } },
    };
  }

  private shape(user: any) {
    const safe = this.sanitize(user);
    return {
      ...safe,
      roleAssignments: (safe.roleAssignments ?? []).map((a: any) => ({
        id: a.id,
        roleId: a.roleId,
        outletId: a.outletId,
        role: { id: a.role.id, code: a.role.code, name: a.role.name, permissionCodes: a.role.permissions.map((p: any) => p.permission.code) },
        outlet: a.outlet ?? null,
      })),
    };
  }

  async list(ctx: AuthContext, query: Record<string, any>) {
    this.authz.requirePermission(ctx, 'users:read');
    const orgWide = this.authz.isOrgWide(ctx);
    const outlets = await this.authz.getAccessibleOutlets(ctx);
    const outletIds = outlets.map((o) => o.id);
    const where: any = { organizationId: ctx.organizationId };
    if (!orgWide) where.roleAssignments = { some: { outletId: { in: outletIds } } };
    const search = String(query.search ?? '').trim();
    if (search) {
      where.OR = [{ fullName: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }];
    }
    if (query.isActive === 'true') where.isActive = true;
    if (query.isActive === 'false') where.isActive = false;
    const users = await this.prisma.user.findMany({ where, include: this.userInclude(), orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }] });
    return users.map((u) => this.shape(u));
  }

  private async roleMap(organizationId: string) {
    const roles = await this.prisma.role.findMany({ where: { organizationId }, include: { permissions: { include: { permission: { select: { code: true } } } } } });
    return new Map(roles.map((r) => [r.id, { ...r, codes: r.permissions.map((p) => p.permission.code) }]));
  }

  /** Prevent privilege escalation: an actor can only grant permissions they hold at the target scope. */
  private assertCanGrant(ctx: AuthContext, assignments: { roleId: string; outletId: string | null }[], roles: Map<string, any>) {
    const orgWide = this.authz.isOrgWide(ctx);
    for (const a of assignments) {
      const role = roles.get(a.roleId);
      if (!role) badRequest('One of the selected roles does not exist', 'ROLE_NOT_FOUND');
      if (a.outletId === null) {
        if (!orgWide) forbidden('Only organization-wide administrators can grant organization-wide roles', 'PRIVILEGE_ESCALATION');
        for (const code of role.codes) {
          const heldOrgWide = ctx.assignments.some((asg) => asg.outletId === null && asg.permissions.includes(code));
          if (!heldOrgWide) forbidden(`You cannot grant the "${code}" permission because you do not hold it organization-wide`, 'PRIVILEGE_ESCALATION', { permission: code });
        }
      } else {
        if (!this.authz.canAccessOutlet(ctx, a.outletId)) forbidden('You do not have access to one of the selected outlets', 'OUTLET_FORBIDDEN');
        for (const code of role.codes) {
          if (!this.authz.hasPermission(ctx, code, a.outletId)) forbidden(`You cannot grant the "${code}" permission at this outlet because you do not hold it there`, 'PRIVILEGE_ESCALATION', { permission: code });
        }
      }
    }
  }

  /** An actor can only modify/reset a user whose permissions they could themselves grant. */
  private async assertCanManageUser(ctx: AuthContext, target: any, roles: Map<string, any>) {
    const assignments = target.roleAssignments.map((a: any) => ({ roleId: a.roleId, outletId: a.outletId }));
    this.assertCanGrant(ctx, assignments, roles);
  }

  private normalizeAssignments(assignments: { roleId: string; outletId?: string | null }[]) {
    const seen = new Set<string>();
    const out: { roleId: string; outletId: string | null }[] = [];
    for (const a of assignments) {
      const outletId = a.outletId ?? null;
      const key = `${a.roleId}:${outletId ?? 'org'}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ roleId: a.roleId, outletId });
    }
    if (out.length === 0) badRequest('Assign at least one role', 'ASSIGNMENTS_REQUIRED');
    return out;
  }

  async create(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'users:manage');
    const dto = parse(createUserSchema, body);
    const roles = await this.roleMap(ctx.organizationId);
    const assignments = this.normalizeAssignments(dto.assignments);
    this.assertCanGrant(ctx, assignments, roles);
    for (const a of assignments) {
      if (a.outletId) {
        const outlet = await this.prisma.outlet.findFirst({ where: { id: a.outletId, organizationId: ctx.organizationId }, select: { id: true } });
        if (!outlet) badRequest('One of the selected outlets does not exist', 'OUTLET_NOT_FOUND');
      }
    }
    const existing = await this.prisma.user.findFirst({ where: { organizationId: ctx.organizationId, email: dto.email }, select: { id: true } });
    if (existing) conflict('A user with this email already exists', 'EMAIL_IN_USE');
    const passwordHash = await hashPassword(dto.password);
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          organizationId: ctx.organizationId,
          email: dto.email,
          fullName: dto.fullName,
          phone: dto.phone ?? null,
          passwordHash,
          isActive: dto.isActive ?? true,
          roleAssignments: { create: assignments.map((a) => ({ organizationId: ctx.organizationId, roleId: a.roleId, outletId: a.outletId })) },
        },
        include: this.userInclude(),
      });
      await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'user.created', entityType: 'USER', entityId: created.id, after: { email: created.email, fullName: created.fullName, assignments } }, tx);
      return created;
    });
    return this.shape(user);
  }

  async update(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'users:manage');
    const dto = parse(updateUserSchema, body);
    const target = await this.prisma.user.findFirst({ where: { id, organizationId: ctx.organizationId }, include: this.userInclude() });
    if (!target) notFound('User not found');
    const roles = await this.roleMap(ctx.organizationId);
    await this.assertCanManageUser(ctx, target, roles);

    if (id === ctx.userId) {
      if (dto.isActive === false) badRequest('You cannot deactivate your own account', 'SELF_DEACTIVATION');
      if (dto.assignments !== undefined) badRequest('You cannot change your own role assignments', 'SELF_ROLE_CHANGE');
    }
    let assignments: { roleId: string; outletId: string | null }[] | null = null;
    if (dto.assignments !== undefined) {
      assignments = this.normalizeAssignments(dto.assignments);
      this.assertCanGrant(ctx, assignments, roles);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const data: Record<string, unknown> = {};
      if (dto.fullName !== undefined) data.fullName = dto.fullName;
      if (dto.phone !== undefined) data.phone = dto.phone ?? null;
      if (dto.isActive !== undefined) data.isActive = dto.isActive;
      if (Object.keys(data).length > 0) await tx.user.update({ where: { id }, data: data as any });
      if (assignments) {
        await tx.userRoleAssignment.deleteMany({ where: { userId: id } });
        for (const a of assignments) await tx.userRoleAssignment.create({ data: { organizationId: ctx.organizationId, userId: id, roleId: a.roleId, outletId: a.outletId } });
        // If the user was deactivated or their scope changed, revoke sessions so changes take effect immediately.
        await tx.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      if (dto.isActive === false) await tx.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'user.updated', entityType: 'USER', entityId: id, before: { fullName: target.fullName, isActive: target.isActive, assignments: target.roleAssignments.map((a: any) => ({ roleId: a.roleId, outletId: a.outletId })) }, after: { ...data, ...(assignments ? { assignments } : {}) } }, tx);
      return tx.user.findUniqueOrThrow({ where: { id }, include: this.userInclude() });
    });
    return this.shape(updated);
  }

  async resetPassword(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'users:manage');
    const dto = parse(adminResetPasswordSchema, body);
    const target = await this.prisma.user.findFirst({ where: { id, organizationId: ctx.organizationId }, include: this.userInclude() });
    if (!target) notFound('User not found');
    const roles = await this.roleMap(ctx.organizationId);
    await this.assertCanManageUser(ctx, target, roles);
    const passwordHash = await hashPassword(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true } });
      await tx.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'user.password_reset_by_admin', entityType: 'USER', entityId: id }, tx);
    });
    return { success: true, message: 'Password has been reset. The user must change it after signing in.' };
  }

  // ───────────────────────────── roles ─────────────────────────────

  async listPermissions(ctx: AuthContext) {
    this.authz.requireAnyPermission(ctx, ['roles:read', 'users:read']);
    return PERMISSIONS.map((p) => ({ ...p }));
  }

  async listRoles(ctx: AuthContext) {
    this.authz.requirePermission(ctx, 'roles:read');
    const roles = await this.prisma.role.findMany({
      where: { organizationId: ctx.organizationId },
      include: {
        permissions: { include: { permission: { select: { code: true, module: true } } } },
        _count: { select: { assignments: true } },
      },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });
    return roles.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      permissionCodes: r.permissions.map((p) => p.permission.code).sort(),
      permissionModules: r.permissions.map((p) => p.permission.module),
      assignmentsCount: r._count.assignments,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }

  private async validatePermissionCodes(ctx: AuthContext, codes: string[]) {
    const unique = Array.from(new Set(codes));
    const valid = new Set(ALL_PERMISSION_CODES as readonly string[]);
    const unknown = unique.filter((c) => !valid.has(c));
    if (unknown.length > 0) badRequest(`Unknown permission codes: ${unknown.join(', ')}`, 'UNKNOWN_PERMISSION');
    for (const code of unique) {
      if (!this.authz.hasPermission(ctx, code)) forbidden(`You cannot grant the "${code}" permission because you do not hold it`, 'PRIVILEGE_ESCALATION', { permission: code });
    }
    const permissions = await this.prisma.permission.findMany({ where: { code: { in: unique } }, select: { id: true, code: true } });
    const found = new Set(permissions.map((p) => p.code));
    const missing = unique.filter((c) => !found.has(c));
    if (missing.length > 0) badRequest(`Permissions not initialised in the database: ${missing.join(', ')}`, 'PERMISSION_NOT_SEEDED');
    return permissions;
  }

  private shapeRole(role: any) {
    return {
      id: role.id,
      code: role.code,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      permissionCodes: (role.permissions ?? []).map((p: any) => p.permission.code).sort(),
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
    };
  }

  async createRole(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'roles:manage');
    const dto = parse(roleSchema, body);
    const dup = await this.prisma.role.findFirst({ where: { organizationId: ctx.organizationId, code: dto.code }, select: { id: true } });
    if (dup) conflict(`A role with code "${dto.code}" already exists`, 'ROLE_CODE_IN_USE');
    const permissions = await this.validatePermissionCodes(ctx, dto.permissionCodes);
    const role = await this.prisma.$transaction(async (tx) => {
      const created = await tx.role.create({
        data: {
          organizationId: ctx.organizationId,
          code: dto.code,
          name: dto.name,
          description: dto.description ?? null,
          isSystem: false,
          permissions: { create: permissions.map((p) => ({ permissionId: p.id })) },
        },
        include: { permissions: { include: { permission: { select: { code: true } } } } },
      });
      await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'role.created', entityType: 'ROLE', entityId: created.id, after: { code: created.code, name: created.name, permissions: dto.permissionCodes } }, tx);
      return created;
    });
    return this.shapeRole(role);
  }

  async updateRole(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'roles:manage');
    const dto = parse(updateRoleSchema, body);
    const role = await this.prisma.role.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { permissions: { include: { permission: { select: { code: true } } } } } });
    if (!role) notFound('Role not found');
    if (role.code === 'owner') forbidden('The built-in owner role cannot be modified', 'SYSTEM_ROLE_LOCKED');
    let permissions: { id: string; code: string }[] | null = null;
    if (dto.permissionCodes !== undefined) {
      // Removing a permission does not require holding it; adding one does.
      const current = new Set(role.permissions.map((p) => p.permission.code));
      const added = dto.permissionCodes.filter((c) => !current.has(c));
      if (added.length > 0) await this.validatePermissionCodes(ctx, added);
      const unique = Array.from(new Set(dto.permissionCodes));
      const valid = new Set(ALL_PERMISSION_CODES as readonly string[]);
      const unknown = unique.filter((c) => !valid.has(c));
      if (unknown.length > 0) badRequest(`Unknown permission codes: ${unknown.join(', ')}`, 'UNKNOWN_PERMISSION');
      permissions = await this.prisma.permission.findMany({ where: { code: { in: unique } }, select: { id: true, code: true } });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const data: Record<string, unknown> = {};
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.description !== undefined) data.description = dto.description ?? null;
      if (Object.keys(data).length > 0) await tx.role.update({ where: { id }, data: data as any });
      if (permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        for (const p of permissions) await tx.rolePermission.create({ data: { roleId: id, permissionId: p.id } });
      }
      await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'role.updated', entityType: 'ROLE', entityId: id, before: { name: role.name, permissions: role.permissions.map((p) => p.permission.code) }, after: { name: dto.name ?? role.name, permissions: permissions ? permissions.map((p) => p.code) : undefined } }, tx);
      return tx.role.findUniqueOrThrow({ where: { id }, include: { permissions: { include: { permission: { select: { code: true } } } } } });
    });
    return this.shapeRole(updated);
  }

  async deleteRole(ctx: AuthContext, id: string) {
    this.authz.requirePermission(ctx, 'roles:manage');
    const role = await this.prisma.role.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { _count: { select: { assignments: true } } } });
    if (!role) notFound('Role not found');
    if (role.isSystem) forbidden('System role templates cannot be deleted (you can edit their permissions instead)', 'SYSTEM_ROLE_LOCKED');
    if (role._count.assignments > 0) conflict('This role is still assigned to users. Reassign them before deleting it.', 'ROLE_IN_USE');
    await this.prisma.role.delete({ where: { id } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'role.deleted', entityType: 'ROLE', entityId: id, before: { code: role.code, name: role.name } });
    return { success: true };
  }
}
