'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import Link from 'next/link';
import { AlertTriangle, CheckCheck, ChevronLeft, ChevronRight, CircleCheck, ClipboardList, Clock, MessageSquare, Paperclip, Pencil, Play, Plus, RefreshCw, RotateCcw, Search, Send, Trash2, User, XCircle } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtDateTime, fmtDate, titleCase } from '@/lib/format';
import {
  AccessDenied, Badge, Button, Card, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader, Select, StatusBadge, Textarea,
} from '@/components/ui';

interface Employee { id: string; fullName: string; employeeCode: string; designation: string | null; departmentId: string | null; outletId: string | null }
interface Department { id: string; name: string; isActive: boolean }
interface TaskRow {
  id: string; outletId: string; title: string; description?: string | null; departmentId: string | null; priority: string; status: string;
  assignedToEmployeeId: string | null; dueAt: string | null; createdAt: string; recurrenceRule: string; rejectionReason?: string | null;
  assignee?: { id: string; fullName: string; employeeCode: string; designation?: string | null } | null;
  department?: { id: string; name: string } | null; outlet?: { id: string; name: string; code: string } | null;
  isOverdue: boolean; isAssignedToMe: boolean; _count?: { comments: number; attachments: number };
}
interface TaskComment { id: string; body: string; createdAt: string; authorName?: string | null }
interface TaskEvent { id: string; fromStatus?: string | null; toStatus: string; note?: string | null; createdAt: string; changedByName?: string | null }
interface Attachment { id: string; fileName: string; fileUrl: string; mimeType?: string | null; sizeBytes?: number; createdAt: string }
interface TaskDetail extends TaskRow { comments: TaskComment[]; statusEvents: TaskEvent[]; attachments: Attachment[]; createdByName?: string | null; verifiedByName?: string | null; startedAt?: string | null; submittedAt?: string | null; completedAt?: string | null }

