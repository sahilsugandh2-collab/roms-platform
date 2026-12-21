import { createParamDecorator, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';
import { forbidden } from '../errors';

export interface AssignmentInfo {
  roleId: string;
  roleCode: string;
  roleName: string;
  outletId: string | null;
  permissions: string[];
}

export interface AuthContext {
  sessionId: string;
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  via: 'cookie' | 'bearer';
  assignments: AssignmentInfo[];
  employee: { id: string; outletId: string | null; stationId: string | null; departmentId: string | null } | null;
}

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const CurrentAuth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest();
  if (!req.auth) forbidden('Authentication context is missing', 'UNAUTHORIZED');
  return req.auth as AuthContext;
});

/** Optional auth (may be null on public endpoints). */
export const OptionalAuth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext | null => {
  const req = ctx.switchToHttp().getRequest();
  return (req.auth as AuthContext | undefined) ?? null;
});

export interface OutletScope {
  outletIds: string[];
  outlets: { id: string; name: string; code: string; timezone: string }[];
}

@Injectable()
export class AuthzService {
  constructor(private readonly prisma: PrismaService, private readonly reflector: Reflector) {}

  /** Effective permission check. When outletId is given, only assignments covering that outlet count. */
  hasPermission(ctx: AuthContext, code: string, outletId?: string | null): boolean {
    return ctx.assignments.some((a) => {
      if (!a.permissions.includes(code)) return false;
      if (!outletId) return true;
      return a.outletId === null || a.outletId === outletId;
    });
  }

  hasAnyPermission(ctx: AuthContext, codes: string[], outletId?: string | null): boolean {
    return codes.some((c) => this.hasPermission(ctx, c, outletId));
  }

  requirePermission(ctx: AuthContext, code: string, outletId?: string | null, message?: string): void {
    if (!this.hasPermission(ctx, code, outletId)) {
      if (outletId && !this.canAccessOutlet(ctx, outletId)) {
        forbidden('You do not have access to this outlet', 'OUTLET_FORBIDDEN');
      }
      forbidden(message ?? `Missing required permission: ${code}`, 'PERMISSION_DENIED', { permission: code });
    }
  }

  requireAnyPermission(ctx: AuthContext, codes: string[], outletId?: string | null): void {
    if (!this.hasAnyPermission(ctx, codes, outletId)) {
      if (outletId && !this.canAccessOutlet(ctx, outletId)) {
        forbidden('You do not have access to this outlet', 'OUTLET_FORBIDDEN');
      }
      forbidden(`Missing required permission: one of ${codes.join(', ')}`, 'PERMISSION_DENIED', { permissions: codes });
    }
  }

  isOrgWide(ctx: AuthContext): boolean {
    return ctx.assignments.some((a) => a.outletId === null);
  }

  canAccessOutlet(ctx: AuthContext, outletId: string): boolean {
    return ctx.assignments.some((a) => a.outletId === null || a.outletId === outletId);
  }

  /** Access check + optional permission check for a specific outlet. */
  requireOutlet(ctx: AuthContext, outletId: string, code?: string): void {
    if (!this.canAccessOutlet(ctx, outletId)) {
      forbidden('You do not have access to this outlet', 'OUTLET_FORBIDDEN');
    }
    if (code) this.requirePermission(ctx, code, outletId);
  }

  async getAccessibleOutlets(ctx: AuthContext): Promise<{ id: string; name: string; code: string; timezone: string }[]> {
    const orgWide = this.isOrgWide(ctx);
    const outletIds = Array.from(new Set(ctx.assignments.map((a) => a.outletId).filter((x): x is string => !!x)));
    if (!orgWide && outletIds.length === 0) return [];
    return this.prisma.outlet.findMany({
      where: { organizationId: ctx.organizationId, ...(orgWide ? {} : { id: { in: outletIds } }) },
      select: { id: true, name: true, code: true, timezone: true },
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Resolve the list of outlets a request may cover for a given permission.
   * - specific outlet requested → must be accessible and permission must be effective there
   * - otherwise → every accessible outlet where the permission is effective
   */
  async resolveOutletScope(ctx: AuthContext, code: string | null, requestedOutletId?: string | null): Promise<OutletScope> {
    if (requestedOutletId) {
      this.requireOutlet(ctx, requestedOutletId, code ?? undefined);
      const outlet = await this.prisma.outlet.findFirst({
        where: { id: requestedOutletId, organizationId: ctx.organizationId },
        select: { id: true, name: true, code: true, timezone: true },
      });
      if (!outlet) forbidden('You do not have access to this outlet', 'OUTLET_FORBIDDEN');
      return { outletIds: [outlet.id], outlets: [outlet] };
    }
    const outlets = (await this.getAccessibleOutlets(ctx)).filter((o) => (code ? this.hasPermission(ctx, code, o.id) : true));
    if (outlets.length === 0) {
      forbidden(code ? `Missing required permission: ${code}` : 'No outlets are assigned to your account', 'PERMISSION_DENIED');
    }
    return { outletIds: outlets.map((o) => o.id), outlets };
  }

  /** Separation of duties: the user who requested an action cannot approve it. */
  assertNotRequester(actorUserId: string, requesterUserId: string | null | undefined, action = 'approve'): void {
    if (requesterUserId && actorUserId === requesterUserId) {
      forbidden(`You cannot ${action} a transaction you requested. A different authorized user must review it.`, 'SEPARATION_OF_DUTIES');
    }
  }

  /** Resolve the outlet for writes where the outletId is in the payload. */
  async requireOutletExists(ctx: AuthContext, outletId: string, code?: string): Promise<{ id: string; code: string; timezone: string; taxConfig: any; settings: any }> {
    this.requireOutlet(ctx, outletId, code);
    const outlet = await this.prisma.outlet.findFirst({ where: { id: outletId, organizationId: ctx.organizationId } });
    if (!outlet) forbidden('You do not have access to this outlet', 'OUTLET_FORBIDDEN');
    return outlet as any;
  }
}

export function getPagination(query: Record<string, any>, defaultSize = 20): { page: number; pageSize: number; skip: number; take: number } {
  const page = Math.max(1, Number.parseInt(String(query.page ?? '1'), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(query.pageSize ?? String(defaultSize)), 10) || defaultSize));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

export function pageMeta(total: number, page: number, pageSize: number) {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export { Reflector };
