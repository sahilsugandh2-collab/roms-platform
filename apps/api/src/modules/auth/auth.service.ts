import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { AuthContext } from '../../common/auth/auth-context';
import { hashToken } from '../../common/auth/auth.guard';
import { hashPassword, verifyPassword } from '../../common/password';
import { generateTotpSecret, otpauthUrl, verifyTotp } from '../../common/totp';
import { badRequest, conflict, tooManyRequests, unauthorized } from '../../common/errors';
import { parse } from '../../common/zod';
import { changePasswordSchema, forgotPasswordSchema, loginSchema, mfaCodeSchema, mfaDisableSchema, resetPasswordSchema, updateProfileSchema } from '@roms/validation';

interface LoginMeta { ip?: string; userAgent?: string }

@Injectable()
export class AuthService {
  private readonly attempts = new Map<string, { count: number; first: number }>();

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private ttlHours(): number {
    const h = Number(process.env.SESSION_TTL_HOURS || 168);
    return Number.isFinite(h) && h > 0 ? h : 168;
  }

  private recordFailure(key: string): void {
    const now = Date.now();
    const rec = this.attempts.get(key);
    if (!rec || now - rec.first > 10 * 60_000) this.attempts.set(key, { count: 1, first: now });
    else rec.count += 1;
    if (this.attempts.size > 5000) this.attempts.clear();
  }

  private assertNotLocked(key: string): void {
    const rec = this.attempts.get(key);
    if (rec && Date.now() - rec.first < 10 * 60_000 && rec.count >= 8) {
      tooManyRequests('Too many failed sign-in attempts. Please try again in a few minutes.');
    }
  }

  async login(input: unknown, meta: LoginMeta) {
    const dto = parse(loginSchema, input);
    const key = `${dto.email}|${meta.ip ?? ''}`;
    this.assertNotLocked(key);

    const user = await this.prisma.user.findFirst({ where: { email: dto.email } });
    if (!user || !user.isActive) {
      this.recordFailure(key);
      unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }
    const valid = await verifyPassword(dto.password, user.passwordHash);
    if (!valid) {
      this.recordFailure(key);
      unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }
    if (user.mfaEnabled) {
      if (!dto.mfaCode) unauthorized('Enter the 6-digit code from your authenticator app', 'MFA_REQUIRED');
      if (!user.mfaSecret || !verifyTotp(user.mfaSecret, dto.mfaCode)) {
        this.recordFailure(key);
        unauthorized('Invalid authenticator code', 'MFA_INVALID');
      }
    }

    this.attempts.delete(key);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.ttlHours() * 3600_000);
    const session = await this.prisma.userSession.create({
      data: {
        organizationId: user.organizationId,
        userId: user.id,
        tokenHash: hashToken(token),
        ipAddress: meta.ip ?? null,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
        expiresAt,
      },
    });
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit.log({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'auth.login',
      entityType: 'USER',
      entityId: user.id,
      metadata: { sessionId: session.id, ip: meta.ip },
      ipAddress: meta.ip ?? null,
    });

