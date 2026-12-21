import { Injectable } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import { taskActionSchema, taskCommentSchema, taskSchema, taskUpdateSchema } from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService, getPagination, pageMeta } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { NotificationsService } from '../../common/notifications/notifications.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { round4 } from '../../common/dates';

const TASK_INCLUDE = {
  assignee: { select: { id: true, fullName: true, employeeCode: true, designation: true, userId: true } },
  department: { select: { id: true, name: true } },
  outlet: { select: { id: true, name: true, code: true } },
  _count: { select: { comments: true, attachments: true, occurrences: true } },
};

type TaskAction = 'ACCEPT' | 'START' | 'SUBMIT' | 'VERIFY' | 'REJECT' | 'REOPEN' | 'CANCEL';

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private isAssignee(ctx: AuthContext, task: { assignedToEmployeeId: string | null; assignedToUserId: string | null }): boolean {
    if (task.assignedToUserId && task.assignedToUserId === ctx.userId) return true;
    if (task.assignedToEmployeeId && ctx.employee?.id === task.assignedToEmployeeId) return true;
    return false;
  }

  async list(ctx: AuthContext, query: Record<string, any> = {}) {
    const scope = await this.authz.resolveOutletScope(ctx, 'tasks:read', query.outletId || null);
    const { page, pageSize, skip, take } = getPagination(query, 20);
    const where: any = { organizationId: ctx.organizationId, outletId: { in: scope.outletIds } };
    if (query.status) where.status = { in: String(query.status).split(',').map((s) => s.trim()).filter(Boolean) };
    else if (query.open === 'true') where.status = { in: ['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'REJECTED'] };
    if (query.priority) where.priority = { in: String(query.priority).split(',').map((s) => s.trim()).filter(Boolean) };
    if (query.assignee === 'me') {
      const employeeId = ctx.employee?.id;
      where.OR = [...(employeeId ? [{ assignedToEmployeeId: employeeId }] : []), { assignedToUserId: ctx.userId }];
    } else if (query.assignedToEmployeeId) {
      where.assignedToEmployeeId = String(query.assignedToEmployeeId);
    }
    if (query.overdue === 'true') {
      where.dueAt = { lt: new Date() };
      where.status = { in: ['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'REJECTED'] };
    }
    const search = String(query.search ?? '').trim();
    if (search) {
      const searchOr = [{ title: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }];
      where.AND = [...(where.AND ?? []), { OR: searchOr }];
    }
    const [total, rows] = await Promise.all([
      this.prisma.task.count({ where }),
      this.prisma.task.findMany({ where, include: TASK_INCLUDE, orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }], skip, take }),
    ]);
    const now = Date.now();
    return {
      data: rows.map((t) => ({ ...t, isOverdue: !!t.dueAt && t.dueAt.getTime() < now && !['COMPLETED', 'CANCELLED'].includes(t.status), isAssignedToMe: this.isAssignee(ctx, t) })),
      meta: pageMeta(total, page, pageSize),
    };
  }

  async get(ctx: AuthContext, id: string) {
    const task = await this.prisma.task.findFirst({
      where: { id, organizationId: ctx.organizationId },
      include: {
        ...TASK_INCLUDE,
        comments: { orderBy: { createdAt: 'asc' } },
        attachments: { orderBy: { createdAt: 'desc' } },
        statusEvents: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!task) notFound('Task not found');
    this.authz.requireOutlet(ctx, task.outletId, 'tasks:read');
    const userIds = Array.from(new Set([task.createdByUserId, task.verifiedByUserId, ...task.comments.map((c) => c.authorUserId), ...task.statusEvents.map((e) => e.changedByUserId)].filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } });
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return {
      ...task,
      createdByName: names.get(task.createdByUserId) ?? null,
      verifiedByName: task.verifiedByUserId ? names.get(task.verifiedByUserId) ?? null : null,
      comments: task.comments.map((c) => ({ ...c, authorName: names.get(c.authorUserId) ?? null })),
      statusEvents: task.statusEvents.map((e) => ({ ...e, changedByName: names.get(e.changedByUserId) ?? null })),
      isOverdue: !!task.dueAt && task.dueAt.getTime() < Date.now() && !['COMPLETED', 'CANCELLED'].includes(task.status),
      isAssignedToMe: this.isAssignee(ctx, task),
    };
  }

  private async resolveAssignee(ctx: AuthContext, employeeId: string | null | undefined) {
    if (!employeeId) return { assignedToEmployeeId: null as string | null, assignedToUserId: null as string | null };
    const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, organizationId: ctx.organizationId }, select: { id: true, userId: true, employmentStatus: true } });
    if (!emp) badRequest('Assigned employee not found', 'EMPLOYEE_NOT_FOUND');
    if (emp.employmentStatus === 'EXITED') badRequest('Tasks cannot be assigned to an employee who has exited', 'EMPLOYEE_EXITED');
    return { assignedToEmployeeId: emp.id, assignedToUserId: emp.userId };
  }

  async create(ctx: AuthContext, body: unknown) {
    const dto = parse(taskSchema, body);
    this.authz.requirePermission(ctx, 'tasks:manage', dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId, 'tasks:manage');
    if (dto.departmentId) {
      const dep = await this.prisma.department.findFirst({ where: { id: dto.departmentId, organizationId: ctx.organizationId }, select: { id: true } });
      if (!dep) badRequest('Department not found', 'DEPARTMENT_NOT_FOUND');
    }
    const assignee = await this.resolveAssignee(ctx, dto.assignedToEmployeeId);
    if (dto.recurrenceRule !== 'NONE' && !dto.dueAt) badRequest('Recurring tasks need a due date so the next occurrence can be scheduled', 'DUE_DATE_REQUIRED');

    const task = await this.prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          organizationId: ctx.organizationId,
          outletId: dto.outletId,
          title: dto.title,
          description: dto.description ?? null,
          departmentId: dto.departmentId,
          priority: dto.priority,
          status: 'PENDING',
          assignedToEmployeeId: assignee.assignedToEmployeeId,
          assignedToUserId: assignee.assignedToUserId,
          createdByUserId: ctx.userId,
          dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
          recurrenceRule: dto.recurrenceRule,
          recurrenceEndDate: dto.recurrenceEndDate ? new Date(dto.recurrenceEndDate) : null,
        },
        include: TASK_INCLUDE,
      });
      await tx.taskStatusEvent.create({ data: { organizationId: ctx.organizationId, taskId: created.id, toStatus: 'PENDING', changedByUserId: ctx.userId, note: 'Task created' } });
      await this.audit.log({ organizationId: ctx.organizationId, outletId: dto.outletId, userId: ctx.userId, action: 'task.created', entityType: 'TASK', entityId: created.id, after: { title: created.title, priority: created.priority, assignee: assignee.assignedToEmployeeId } }, tx);
      return created;
    });
    if (assignee.assignedToUserId && assignee.assignedToUserId !== ctx.userId) {
      await this.notifications.notifyUsers([assignee.assignedToUserId], ctx.organizationId, dto.outletId, {
        type: 'TASK_ASSIGNED',
        title: `New task assigned: ${task.title}`,
        body: `${dto.dueAt ? 'Due ' + new Date(dto.dueAt).toLocaleString() + '. ' : ''}${(dto.description ?? '').slice(0, 160)}`,
        link: `/tasks?task=${task.id}`,
        entityType: 'TASK',
        entityId: task.id,
        severity: dto.priority === 'CRITICAL' || dto.priority === 'HIGH' ? 'WARNING' : 'INFO',
      });
    }
    return this.get(ctx, task.id);
  }

  async update(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(taskUpdateSchema, body);
    const raw = (body ?? {}) as Record<string, any>;
    const task = await this.prisma.task.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!task) notFound('Task not found');
    this.authz.requirePermission(ctx, 'tasks:manage', task.outletId);
    if (['COMPLETED', 'CANCELLED'].includes(task.status)) conflict(`A ${task.status.toLowerCase()} task can no longer be edited`, 'TASK_LOCKED');
    const data: Record<string, unknown> = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (Object.prototype.hasOwnProperty.call(raw, 'description')) data.description = dto.description ?? null;
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (Object.prototype.hasOwnProperty.call(raw, 'dueAt')) {
      data.dueAt = dto.dueAt ? new Date(dto.dueAt as string) : null;
      data.overdueNotifiedAt = null;
    }
    if (Object.prototype.hasOwnProperty.call(raw, 'assignedToEmployeeId')) {
      const assignee = await this.resolveAssignee(ctx, dto.assignedToEmployeeId);
      data.assignedToEmployeeId = assignee.assignedToEmployeeId;
      data.assignedToUserId = assignee.assignedToUserId;
      if (assignee.assignedToUserId && assignee.assignedToUserId !== ctx.userId && assignee.assignedToUserId !== task.assignedToUserId) {
        await this.notifications.notifyUsers([assignee.assignedToUserId], ctx.organizationId, task.outletId, { type: 'TASK_ASSIGNED', title: `Task assigned: ${dto.title ?? task.title}`, body: 'You have been assigned a task. Open it to accept and start.', link: `/tasks?task=${task.id}`, entityType: 'TASK', entityId: task.id, severity: 'INFO' });
      }
    }
    const updated = await this.prisma.task.update({ where: { id }, data: data as any });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: task.outletId, userId: ctx.userId, action: 'task.updated', entityType: 'TASK', entityId: id, before: { title: task.title, priority: task.priority, dueAt: task.dueAt, assignedToEmployeeId: task.assignedToEmployeeId }, after: data });
    return this.get(ctx, updated.id);
  }

  async remove(ctx: AuthContext, id: string) {
    const task = await this.prisma.task.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { _count: { select: { occurrences: true } } } });
    if (!task) notFound('Task not found');
    this.authz.requirePermission(ctx, 'tasks:manage', task.outletId);
    if (task.status !== 'PENDING' && task.status !== 'CANCELLED') conflict('Only tasks that have not been started can be deleted. Cancel the task instead.', 'TASK_NOT_DELETABLE');
    if (task._count.occurrences > 0) conflict('This task is the parent of recurring occurrences and cannot be deleted.', 'TASK_HAS_OCCURRENCES');
    await this.prisma.task.delete({ where: { id } });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: task.outletId, userId: ctx.userId, action: 'task.deleted', entityType: 'TASK', entityId: id, before: { title: task.title } });
    return { success: true };
  }

  private nextOccurrenceDate(from: Date, rule: string): Date {
    const d = new Date(from.getTime());
    if (rule === 'DAILY') d.setUTCDate(d.getUTCDate() + 1);
    else if (rule === 'WEEKLY') d.setUTCDate(d.getUTCDate() + 7);
    else if (rule === 'MONTHLY') d.setUTCMonth(d.getUTCMonth() + 1);
    return d;
  }

  async action(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(taskActionSchema, body);
    const existing = await this.prisma.task.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!existing) notFound('Task not found');
    const action = dto.action as TaskAction;
    this.authz.requireOutlet(ctx, existing.outletId, 'tasks:read');
    const assignee = this.isAssignee(ctx, existing);
    const canManage = this.authz.hasPermission(ctx, 'tasks:manage', existing.outletId);
    const canVerify = this.authz.hasPermission(ctx, 'tasks:verify', existing.outletId);
    const canUpdate = this.authz.hasPermission(ctx, 'tasks:update', existing.outletId);
    if (!assignee && !canManage && !canVerify && !canUpdate) forbidden('You are not assigned to this task', 'NOT_TASK_ASSIGNEE');

    const task = await this.prisma.task.findUniqueOrThrow({ where: { id } });
    const status = task.status as TaskStatus;
    const notAssignee = !this.isAssignee(ctx, task);
    let next: TaskStatus;
    const data: Record<string, unknown> = {};
    const now = new Date();
    let spawnNext = false;

    switch (action) {
      case 'ACCEPT':
        if (!assignee && !canManage) forbidden('Only the assignee can accept this task', 'NOT_TASK_ASSIGNEE');
        if (status !== 'PENDING') conflict(`Only a pending task can be accepted (current status: ${status.toLowerCase()})`, 'INVALID_TASK_TRANSITION');
        next = 'ACCEPTED';
        break;
      case 'START':
        if (!assignee && !canManage) forbidden('Only the assignee can start this task', 'NOT_TASK_ASSIGNEE');
        if (status !== 'ACCEPTED') conflict(`Accept the task before starting it (current status: ${status.toLowerCase()})`, 'INVALID_TASK_TRANSITION');
        next = 'IN_PROGRESS';
        data.startedAt = now;
        break;
      case 'SUBMIT':
        if (!assignee && !canManage) forbidden('Only the assignee can submit this task for verification', 'NOT_TASK_ASSIGNEE');
        if (status !== 'IN_PROGRESS') conflict(`Only a task in progress can be submitted (current status: ${status.toLowerCase()})`, 'INVALID_TASK_TRANSITION');
        next = 'SUBMITTED';
        data.submittedAt = now;
        break;
      case 'VERIFY':
        if (!canVerify && !canManage) forbidden('You need permission to verify tasks', 'PERMISSION_DENIED');
        if (status !== 'SUBMITTED') conflict(`Only a submitted task can be verified (current status: ${status.toLowerCase()})`, 'INVALID_TASK_TRANSITION');
        if (task.assignedToEmployeeId || task.assignedToUserId) {
          if (assignee) forbidden('You cannot verify a task assigned to you. A different reviewer must verify it.', 'SEPARATION_OF_DUTIES');
        } else if (task.createdByUserId === ctx.userId && !canManage) {
          forbidden('You cannot verify a task you created. A different reviewer must verify it.', 'SEPARATION_OF_DUTIES');
        }
        next = 'COMPLETED';
        data.completedAt = now;
        data.verifiedByUserId = ctx.userId;
        data.rejectionReason = null;
        spawnNext = task.recurrenceRule !== 'NONE';
        break;
      case 'REJECT':
        if (!canVerify && !canManage) forbidden('You need permission to verify tasks', 'PERMISSION_DENIED');
        if (status !== 'SUBMITTED') conflict(`Only a submitted task can be rejected (current status: ${status.toLowerCase()})`, 'INVALID_TASK_TRANSITION');
        if (assignee) forbidden('You cannot review your own submitted task. A different reviewer must verify it.', 'SEPARATION_OF_DUTIES');
        next = 'REJECTED';
        data.rejectionReason = dto.note ?? 'Returned for rework';
        break;
      case 'REOPEN':
        if (status === 'COMPLETED') {
          if (!canVerify && !canManage) forbidden('Only a verifier can reopen a completed task', 'PERMISSION_DENIED');
          if (notAssignee) forbidden('You cannot reopen your own completed task. A different reviewer must reopen it.', 'SEPARATION_OF_DUTIES');
        } else if (status === 'REJECTED' || status === 'CANCELLED') {
          if (!assignee && !canManage && !canVerify) forbidden('You cannot reopen this task', 'PERMISSION_DENIED');
        } else {
          conflict(`Only completed, rejected or cancelled tasks can be reopened (current status: ${status.toLowerCase()})`, 'INVALID_TASK_TRANSITION');
        }
        next = 'IN_PROGRESS';
        data.startedAt = task.startedAt ?? now;
        data.submittedAt = null;
        data.completedAt = null;
        data.verifiedByUserId = null;
        data.rejectionReason = null;
        break;
      case 'CANCEL':
        if (!canManage) forbidden('You need permission to manage tasks to cancel one', 'PERMISSION_DENIED');
        if (['COMPLETED', 'CANCELLED'].includes(status)) conflict(`A ${status.toLowerCase()} task cannot be cancelled`, 'INVALID_TASK_TRANSITION');
        next = 'CANCELLED';
        break;
      default:
        badRequest('Unsupported task action', 'INVALID_TASK_ACTION');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // Optimistic guard: only transition if status has not changed since we read it.
      const res = await tx.task.updateMany({ where: { id, status }, data: { ...(data as any), status: next } });
      if (res.count === 0) conflict('This task was updated by someone else. Refresh and try again.', 'TASK_STALE');
      await tx.taskStatusEvent.create({ data: { organizationId: ctx.organizationId, taskId: id, fromStatus: status, toStatus: next, changedByUserId: ctx.userId, note: dto.note ?? null } });
      let spawned: { id: string } | null = null;
      if (spawnNext) {
        const baseDue = task.dueAt ?? now;
        const nextDue = this.nextOccurrenceDate(baseDue, task.recurrenceRule);
        const end = task.recurrenceEndDate ? new Date(task.recurrenceEndDate) : null;
        if (!end || nextDue.getTime() <= end.getTime() + 24 * 3600 * 1000) {
          spawned = await tx.task.create({
            data: {
              organizationId: ctx.organizationId,
              outletId: task.outletId,
              title: task.title,
              description: task.description,
              departmentId: task.departmentId,
              priority: task.priority,
              status: 'PENDING',
              assignedToEmployeeId: task.assignedToEmployeeId,
              assignedToUserId: task.assignedToUserId,
              createdByUserId: task.createdByUserId ?? ctx.userId,
              dueAt: nextDue,
              recurrenceRule: task.recurrenceRule,
              recurrenceEndDate: task.recurrenceEndDate,
              parentTaskId: task.id,
            },
            select: { id: true },
          });
          await tx.taskStatusEvent.create({ data: { organizationId: ctx.organizationId, taskId: spawned.id, toStatus: 'PENDING', changedByUserId: ctx.userId, note: `Next occurrence of "${task.title}"` } });
        }
      }
      await this.audit.log({ organizationId: ctx.organizationId, outletId: task.outletId, userId: ctx.userId, action: `task.${action.toLowerCase()}`, entityType: 'TASK', entityId: id, before: { status }, after: { status: next, ...(spawned ? { nextOccurrenceId: spawned.id } : {}) }, reason: dto.note ?? null }, tx);
      return { spawned };
    });

    // Notifications (outside the transaction)
    const link = `/tasks?task=${id}`;
    if (next === 'SUBMITTED') {
      await this.notifications.notifyByPermission(ctx.organizationId, task.outletId, 'tasks:verify', {
        type: 'TASK_VERIFICATION_REQUIRED',
        title: `Task submitted for verification: ${task.title}`,
        body: `${ctx.userId === task.assignedToUserId ? 'The assignee' : 'A team member'} submitted this task.${dto.note ? ' Note: ' + dto.note : ''}`,
        link,
        entityType: 'TASK',
        entityId: id,
        severity: 'INFO',
      }, { excludeUserIds: [ctx.userId] });
    } else if (next === 'COMPLETED' || next === 'REJECTED' || next === 'CANCELLED' || (next === 'IN_PROGRESS' && (status === 'COMPLETED' || status === 'REJECTED' || status === 'CANCELLED'))) {
      const recipients = new Set<string>();
      if (task.assignedToUserId) recipients.add(task.assignedToUserId);
      if (ctx.userId !== task.createdByUserId) recipients.add(task.createdByUserId);
      recipients.delete(ctx.userId);
      if (recipients.size > 0) {
        const titles: Record<string, string> = {
          COMPLETED: `Task completed: ${task.title}`,
          REJECTED: `Task returned for rework: ${task.title}`,
          CANCELLED: `Task cancelled: ${task.title}`,
          IN_PROGRESS: `Task reopened: ${task.title}`,
        };
        await this.notifications.notifyUsers([...recipients], ctx.organizationId, task.outletId, {
          type: next === 'COMPLETED' ? 'TASK_COMPLETED' : next === 'REJECTED' ? 'TASK_REJECTED' : next === 'CANCELLED' ? 'TASK_CANCELLED' : 'TASK_REOPENED',
          title: titles[next],
          body: dto.note ?? (next === 'COMPLETED' ? 'Verified successfully.' : next === 'REJECTED' ? 'Please review the comments and resubmit.' : ''),
          link,
          entityType: 'TASK',
          entityId: id,
          severity: next === 'REJECTED' ? 'WARNING' : 'INFO',
        });
      }
    }
    if (result.spawned && task.assignedToUserId && task.assignedToUserId !== ctx.userId) {
      const child = await this.prisma.task.findUnique({ where: { id: result.spawned.id }, select: { dueAt: true } });
      await this.notifications.notifyUsers([task.assignedToUserId], ctx.organizationId, task.outletId, {
        type: 'TASK_ASSIGNED',
        title: `Recurring task scheduled: ${task.title}`,
        body: `The next occurrence is due ${child?.dueAt ? child.dueAt.toLocaleString() : 'soon'}.`,
        link: `/tasks?task=${result.spawned.id}`,
        entityType: 'TASK',
        entityId: result.spawned.id,
        severity: 'INFO',
      });
    }
    return { ...(await this.get(ctx, id)), spawnedTaskId: result.spawned?.id ?? null };
  }

  async addComment(ctx: AuthContext, id: string, body: unknown) {
    const dto = parse(taskCommentSchema, body);
    const task = await this.prisma.task.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!task) notFound('Task not found');
    this.authz.requireOutlet(ctx, task.outletId, 'tasks:read');
    const comment = await this.prisma.taskComment.create({ data: { taskId: id, authorUserId: ctx.userId, body: dto.body } });
    const recipients = new Set<string>([task.assignedToUserId, task.createdByUserId].filter((x): x is string => !!x));
    recipients.delete(ctx.userId);
    if (recipients.size > 0) {
      await this.notifications.notifyUsers([...recipients], ctx.organizationId, task.outletId, { type: 'TASK_COMMENT', title: `New comment on task: ${task.title}`, body: dto.body.slice(0, 200), link: `/tasks?task=${id}`, entityType: 'TASK', entityId: id, severity: 'INFO' });
    }
    const author = await this.prisma.user.findUnique({ where: { id: ctx.userId }, select: { fullName: true } });
    return { ...comment, authorName: author?.fullName ?? null };
  }

  async addAttachment(ctx: AuthContext, id: string, body: { fileName?: string; fileUrl?: string; mimeType?: string; sizeBytes?: number }) {
    const task = await this.prisma.task.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!task) notFound('Task not found');
    this.authz.requireAnyPermission(ctx, ['tasks:update', 'tasks:manage'], task.outletId);
    if (!body?.fileUrl || !body?.fileName) badRequest('fileName and fileUrl are required', 'VALIDATION_ERROR');
    if (!String(body.fileUrl).startsWith('/uploads/') && !/^https?:\/\//i.test(String(body.fileUrl))) badRequest('fileUrl must be an uploaded file path or an http(s) URL', 'INVALID_FILE_URL');
    if (['COMPLETED', 'CANCELLED'].includes(task.status)) conflict(`Attachments cannot be added to a ${task.status.toLowerCase()} task`, 'TASK_LOCKED');
    const attachment = await this.prisma.taskAttachment.create({
      data: { taskId: id, uploadedByUserId: ctx.userId, fileName: String(body.fileName).slice(0, 200), fileUrl: String(body.fileUrl).slice(0, 500), mimeType: body.mimeType ? String(body.mimeType).slice(0, 100) : null, sizeBytes: Math.max(0, Math.min(Number(body.sizeBytes ?? 0), 100 * 1024 * 1024)) | 0 },
    });
    await this.audit.log({ organizationId: ctx.organizationId, outletId: task.outletId, userId: ctx.userId, action: 'task.attachment_added', entityType: 'TASK', entityId: id, after: { fileName: attachment.fileName } });
    return attachment;
  }
}