const STATUSES = ['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'COMPLETED', 'REJECTED', 'CANCELLED'];
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const RECURRENCES = ['NONE', 'DAILY', 'WEEKLY', 'MONTHLY'];
const emptyForm = { title: '', description: '', departmentId: '', priority: 'MEDIUM', assignedToEmployeeId: '', dueAt: '', recurrenceRule: 'NONE' };

export default function TasksPage() {
  const qc = useQueryClient();
  const { can, me, outletId } = useAuth();
  const canRead = can('tasks:read');
  const canManage = can('tasks:manage');
  const canVerify = can('tasks:verify');
  const canUpdate = can('tasks:update');

  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [assignee, setAssignee] = useState('');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ mode: 'create' | 'edit'; task?: TaskDetail } | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [attachName, setAttachName] = useState('');
  const [attachUrl, setAttachUrl] = useState('');
  const [actionNote, setActionNote] = useState('');
  const deepLinkDone = useRef(false);

  // Deep links from notifications/jobs: /tasks?task=<id> or /tasks?taskId=<id> opens the task detail.
  useEffect(() => {
    if (deepLinkDone.current) return;
    deepLinkDone.current = true;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('taskId') ?? params.get('task');
    if (id) setDetailId(id);
  }, []);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['tasks', outletId, status, priority, assignee, search, page],
    queryFn: () => api.page<TaskRow>(`/tasks${qs({ outletId: outletId ?? undefined, status: status || undefined, priority: priority || undefined, assignee: assignee || undefined, search: search || undefined, page, pageSize: 30 })}`),
    enabled: canRead,
    placeholderData: keepPreviousData,
  });
  const rows = data?.data ?? [];
  const meta = data?.meta ?? {};

  const employeesQ = useQuery({ queryKey: ['employees'], queryFn: () => api.get<Employee[]>('/employees'), enabled: canRead && (!!edit || !!detailId) });
  const deptsQ = useQuery({ queryKey: ['departments'], queryFn: () => api.get<Department[]>('/departments'), enabled: canRead && (!!edit || !!detailId) });
  const detailQ = useQuery({ queryKey: ['task', detailId], queryFn: () => api.get<TaskDetail>(`/tasks/${detailId}`), enabled: !!detailId });

  const employees = employeesQ.data ?? [];
  const departments = deptsQ.data ?? [];
  const myUserId = me?.user?.id;

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ['tasks'] });
    await qc.invalidateQueries({ queryKey: ['task'] });
    await qc.invalidateQueries({ queryKey: ['reports'] });
    await refetch();
  };

  const run = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try { await fn(); toast.success(msg); await invalidate(); return true; }
    catch (e) { toast.error(errMsg(e)); return false; }
    finally { setBusy(null); }
  };

  const openCreate = () => {
    setForm({ ...emptyForm, dueAt: new Date(Date.now() + 86400000).toISOString().slice(0, 16) });
    setFormError(null); setEdit({ mode: 'create' });
  };
  const openEdit = (t: TaskDetail) => {
    setForm({ title: t.title, description: t.description ?? '', departmentId: t.departmentId ?? '', priority: t.priority, assignedToEmployeeId: t.assignedToEmployeeId ?? '', dueAt: t.dueAt ? t.dueAt.slice(0, 16) : '', recurrenceRule: t.recurrenceRule ?? 'NONE' });
    setFormError(null); setEdit({ mode: 'edit', task: t });
  };
  const submitForm = async () => {
    setFormError(null);
    if (!form.title.trim()) { setFormError(new Error('Task title is required.')); return; }
    setSaving(true);
    try {
      const payload = {
        title: form.title.trim(), description: form.description.trim() || null, departmentId: form.departmentId || null, priority: form.priority,
        assignedToEmployeeId: form.assignedToEmployeeId || null, dueAt: form.dueAt ? new Date(form.dueAt).toISOString() : null,
        recurrenceRule: form.recurrenceRule,
      };
      if (edit?.mode === 'edit' && edit.task) {
        await api.patch(`/tasks/${edit.task.id}`, { title: payload.title, description: payload.description, departmentId: payload.departmentId, priority: payload.priority, assignedToEmployeeId: payload.assignedToEmployeeId, dueAt: payload.dueAt });
        toast.success('Task updated');
      } else {
        await api.post('/tasks', { ...payload, outletId });
        toast.success('Task created');
      }
      setEdit(null);
      await invalidate();
    } catch (e) { setFormError(e); } finally { setSaving(false); }
  };
  const removeTask = async (t: TaskRow) => {
    if (!window.confirm(`Delete task “${t.title}”?`)) return;
    await run(`del-${t.id}`, () => api.del(`/tasks/${t.id}`), 'Task deleted');
  };
  const action = async (t: TaskDetail, act: string) => {
    const ok = await run(`act-${t.id}-${act}`, () => api.post(`/tasks/${t.id}/actions`, { action: act, note: actionNote.trim() || null }), `Task ${act.toLowerCase()} successful`);
    if (ok) setActionNote('');
  };
  const addComment = async (t: TaskDetail) => {
    if (!comment.trim()) return;
    const ok = await run(`comment-${t.id}`, () => api.post(`/tasks/${t.id}/comments`, { body: comment.trim() }), 'Comment added');
    if (ok) setComment('');
  };
  const addAttachment = async (t: TaskDetail) => {
    if (!attachName.trim() || !attachUrl.trim()) { toast.error('Provide a file name and URL.'); return; }
    const ok = await run(`attach-${t.id}`, () => api.post(`/tasks/${t.id}/attachments`, { fileName: attachName.trim(), fileUrl: attachUrl.trim(), mimeType: null, sizeBytes: 0 }), 'Attachment linked');
    if (ok) { setAttachName(''); setAttachUrl(''); }
  };

  const counts = useMemo(() => ({
    total: Number(meta.total ?? rows.length),
    mine: rows.filter((r) => r.isAssignedToMe).length,
    overdue: rows.filter((r) => r.isOverdue).length,
    open: rows.filter((r) => !['COMPLETED', 'CANCELLED'].includes(r.status)).length,
  }), [rows, meta]);

  if (!canRead) return <AccessDenied permission="tasks:read" />;

  const detail = detailQ.data;
  const assigneeId = detail?.assignedToEmployeeId;
  const isAssignee = !!(detail && (detail.isAssignedToMe || (myUserId && detail.assignedToEmployeeId && employees.find((e) => e.id === assigneeId) && false)));
  const actionsFor = (t?: TaskDetail): { act: string; label: string; variant?: 'primary' | 'outline' | 'success' | 'danger'; needsNote?: boolean }[] => {
    if (!t) return [];
    const list: { act: string; label: string; variant?: 'primary' | 'outline' | 'success' | 'danger'; needsNote?: boolean }[] = [];
    const mine = t.isAssignedToMe || (!!myUserId && !!t.assignedToEmployeeId && employees.some((e) => e.id === t.assignedToEmployeeId && false));
    if (t.status === 'PENDING' && (mine || canManage)) list.push({ act: 'ACCEPT', label: 'Accept', variant: 'primary' });
    if (t.status === 'ACCEPTED' && (mine || canManage)) list.push({ act: 'START', label: 'Start', variant: 'primary' });
    if (t.status === 'IN_PROGRESS' && (mine || canManage)) list.push({ act: 'SUBMIT', label: 'Submit for verification', variant: 'primary' });
    if (t.status === 'SUBMITTED' && (canVerify || canManage)) {
      list.push({ act: 'VERIFY', label: 'Verify & complete', variant: 'success' });
      list.push({ act: 'REJECT', label: 'Return for rework', variant: 'danger', needsNote: true });
    }
    if (['COMPLETED', 'REJECTED', 'CANCELLED'].includes(t.status) && (canVerify || canManage || mine)) list.push({ act: 'REOPEN', label: 'Reopen', variant: 'outline' });
    if (!['COMPLETED', 'CANCELLED'].includes(t.status) && canManage) list.push({ act: 'CANCEL', label: 'Cancel task', variant: 'danger', needsNote: true });
    return list;
  };

  return (
    <div>
      <PageHeader
        title="Tasks & Checklists"
        subtitle="Operational work with assignee-only execution and independent verification. Verification cannot be done by the assignee."
        actions={
          <>
            <Button variant="outline" onClick={() => refetch()} loading={isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canManage ? <Button onClick={openCreate}><Plus className="h-4 w-4" /> New task</Button> : null}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Mini label="Tasks on page" value={String(counts.total)} />
        <Mini label="Open on page" value={String(counts.open)} tone="text-orange-700" />
        <Mini label="Assigned to me" value={String(counts.mine)} tone="text-blue-700" />
        <Mini label="Overdue" value={String(counts.overdue)} tone={counts.overdue > 0 ? 'text-rose-600' : 'text-slate-900'} />
      </div>

      <Card>
        <div className="flex flex-wrap items-end gap-2 border-b border-slate-100 p-3">
          <form className="relative min-w-[220px] flex-1" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(searchInput.trim()); }}>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search tasks…" className="pl-9" />
          </form>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-auto min-w-[140px]"><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
          <Select value={priority} onChange={(e) => { setPriority(e.target.value); setPage(1); }} className="w-auto min-w-[130px]"><option value="">All priorities</option>{PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}</Select>
          <Select value={assignee} onChange={(e) => { setAssignee(e.target.value); setPage(1); }} className="w-auto min-w-[130px]">
            <option value="">All assignees</option>
            <option value="me">Assigned to me</option>
            {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.fullName}</option>)}
          </Select>
        </div>
        {isLoading ? <LoadingBlock label="Loading tasks…" /> : error ? <ErrorBlock error={error} onRetry={() => refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={ClipboardList} title="No tasks found" hint={canManage ? 'Create tasks for cleaning, maintenance, opening/closing checks or other recurring work.' : 'No tasks match these filters.'} action={canManage ? <Button onClick={openCreate}><Plus className="h-4 w-4" /> New task</Button> : undefined} />
        ) : (
          <div className="divide-y divide-slate-100">
            {rows.map((t) => (
              <div key={t.id} className="flex flex-col gap-3 p-4 hover:bg-slate-50/50 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <button type="button" onClick={() => setDetailId(t.id)} className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-orange-700 hover:bg-orange-100"><ClipboardList className="h-4 w-4" /></button>
                  <div className="min-w-0">
                    <button type="button" onClick={() => setDetailId(t.id)} className="text-left text-sm font-semibold text-slate-900 hover:text-orange-700 hover:underline">{t.title}</button>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <StatusBadge status={t.status} />
                      <Badge tone={t.priority === 'URGENT' ? 'red' : t.priority === 'HIGH' ? 'amber' : 'slate'}>{t.priority}</Badge>
                      {t.assignee ? <span className="inline-flex items-center gap-1"><User className="h-3 w-3" />{t.assignee.fullName}</span> : <span className="text-slate-400">Unassigned</span>}
                      {t.department ? <span>{t.department.name}</span> : null}
                      {t.dueAt ? <span className={t.isOverdue ? 'font-semibold text-rose-600' : ''}><Clock className="mr-0.5 inline h-3 w-3" />Due {fmtDate(t.dueAt)}{t.isOverdue ? ' · overdue' : ''}</span> : null}
                      {t.recurrenceRule !== 'NONE' ? <span className="text-violet-600">↻ {titleCase(t.recurrenceRule)}</span> : null}
                      {(t._count?.comments ?? 0) > 0 ? <span className="inline-flex items-center gap-1"><MessageSquare className="h-3 w-3" />{t._count?.comments}</span> : null}
                      {t.isAssignedToMe ? <Badge tone="blue">Yours</Badge> : null}
                    </div>
                    {t.description ? <p className="mt-1 line-clamp-1 text-xs text-slate-500">{t.description}</p> : null}
                    {t.status === 'REJECTED' && t.rejectionReason ? <p className="mt-1 text-[11px] text-rose-600">Returned: {t.rejectionReason}</p> : null}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {(canManage || canUpdate) && !['COMPLETED', 'CANCELLED'].includes(t.status) ? <Button size="sm" variant="ghost" onClick={async () => { const d = await api.get<TaskDetail>(`/tasks/${t.id}`); openEdit(d); }}><Pencil className="h-3.5 w-3.5" /></Button> : null}
                  {canManage ? <Button size="sm" variant="ghost" className="text-rose-500 hover:bg-rose-50" loading={busy === `del-${t.id}`} onClick={() => removeTask(t)}><Trash2 className="h-3.5 w-3.5" /></Button> : null}
                  <Button size="sm" variant="outline" onClick={() => setDetailId(t.id)}>Open</Button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          <span>Showing {rows.length} of {Number(meta.total ?? 0)} tasks</span>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeft className="h-3.5 w-3.5" /> Prev</Button>
            <span className="px-2">Page {page} / {Math.max(1, Number(meta.totalPages ?? 1))}</span>
            <Button variant="outline" size="sm" disabled={page >= Number(meta.totalPages ?? 1)} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight className="h-3.5 w-3.5" /></Button>
          </div>
        </div>
      </Card>

      {/* Task detail */}
      <Modal open={!!detailId} onClose={() => { setDetailId(null); setActionNote(''); setComment(''); }} title={detail ? detail.title : 'Task'} description={detail ? `${detail.outlet?.name} · ${detail.department?.name ?? 'No department'} · created ${fmtDateTime(detail.createdAt)}` : undefined} wide footer={
        <>
          {detail && (canManage || canUpdate) && !['COMPLETED', 'CANCELLED'].includes(detail.status) ? <Button variant="outline" onClick={() => openEdit(detail)}><Pencil className="h-4 w-4" /> Edit</Button> : null}
          <Button variant="outline" onClick={() => setDetailId(null)}>Close</Button>
        </>
      }>
        {detailQ.isLoading || !detail ? <LoadingBlock label="Loading task…" /> : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={detail.status} /><Badge tone={detail.priority === 'URGENT' ? 'red' : detail.priority === 'HIGH' ? 'amber' : 'slate'}>{detail.priority}</Badge>
              {detail.isOverdue ? <Badge tone="red"><AlertTriangle className="h-3 w-3" /> Overdue</Badge> : null}
              {detail.assignee ? <span className="text-xs text-slate-600">Assigned to <b>{detail.assignee.fullName}</b> ({detail.assignee.employeeCode})</span> : <span className="text-xs text-slate-400">Unassigned</span>}
              {detail.dueAt ? <span className="text-xs text-slate-500">· Due {fmtDateTime(detail.dueAt)}</span> : null}
            </div>
            {detail.description ? <p className="whitespace-pre-line rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">{detail.description}</p> : null}
            {detail.rejectionReason ? <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"><b>Returned for rework:</b> {detail.rejectionReason}</div> : null}

            {actionsFor(detail).length > 0 ? (
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Actions</div>
                <Field label="Note (required for return / cancel)" hint="Recorded in the task's audit trail.">
                  <Input value={actionNote} onChange={(e) => setActionNote(e.target.value)} placeholder="Optional note" />
                </Field>
                <div className="mt-2 flex flex-wrap gap-2">
                  {actionsFor(detail).map((a) => (
                    <Button key={a.act} size="sm" variant={a.variant ?? 'primary'} loading={busy === `act-${detail.id}-${a.act}`} disabled={(a.needsNote ?? false) && actionNote.trim().length < 3} onClick={() => action(detail, a.act)}>
                      {a.act === 'VERIFY' ? <CircleCheck className="h-3.5 w-3.5" /> : a.act === 'REJECT' ? <XCircle className="h-3.5 w-3.5" /> : a.act === 'START' ? <Play className="h-3.5 w-3.5" /> : a.act === 'REOPEN' ? <RotateCcw className="h-3.5 w-3.5" /> : <CheckCheck className="h-3.5 w-3.5" />}
                      {a.label}
                    </Button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-slate-400">Assignee-only accept / start / submit. A different reviewer must verify or return a submitted task.</p>
              </div>
            ) : null}

            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center justify-between"><span className="text-xs font-bold uppercase tracking-wide text-slate-500">Comments ({detail.comments.length})</span></div>
                <div className="space-y-2">
                  {detail.comments.length === 0 ? <p className="text-xs text-slate-400">No comments yet.</p> : detail.comments.map((c) => (
                    <div key={c.id} className="rounded-lg bg-slate-50 p-2.5 text-xs"><div className="flex justify-between"><b className="text-slate-800">{c.authorName ?? 'User'}</b><span className="text-[10px] text-slate-400">{fmtDateTime(c.createdAt)}</span></div><p className="mt-1 whitespace-pre-line text-slate-600">{c.body}</p></div>
                  ))}
                  <div className="flex gap-2">
                    <Input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment…" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addComment(detail); } }} />
                    <Button size="icon" loading={busy === `comment-${detail.id}`} onClick={() => addComment(detail)} aria-label="Post comment"><Send className="h-4 w-4" /></Button>
                  </div>
                </div>
              </div>
              <div>
                <div className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Attachments ({detail.attachments.length})</div>
                {detail.attachments.length === 0 ? <p className="text-xs text-slate-400">No attachments yet.</p> : (
                  <ul className="mb-2 space-y-1.5">{detail.attachments.map((a) => <li key={a.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"><a href={a.fileUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-blue-700 hover:underline"><Paperclip className="h-3.5 w-3.5" />{a.fileName}</a><span className="text-[10px] text-slate-400">{fmtDate(a.createdAt)}</span></li>)}</ul>
                )}
                <div className="space-y-2 rounded-lg border border-slate-200 p-2.5">
                  <Input value={attachName} onChange={(e) => setAttachName(e.target.value)} placeholder="File name" />
                  <Input value={attachUrl} onChange={(e) => setAttachUrl(e.target.value)} placeholder="File URL or /uploads/..." />
                  <Button size="sm" variant="outline" loading={busy === `attach-${detail.id}`} onClick={() => addAttachment(detail)}><Paperclip className="h-3.5 w-3.5" /> Link file</Button>
                </div>
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Status history</div>
              <ol className="space-y-1.5">
                {detail.statusEvents.map((ev) => (
                  <li key={ev.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    {ev.fromStatus ? <><StatusBadge status={ev.fromStatus} /><span className="text-slate-400">→</span></> : null}
                    <StatusBadge status={ev.toStatus} />
                    <span className="text-[11px] text-slate-400">{fmtDateTime(ev.createdAt)}{ev.changedByName ? ` · ${ev.changedByName}` : ''}</span>
                    {ev.note ? <span className="w-full text-[11px] text-slate-500">{ev.note}</span> : null}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </Modal>

      {/* Create / edit */}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.mode === 'edit' ? 'Edit task' : 'New task'} description="Tasks can be assigned to employees and optionally repeat. Recurrence spawns the next occurrence when verified." wide footer={<><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={submitForm} loading={saving}>{edit?.mode === 'edit' ? 'Save changes' : 'Create task'}</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={formError} />
          <Field label="Title" required><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Deep clean tandoor area" /></Field>
          <Field label="Description"><Textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Instructions for the assignee" /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Priority"><Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>{PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}</Select></Field>
            <Field label="Department"><Select value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}><option value="">No department</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
            <Field label="Assign to"><Select value={form.assignedToEmployeeId} onChange={(e) => setForm({ ...form, assignedToEmployeeId: e.target.value })}><option value="">Unassigned</option>{employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeCode})</option>)}</Select></Field>
            <Field label="Due date/time"><Input type="datetime-local" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></Field>
          </div>
          <Field label="Recurrence" hint="A new task is created automatically when a recurring task is verified."><Select value={form.recurrenceRule} onChange={(e) => setForm({ ...form, recurrenceRule: e.target.value })}>{RECURRENCES.map((r) => <option key={r} value={r}>{r === 'NONE' ? 'Does not repeat' : titleCase(r)}</option>)}</Select></Field>
          {edit?.mode === 'create' ? <p className="text-[11px] text-slate-400">Task belongs to the selected outlet. You can edit the assignment, priority and due date later; title and recurrence are fixed after creation.</p> : null}
        </div>
      </Modal>
    </div>
  );
}

function Mini({ label, value, tone = 'text-slate-900' }: { label: string; value: string; tone?: string }) {
  return <Card className="px-4 py-3"><div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div><div className={`mt-0.5 text-xl font-bold tabular-nums ${tone}`}>{value}</div></Card>;
}
