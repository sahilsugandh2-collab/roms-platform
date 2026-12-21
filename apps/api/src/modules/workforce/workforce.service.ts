import { Injectable } from '@nestjs/common';
import {
  attendanceCheckSchema,
  attendanceMarkSchema,
  departmentSchema,
  employeeSchema,
  leaveDecisionSchema,
  leaveRequestSchema,
  scheduleShiftSchema,
  shiftSchema,
} from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { NotificationsService } from '../../common/notifications/notifications.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { dateKeyInTz, dateOnly } from '../../common/dates';

const EMPLOYEE_INCLUDE = {
  department: { select: { id: true, name: true } },
  outlet: { select: { id: true, name: true, code: true } },
  station: { select: { id: true, name: true, code: true } },
  user: { select: { id: true, email: true, isActive: true } },
};

function ymd(v: string | Date): string {
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
}

@Injectable()
export class WorkforceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────────── departments ─────────────────────────────

  async listDepartments(ctx: AuthContext) {
    this.authz.requireAnyPermission(ctx, ['employees:read', 'tasks:manage', 'tasks:read']);
    return this.prisma.department.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { name: 'asc' }, include: { _count: { select: { employees: true } } } });
  }

  async createDepartment(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'employees:manage');
    const dto = parse(departmentSchema, body);
    const dup = await this.prisma.department.findFirst({ where: { organizationId: ctx.organizationId, name: dto.name }, select: { id: true } });
    if (dup) conflict(`A department named "${dto.name}" already exists`, 'DEPARTMENT_EXISTS');
    const dep = await this.prisma.department.create({ data: { organizationId: ctx.organizationId, name: dto.name, description: dto.description ?? null, isActive: dto.isActive } });
    await this.audit.log({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'department.created', entityType: 'DEPARTMENT', entityId: dep.id, after: { name: dep.name } });
    return dep;
  }

  // ───────────────────────────── employees ─────────────────────────────

  async listEmployees(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'employees:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.employmentStatus) where.employmentStatus = String(query.employmentStatus);
    else if (query.active === 'true') where.employmentStatus = { in: ['ACTIVE', 'ON_LEAVE'] };
    if (query.departmentId) where.departmentId = String(query.departmentId);
    const search = String(query.search ?? '').trim();
    if (search) where.OR = [{ fullName: { contains: search, mode: 'insensitive' } }, { employeeCode: { contains: search, mode: 'insensitive' } }, { phone: { contains: search, mode: 'insensitive' } }];
    return this.prisma.employee.findMany({ where, include: EMPLOYEE_INCLUDE, orderBy: [{ employmentStatus: 'asc' }, { fullName: 'asc' }] });
  }

  async getEmployee(ctx: AuthContext, id: string) {
    const emp = await this.prisma.employee.findFirst({ where: { id, organizationId: ctx.organizationId }, include: EMPLOYEE_INCLUDE });
    if (!emp) notFound('Employee not found');
    this.authz.requirePermission(ctx, 'employees:read', emp.outletId);
    return emp;
  }

  private async validateEmployeeRefs(ctx: AuthContext, dto: { departmentId: string | null; outletId: string | null; userId: string | null }, stationId: string | null | undefined, selfId?: string) {
    if (dto.departmentId) {
      const dep = await this.prisma.department.findFirst({ where: { id: dto.departmentId, organizationId: ctx.organizationId }, select: { id: true } });
      if (!dep) badRequest('Department not found', 'DEPARTMENT_NOT_FOUND');
    }
    if (dto.outletId) {
      await this.authz.requireOutletExists(ctx, dto.outletId, 'employees:manage');
    }
    if (dto.userId) {
      const user = await this.prisma.user.findFirst({ where: { id: dto.userId, organizationId: ctx.organizationId }, select: { id: true } });
      if (!user) badRequest('Linked user account not found', 'USER_NOT_FOUND');
      const linked = await this.prisma.employee.findFirst({ where: { userId: dto.userId, id: { not: selfId } }, select: { id: true } });
      if (linked) conflict('That user account is already linked to another employee record', 'USER_ALREADY_LINKED');
    }
    if (stationId) {
      const station = await this.prisma.kitchenStation.findFirst({ where: { id: stationId, organizationId: ctx.organizationId }, select: { id: true, outletId: true } });
      if (!station) badRequest('Kitchen station not found', 'STATION_NOT_FOUND');
      if (dto.outletId && station.outletId !== dto.outletId) badRequest('The kitchen station belongs to a different outlet than the employee', 'STATION_OUTLET_MISMATCH');
    }
  }

  async createEmployee(ctx: AuthContext, body: unknown) {
    this.authz.requirePermission(ctx, 'employees:manage');
    const dto = parse(employeeSchema, body);
    const stationId: string | null = ((body as any)?.stationId ?? null) || null;
    await this.validateEmployeeRefs(ctx, dto, stationId);
    const dup = await this.prisma.employee.findFirst({ where: { organizationId: ctx.organizationId, employeeCode: dto.employeeCode }, select: { id: true } });
    if (dup) conflict(`Employee code ${dto.employeeCode} is already in use`, 'EMPLOYEE_CODE_IN_USE');
    const created = await this.prisma.employee.create({
      data: {
        organizationId: ctx.organizationId,
        userId: dto.userId,
        employeeCode: dto.employeeCode,
        fullName: dto.fullName,
        email: dto.email || null,
        phone: dto.phone ?? null,
        departmentId: dto.departmentId,
        designation: dto.designation ?? null,
        outletId: dto.outletId,
        stationId,
        joiningDate: dateOnly(dto.joiningDate),
        employmentStatus: dto.employmentStatus,
        employmentType: dto.employmentType,
        address: dto.address ?? null,
        emergencyContact: dto.emergencyContact ?? null,
      },
      include: EMPLOYEE_INCLUDE,
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'employee.created', entityType: 'EMPLOYEE', entityId: created.id, after: { employeeCode: created.employeeCode, fullName: created.fullName, designation: created.designation } });
    return created;
  }

  async updateEmployee(ctx: AuthContext, id: string, body: unknown) {
    this.authz.requirePermission(ctx, 'employees:manage');
    const existing = await this.prisma.employee.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Employee not found');
    if (existing.outletId) this.authz.requireOutlet(ctx, existing.outletId, 'employees:manage');
    const raw = (body ?? {}) as Record<string, any>;
    const merged = {
      employeeCode: existing.employeeCode,
      fullName: existing.fullName,
      email: existing.email,
      phone: existing.phone,
      departmentId: existing.departmentId,
      designation: existing.designation,
      outletId: existing.outletId,
      joiningDate: ymd(existing.joiningDate),
      employmentStatus: existing.employmentStatus,
      employmentType: existing.employmentType,
      userId: existing.userId,
      address: existing.address,
      emergencyContact: existing.emergencyContact,
      ...raw,
    };
    const dto = parse(employeeSchema, merged);
    const stationId = Object.prototype.hasOwnProperty.call(raw, 'stationId') ? raw.stationId || null : existing.stationId;
    if (dto.outletId) await this.authz.requireOutlet(ctx, dto.outletId, 'employees:manage');
    await this.validateEmployeeRefs(ctx, dto, stationId, id);
    if (dto.employeeCode !== existing.employeeCode) {
      const dup = await this.prisma.employee.findFirst({ where: { organizationId: ctx.organizationId, employeeCode: dto.employeeCode, id: { not: id } }, select: { id: true } });
      if (dup) conflict(`Employee code ${dto.employeeCode} is already in use`, 'EMPLOYEE_CODE_IN_USE');
    }
    const updated = await this.prisma.employee.update({
      where: { id },
      data: {
        userId: dto.userId,
        employeeCode: dto.employeeCode,
        fullName: dto.fullName,
        email: dto.email || null,
        phone: dto.phone ?? null,
        departmentId: dto.departmentId,
        designation: dto.designation ?? null,
        outletId: dto.outletId,
        stationId,
        joiningDate: dateOnly(dto.joiningDate),
        employmentStatus: dto.employmentStatus,
        employmentType: dto.employmentType,
        address: dto.address ?? null,
        emergencyContact: dto.emergencyContact ?? null,
      },
      include: EMPLOYEE_INCLUDE,
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: updated.outletId, userId: ctx.userId, action: 'employee.updated', entityType: 'EMPLOYEE', entityId: id, before: { fullName: existing.fullName, designation: existing.designation, outletId: existing.outletId, employmentStatus: existing.employmentStatus, stationId: existing.stationId }, after: { fullName: updated.fullName, designation: updated.designation, outletId: updated.outletId, employmentStatus: updated.employmentStatus, stationId: updated.stationId } });
    return updated;
  }

  // ───────────────────────────── shifts & schedule ─────────────────────────────

  async listShifts(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'employees:read', query.outletId || null);
    return this.prisma.shift.findMany({ where: { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } }, include: { outlet: { select: { id: true, name: true, code: true } } }, orderBy: [{ outletId: 'asc' }, { startTime: 'asc' }] });
  }

  async createShift(ctx: AuthContext, body: unknown) {
    const dto = parse(shiftSchema, body);
    this.authz.requirePermission(ctx, 'employees:manage', dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId, 'employees:manage');
    if (dto.startTime === dto.endTime) badRequest('Shift start and end times must differ', 'INVALID_SHIFT_TIME');
    const dup = await this.prisma.shift.findFirst({ where: { outletId: dto.outletId, name: dto.name }, select: { id: true } });
    if (dup) conflict(`A shift named "${dto.name}" already exists at this outlet`, 'SHIFT_EXISTS');
    const shift = await this.prisma.shift.create({ data: { organizationId: ctx.organizationId, outletId: dto.outletId, name: dto.name, startTime: dto.startTime, endTime: dto.endTime, breakMinutes: dto.breakMinutes, isActive: dto.isActive } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'shift.created', entityType: 'SHIFT', entityId: shift.id, after: { name: shift.name, startTime: shift.startTime, endTime: shift.endTime } });
    return shift;
  }

  async listSchedule(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'employees:read', query.outletId || null);
    const from = query.from ? dateOnly(String(query.from)) : dateOnly(dateKeyInTz(new Date()));
    const to = query.to ? dateOnly(String(query.to)) : new Date(from.getTime() + 13 * 86400000);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds }, workDate: { gte: from, lte: to } };
    if (query.employeeId) where.employeeId = String(query.employeeId);
    return this.prisma.employeeShift.findMany({
      where,
      include: { employee: { select: { id: true, fullName: true, employeeCode: true, designation: true } }, shift: true, outlet: { select: { id: true, name: true } } },
      orderBy: [{ workDate: 'asc' }, { shift: { startTime: 'asc' } }],
    });
  }

  async scheduleShift(ctx: AuthContext, body: unknown) {
    const dto = parse(scheduleShiftSchema, body);
    const [employee, shift] = await Promise.all([
      this.prisma.employee.findFirst({ where: { id: dto.employeeId, organizationId: ctx.organizationId } }),
      this.prisma.shift.findFirst({ where: { id: dto.shiftId, organizationId: ctx.organizationId } }),
    ]);
    if (!employee) badRequest('Employee not found', 'EMPLOYEE_NOT_FOUND');
    if (!shift) badRequest('Shift not found', 'SHIFT_NOT_FOUND');
    this.authz.requirePermission(ctx, 'employees:manage', shift.outletId);
    await this.authz.requireOutletExists(ctx, shift.outletId, 'employees:manage');
    if (employee.employmentStatus === 'EXITED') badRequest('Cannot schedule an employee who has exited', 'EMPLOYEE_EXITED');
    if (employee.outletId && employee.outletId !== shift.outletId) badRequest('The employee is assigned to a different outlet than this shift', 'EMPLOYEE_OUTLET_MISMATCH');
    const workDate = dateOnly(dto.workDate);
    const saved = await this.prisma.employeeShift.upsert({
      where: { employeeId_workDate_shiftId: { employeeId: employee.id, workDate, shiftId: shift.id } },
      create: { organizationId: ctx.organizationId, outletId: shift.outletId, employeeId: employee.id, shiftId: shift.id, workDate, notes: dto.notes ?? null },
      update: { notes: dto.notes ?? null },
      include: { employee: { select: { fullName: true, employeeCode: true } }, shift: { select: { name: true } } },
    });
    return saved;
  }

  async removeSchedule(ctx: AuthContext, id: string) {
    const row = await this.prisma.employeeShift.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!row) notFound('Schedule entry not found');
    this.authz.requirePermission(ctx, 'employees:manage', row.outletId);
    await this.prisma.employeeShift.delete({ where: { id } });
    return { success: true };
  }

  // ───────────────────────────── attendance ─────────────────────────────

  async listAttendance(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'attendance:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.date) {
      where.workDate = dateOnly(String(query.date));
    } else if (query.from || query.to) {
      where.workDate = {};
      if (query.from) where.workDate.gte = dateOnly(String(query.from));
      if (query.to) where.workDate.lte = dateOnly(String(query.to));
    } else {
      const today = dateOnly(dateKeyInTz(new Date()));
      where.workDate = { gte: new Date(today.getTime() - 6 * 86400000), lte: new Date(today.getTime() + 86400000) };
    }
    if (query.employeeId) where.employeeId = String(query.employeeId);
    if (query.status) where.status = String(query.status);
    const rows = await this.prisma.attendanceRecord.findMany({
      where,
      include: { employee: { select: { id: true, fullName: true, employeeCode: true, designation: true } }, shift: { select: { id: true, name: true, startTime: true, endTime: true } }, outlet: { select: { id: true, name: true } } },
      orderBy: [{ workDate: 'desc' }, { employee: { fullName: 'asc' } }],
      take: 500,
    });
    return rows;
  }

  private async resolveAttendanceEmployee(ctx: AuthContext, employeeId: string) {
    const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, organizationId: ctx.organizationId } });
    if (!emp) notFound('Employee not found');
    if (!emp.outletId) badRequest('This employee is not assigned to an outlet, so attendance cannot be recorded', 'EMPLOYEE_NO_OUTLET');
    return emp;
  }

  private async todaysShift(employeeId: string, outletId: string, workDate: Date) {
    return this.prisma.employeeShift.findFirst({ where: { employeeId, outletId, workDate }, include: { shift: true }, orderBy: { createdAt: 'asc' } });
  }

  private minutesOfDayInTz(d: Date, timeZone: string): number {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    return h * 60 + m;
  }

  async checkIn(ctx: AuthContext, body: unknown) {
    const dto = parse(attendanceCheckSchema, body);
    const emp = await this.resolveAttendanceEmployee(ctx, dto.employeeId);
    this.authz.requirePermission(ctx, 'attendance:mark', emp.outletId);
    const outlet = await this.authz.requireOutletExists(ctx, emp.outletId!, 'attendance:mark');
    const now = new Date();
    const workDate = dateOnly(dateKeyInTz(now, outlet.timezone));
    const existing = await this.prisma.attendanceRecord.findUnique({ where: { employeeId_workDate: { employeeId: emp.id, workDate } } });
    if (existing?.checkInAt) conflict('You have already checked in today', 'ALREADY_CHECKED_IN');
    const scheduled = await this.todaysShift(emp.id, outlet.id, workDate);
    let status: 'PRESENT' | 'LATE' = 'PRESENT';
    let minutesLate: number | null = null;
    if (scheduled?.shift) {
      const [sh, sm] = scheduled.shift.startTime.split(':').map(Number);
      const lateBy = this.minutesOfDayInTz(now, outlet.timezone) - (sh * 60 + sm);
      if (lateBy > 10) {
        status = 'LATE';
        minutesLate = lateBy;
      }
    }
    const record = await this.prisma.$transaction(async (tx) => {
      const saved = existing
        ? await tx.attendanceRecord.update({ where: { id: existing.id }, data: { checkInAt: now, status, minutesLate, shiftId: scheduled?.shiftId ?? existing.shiftId, markedByUserId: ctx.userId, notes: dto.notes ?? existing.notes } })
        : await tx.attendanceRecord.create({ data: { organizationId: ctx.organizationId, outletId: outlet.id, employeeId: emp.id, workDate, shiftId: scheduled?.shiftId ?? null, checkInAt: now, status, minutesLate, markedByUserId: ctx.userId, notes: dto.notes ?? null } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: outlet.id, userId: ctx.userId, action: 'attendance.check_in', entityType: 'ATTENDANCE', entityId: saved.id, after: { employeeId: emp.id, workDate: ymd(workDate), status, minutesLate } }, tx);
      return saved;
    });
    return { ...record, employeeName: emp.fullName, employeeCode: emp.employeeCode };
  }

  async checkOut(ctx: AuthContext, body: unknown) {
    const dto = parse(attendanceCheckSchema, body);
    const emp = await this.resolveAttendanceEmployee(ctx, dto.employeeId);
    this.authz.requirePermission(ctx, 'attendance:mark', emp.outletId);
    const outlet = await this.authz.requireOutletExists(ctx, emp.outletId!, 'attendance:mark');
    const now = new Date();
    const workDate = dateOnly(dateKeyInTz(now, outlet.timezone));
    const existing = await this.prisma.attendanceRecord.findUnique({ where: { employeeId_workDate: { employeeId: emp.id, workDate } }, include: { shift: true } });
    if (!existing || !existing.checkInAt) badRequest('You have not checked in today', 'NOT_CHECKED_IN');
    if (existing.checkOutAt) conflict('You have already checked out today', 'ALREADY_CHECKED_OUT');
    const grossMinutes = Math.max(0, Math.round((now.getTime() - existing.checkInAt.getTime()) / 60000));
    const workedMinutes = Math.max(0, grossMinutes - (existing.shift?.breakMinutes ?? 0));
    const updated = await this.prisma.attendanceRecord.update({ where: { id: existing.id }, data: { checkOutAt: now, workedMinutes, notes: dto.notes ?? existing.notes } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: outlet.id, userId: ctx.userId, action: 'attendance.check_out', entityType: 'ATTENDANCE', entityId: existing.id, after: { employeeId: emp.id, workedMinutes } });
    return { ...updated, employeeName: emp.fullName, employeeCode: emp.employeeCode };
  }

  async markAttendance(ctx: AuthContext, body: unknown) {
    const dto = parse(attendanceMarkSchema, body);
    const emp = await this.resolveAttendanceEmployee(ctx, dto.employeeId);
    this.authz.requirePermission(ctx, 'attendance:manage', emp.outletId);
    const outlet = await this.authz.requireOutletExists(ctx, emp.outletId!, 'attendance:manage');
    const workDate = dateOnly(dto.workDate);
    const checkInAt = dto.checkInAt ? new Date(dto.checkInAt) : null;
    const checkOutAt = dto.checkOutAt ? new Date(dto.checkOutAt) : null;
    if (checkInAt && checkOutAt && checkOutAt < checkInAt) badRequest('Check-out time cannot be before check-in time', 'INVALID_TIMES');
    const scheduled = await this.todaysShift(emp.id, outlet.id, workDate);
    const workedMinutes = checkInAt && checkOutAt ? Math.max(0, Math.round((checkOutAt.getTime() - checkInAt.getTime()) / 60000) - (scheduled?.shift.breakMinutes ?? 0)) : null;
    const data = { outletId: outlet.id, shiftId: scheduled?.shiftId ?? null, checkInAt, checkOutAt, status: dto.status, workedMinutes, notes: dto.notes ?? null, markedByUserId: ctx.userId };
    const saved = await this.prisma.attendanceRecord.upsert({
      where: { employeeId_workDate: { employeeId: emp.id, workDate } },
      create: { organizationId: ctx.organizationId, employeeId: emp.id, workDate, ...data },
      update: data,
      include: { employee: { select: { fullName: true, employeeCode: true } }, shift: { select: { name: true } } },
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: outlet.id, userId: ctx.userId, action: 'attendance.marked', entityType: 'ATTENDANCE', entityId: saved.id, after: { employeeId: emp.id, workDate: dto.workDate, status: dto.status } });
    return saved;
  }

  // ───────────────────────────── leave ─────────────────────────────

  async listLeave(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'employees:read', query.outletId || null);
    const where: any = { organizationId: ctx.organizationId, employee: { outletId: { in: scope.outletIds } } };
    if (query.status) where.status = String(query.status);
    if (query.employeeId) where.employeeId = String(query.employeeId);
    const rows = await this.prisma.leaveRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { employee: { select: { id: true, fullName: true, employeeCode: true, outletId: true, userId: true, outlet: { select: { id: true, name: true } } } } },
    });
    const userIds = Array.from(new Set(rows.map((r) => r.approvedByUserId).filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } });
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map((r) => ({ ...r, approvedByName: r.approvedByUserId ? names.get(r.approvedByUserId) ?? null : null }));
  }

  async createLeave(ctx: AuthContext, body: unknown) {
    const dto = parse(leaveRequestSchema, body);
    const emp = await this.prisma.employee.findFirst({ where: { id: dto.employeeId, organizationId: ctx.organizationId } });
    if (!emp) notFound('Employee not found');
    if (!emp.outletId) badRequest('This employee is not assigned to an outlet', 'EMPLOYEE_NO_OUTLET');
    this.authz.requirePermission(ctx, 'attendance:mark', emp.outletId);
    // Employees may request their own leave; requesting leave for someone else requires HR permission.
    if (emp.userId !== ctx.userId) this.authz.requirePermission(ctx, 'attendance:manage', emp.outletId);
    const from = dateOnly(dto.fromDate);
    const to = dateOnly(dto.toDate);
    if (to < from) badRequest('Leave end date cannot be before the start date', 'INVALID_DATE_RANGE');
    const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
    if (days > 60) badRequest('Leave requests cannot exceed 60 days. Split longer absences.', 'LEAVE_TOO_LONG');
    const overlap = await this.prisma.leaveRequest.findFirst({ where: { employeeId: emp.id, status: { in: ['PENDING', 'APPROVED'] }, fromDate: { lte: to }, toDate: { gte: from } }, select: { id: true } });
    if (overlap) conflict('An overlapping leave request already exists for this employee', 'LEAVE_OVERLAP');
    const leave = await this.prisma.leaveRequest.create({ data: { organizationId: ctx.organizationId, employeeId: emp.id, fromDate: from, toDate: to, type: dto.type, reason: dto.reason } });
    await this.notifications.notifyByPermission(ctx.organizationId, emp.outletId, 'attendance:manage', {
      type: 'LEAVE_REQUESTED',
      title: `Leave request from ${emp.fullName}`,
      body: `${dto.type} leave from ${dto.fromDate} to ${dto.toDate}: ${dto.reason}`,
      link: '/employees?tab=leave',
      entityType: 'LEAVE_REQUEST',
      entityId: leave.id,
      severity: 'INFO',
    }, { excludeUserIds: [ctx.userId] });
    return leave;
  }

  async decideLeave(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(leaveDecisionSchema, body);
    const leave = await this.prisma.leaveRequest.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { employee: true } });
    if (!leave) notFound('Leave request not found');
    if (!leave.employee.outletId) badRequest('Employee is not assigned to an outlet', 'EMPLOYEE_NO_OUTLET');
    this.authz.requirePermission(ctx, 'attendance:manage', leave.employee.outletId);
    if (leave.status !== 'PENDING') conflict(`This leave request was already ${leave.status.toLowerCase()}`, 'LEAVE_ALREADY_DECIDED');
    const status = dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.leaveRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status, approvedByUserId: ctx.userId, decisionNote: dto.note ?? null } });
      if (res.count === 0) conflict('This leave request was already decided', 'LEAVE_ALREADY_DECIDED');
      if (status === 'APPROVED') {
        const days = Math.round((leave.toDate.getTime() - leave.fromDate.getTime()) / 86400000) + 1;
        for (let i = 0; i < days; i++) {
          const workDate = new Date(leave.fromDate.getTime() + i * 86400000);
          const existing = await tx.attendanceRecord.findUnique({ where: { employeeId_workDate: { employeeId: leave.employeeId, workDate } } });
          if (!existing) {
            await tx.attendanceRecord.create({ data: { organizationId: ctx.organizationId, outletId: leave.employee.outletId!, employeeId: leave.employeeId, workDate, status: 'ON_LEAVE', notes: `Approved ${leave.type.toLowerCase()} leave`, markedByUserId: ctx.userId } });
          } else if (!existing.checkInAt) {
            await tx.attendanceRecord.update({ where: { id: existing.id }, data: { status: 'ON_LEAVE', markedByUserId: ctx.userId, notes: `Approved ${leave.type.toLowerCase()} leave` } });
          }
        }
      }
      await this.audit.log({ organizationId: ctx.organizationId, outletId: leave.employee.outletId, userId: ctx.userId, action: status === 'APPROVED' ? 'leave.approved' : 'leave.rejected', entityType: 'LEAVE_REQUEST', entityId: id, before: { status: 'PENDING' }, after: { status }, reason: dto.note ?? null }, tx);
    });
    if (leave.employee.userId) {
      await this.notifications.notifyUsers([leave.employee.userId], ctx.organizationId, leave.employee.outletId, {
        type: 'LEAVE_DECIDED',
        title: `Leave request ${status.toLowerCase()}`,
        body: `${leave.type} leave (${ymd(leave.fromDate)} to ${ymd(leave.toDate)}) was ${status.toLowerCase()}.${dto.note ? ' Note: ' + dto.note : ''}`,
        link: '/employees?tab=leave',
        entityType: 'LEAVE_REQUEST',
        entityId: id,
        severity: status === 'APPROVED' ? 'INFO' : 'WARNING',
      });
    }
    return { ...leave, status, approvedByUserId: ctx.userId, decisionNote: dto.note ?? null };
  }
}
