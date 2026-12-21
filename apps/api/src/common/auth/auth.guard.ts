import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthContext, IS_PUBLIC_KEY, AssignmentInfo } from './auth-context';
import { forbidden, unauthorized } from '../errors';
import { allowedWebOrigins } from '../origins';

export const SESSION_COOKIE_DEFAULT = 'roms_session';

export function parseCookies(header: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionCookieName(): string {
  return process.env.SESSION_COOKIE_NAME || SESSION_COOKIE_DEFAULT;
}

function allowedOrigins(): string[] {
  return allowedWebOrigins();
}

/** Resolve a session token to an AuthContext (shared by HTTP guard and WebSocket gateway). */
export async function resolveSessionToken(prisma: PrismaService, token: string): Promise<AuthContext | null> {
  if (!token) return null;
  const session = await prisma.userSession.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      user: {
        include: {
          employee: { select: { id: true, outletId: true, stationId: true, departmentId: true } },
          roleAssignments: {
            include: {
              role: { include: { permissions: { include: { permission: { select: { code: true } } } } } },
            },
          },
        },
      },
    },
  });
  if (!session) return null;
  if (session.revokedAt || session.expiresAt.getTime() <= Date.now()) return null;
  if (!session.user.isActive) return null;
  const assignments: AssignmentInfo[] = session.user.roleAssignments.map((a) => ({
    roleId: a.roleId,
    roleCode: a.role.code,
    roleName: a.role.name,
    outletId: a.outletId,
    permissions: a.role.permissions.map((p) => p.permission.code),
  }));
  return {
    sessionId: session.id,
    userId: session.userId,
    organizationId: session.user.organizationId,
    email: session.user.email,
    fullName: session.user.fullName,
    via: 'cookie',
    assignments,
    employee: session.user.employee
      ? {
          id: session.user.employee.id,
          outletId: session.user.employee.outletId,
          stationId: session.user.employee.stationId,
          departmentId: session.user.employee.departmentId,
        }
      : null,
  };
}

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger('AuthGuard');

  constructor(private readonly reflector: Reflector, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);

    // Browser cross-site protection for state-changing requests that carry cookies.
    const method = String(req.method || 'GET').toUpperCase();
    const origin = req.headers?.origin as string | undefined;
    if (origin && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && !allowedOrigins().includes(origin)) {
      forbidden('Request origin is not allowed', 'ORIGIN_FORBIDDEN');
    }

    const token = this.extractToken(req);
    if (token) {
      const ctx = await resolveSessionToken(this.prisma, token);
      if (ctx) {
        ctx.via = this.extractBearer(req) ? 'bearer' : 'cookie';
        req.auth = ctx;
      }
    }
    if (isPublic) return true;
    if (!req.auth) {
      if (token) unauthorized('Your session has expired or was revoked. Please sign in again.', 'SESSION_INVALID');
      unauthorized('Authentication required', 'UNAUTHENTICATED');
    }
    // The web client sends the currently selected outlet in `x-outlet-id` for reads.
    // Treat it as an explicit `outletId` query parameter so every list/report endpoint
    // applies the same outlet-scope authorization instead of silently listing all outlets.
    if (req.auth && (method === 'GET' || method === 'HEAD') && req.query) {
      const headerOutlet = req.headers?.['x-outlet-id'];
      if (typeof headerOutlet === 'string' && headerOutlet.trim() && req.query.outletId == null) {
        const merged = { ...req.query, outletId: headerOutlet.trim() };
        // Express 5 exposes `query` as a prototype getter, so assign via defineProperty.
        Object.defineProperty(req, 'query', { value: merged, writable: true, configurable: true, enumerable: true });
      }
    }
    return true;
  }

  private extractBearer(req: any): string | null {
    const header = req.headers?.authorization as string | undefined;
    if (header && header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim() || null;
    return null;
  }

  private extractToken(req: any): string | null {
    const bearer = this.extractBearer(req);
    if (bearer) return bearer;
    const cookies = parseCookies(req.headers?.cookie);
    return cookies[sessionCookieName()] || null;
  }
}