    const me = await this.buildMeForUser(user.id);
    return { ...me, token, expiresAt: expiresAt.toISOString() };
  }

  async logout(ctx: AuthContext, meta: { ip?: string }): Promise<{ success: true }> {
    await this.prisma.userSession.updateMany({
      where: { id: ctx.sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.log({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'auth.logout',
      entityType: 'USER',
      entityId: ctx.userId,
      ipAddress: meta.ip ?? null,
    });
    return { success: true };
  }

  async buildMeForUser(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        organization: true,
        employee: { select: { id: true, employeeCode: true, fullName: true, outletId: true, stationId: true, departmentId: true, designation: true } },
        roleAssignments: {
          include: {
            role: { include: { permissions: { include: { permission: true } } } },
            outlet: { select: { id: true, name: true, code: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    const orgWide = user.roleAssignments.some((a) => a.outletId === null);
    const assignedOutletIds = Array.from(new Set(user.roleAssignments.map((a) => a.outletId).filter((x): x is string => !!x)));
    const outlets = await this.prisma.outlet.findMany({
      where: { organizationId: user.organizationId, ...(orgWide ? {} : { id: { in: assignedOutletIds } }) },
      select: { id: true, name: true, code: true, city: true, timezone: true, isActive: true, taxConfig: true, settings: true },
      orderBy: { name: 'asc' },
    });
    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        avatarUrl: user.avatarUrl,
        isActive: user.isActive,
        mfaEnabled: user.mfaEnabled,
        mustChangePassword: user.mustChangePassword,
        lastLoginAt: user.lastLoginAt,
      },
      organization: {
        id: user.organization.id,
        name: user.organization.name,
        currency: user.organization.currency,
        timezone: user.organization.timezone,
        settings: user.organization.settings,
      },
      outlets,
      orgWide,
      assignments: user.roleAssignments.map((a) => ({
        roleId: a.roleId,
        roleCode: a.role.code,
        roleName: a.role.name,
        outletId: a.outletId,
        outletName: a.outlet?.name ?? null,
        permissions: a.role.permissions.map((p) => p.permission.code),
      })),
      employee: user.employee,
    };
  }

  async me(ctx: AuthContext) {
    return this.buildMeForUser(ctx.userId);
  }

  async forgotPassword(input: unknown, meta: { ip?: string }) {
    const dto = parse(forgotPasswordSchema, input);
    const user = await this.prisma.user.findFirst({ where: { email: dto.email, isActive: true } });
    const generic = { message: 'If an account exists for that email, password reset instructions have been generated.' };
    if (!user) return generic;
    const token = randomBytes(32).toString('base64url');
    await this.prisma.passwordResetToken.create({
      data: {
        organizationId: user.organizationId,
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 30 * 60_000),
      },
    });
    await this.audit.log({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'auth.password_reset_requested',
      entityType: 'USER',
      entityId: user.id,
      ipAddress: meta.ip ?? null,
    });
    // No email provider is configured in this build. In non-production the token is
    // returned so the reset flow can be exercised end-to-end; production should
    // deliver this link by email/SMS only.
    if (process.env.NODE_ENV !== 'production') {
      return { ...generic, devResetToken: token, devResetUrl: `/reset-password?token=${token}` };
    }
    return generic;
  }

  async resetPassword(input: unknown, meta: { ip?: string }) {
    const dto = parse(resetPasswordSchema, input);
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(dto.token) } });
    if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
      badRequest('This reset link is invalid or has expired. Please request a new one.', 'RESET_TOKEN_INVALID');
    }
    const passwordHash = await hashPassword(dto.password);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: record.userId }, data: { passwordHash, mustChangePassword: false } }),
      this.prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
      this.prisma.userSession.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.log({
      organizationId: record.organizationId,
      userId: record.userId,
      action: 'auth.password_reset_completed',
      entityType: 'USER',
      entityId: record.userId,
      ipAddress: meta.ip ?? null,
    });
    return { message: 'Your password has been reset. You can now sign in with the new password.' };
  }

  async changePassword(ctx: AuthContext, input: unknown) {
    const dto = parse(changePasswordSchema, input);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    if (!(await verifyPassword(dto.currentPassword, user.passwordHash))) {
      badRequest('Your current password is incorrect', 'CURRENT_PASSWORD_INVALID');
    }
    const passwordHash = await hashPassword(dto.newPassword);
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false } });
    await this.prisma.userSession.updateMany({ where: { userId: user.id, id: { not: ctx.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'auth.password_changed',
      entityType: 'USER',
      entityId: ctx.userId,
    });
    return { message: 'Password updated. Other sessions have been signed out.' };
  }

  async updateProfile(ctx: AuthContext, input: unknown) {
    const dto = parse(updateProfileSchema, input);
    const user = await this.prisma.user.update({ where: { id: ctx.userId }, data: { fullName: dto.fullName, phone: dto.phone ?? null, avatarUrl: dto.avatarUrl ?? null } });
    return { id: user.id, fullName: user.fullName, phone: user.phone, avatarUrl: user.avatarUrl, email: user.email };
  }

  async mfaSetup(ctx: AuthContext) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    if (user.mfaEnabled) conflict('Two-factor authentication is already enabled. Disable it first to re-enrol.', 'MFA_ALREADY_ENABLED');
    const secret = generateTotpSecret();
    await this.prisma.user.update({ where: { id: ctx.userId }, data: { mfaSecret: secret } });
    return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
  }

  async mfaEnable(ctx: AuthContext, input: unknown) {
    const dto = parse(mfaCodeSchema, input);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    if (!user.mfaSecret) badRequest('Start two-factor setup first', 'MFA_NOT_STARTED');
    if (!verifyTotp(user.mfaSecret, dto.code)) badRequest('That code is not valid. Check your authenticator app and try again.', 'MFA_CODE_INVALID');
    await this.prisma.user.update({ where: { id: ctx.userId }, data: { mfaEnabled: true } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'auth.mfa_enabled', entityType: 'USER', entityId: ctx.userId });
    return { mfaEnabled: true };
  }

  async mfaDisable(ctx: AuthContext, input: unknown) {
    const dto = parse(mfaDisableSchema, input);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    if (!(await verifyPassword(dto.password, user.passwordHash))) badRequest('Password is incorrect', 'CURRENT_PASSWORD_INVALID');
    await this.prisma.user.update({ where: { id: ctx.userId }, data: { mfaEnabled: false, mfaSecret: null } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'auth.mfa_disabled', entityType: 'USER', entityId: ctx.userId });
    return { mfaEnabled: false };
  }

  async listSessions(ctx: AuthContext) {
    const sessions = await this.prisma.userSession.findMany({
      where: { userId: ctx.userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return sessions.map((s) => ({
      id: s.id,
      current: s.id === ctx.sessionId,
      ipAddress: s.ipAddress,
      userAgent: s.userAgent,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      lastSeenAt: s.lastSeenAt,
    }));
  }

  async revokeSession(ctx: AuthContext, sessionId: string) {
    const result = await this.prisma.userSession.updateMany({ where: { id: sessionId, userId: ctx.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (result.count === 0) badRequest('Session not found', 'SESSION_NOT_FOUND');
    return { success: true };
  }
}

