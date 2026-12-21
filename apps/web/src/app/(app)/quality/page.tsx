'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle, CalendarDays, CheckCircle2, ClipboardCheck, ClipboardList, Eye, Pencil, Play, Plus, RefreshCw,
  Save, ShieldCheck, Trash2, XCircle,
} from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth, type AuthOutlet } from '@/lib/auth';
import { errMsg, fmtDate, fmtDateTime, titleCase, todayISO } from '@/lib/format';
import {
  AccessDenied, Badge, Button, Card, CardHeader, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader,
  Select, StatusBadge, Table, Tabs, Td, Textarea, Th,
} from '@/components/ui';

const CATEGORIES = ['OPENING', 'CLOSING', 'KITCHEN_HYGIENE', 'FRIDGE_TEMP', 'FOOD_QUALITY', 'CLEANING', 'EQUIPMENT', 'INCIDENT'];
const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'PER_SHIFT', 'ADHOC'];
const RUN_STATUSES = ['PENDING', 'IN_PROGRESS', 'SUBMITTED', 'VERIFIED', 'REJECTED'];

interface TemplateItem { id?: string; label: string; requiresPhoto: boolean; requiresValue: boolean; valueUnit?: string | null; sortOrder?: number }
interface Template {
  id: string; outletId: string | null; title: string; description?: string | null; category: string; frequency: string;
  assigneeRoleId?: string | null; isActive: boolean; outlet?: { id: string; name: string; code: string } | null;
  assigneeRole?: { id: string; name?: string } | null; items: TemplateItem[];
}
interface RunItem { id: string; label: string; result?: string | null; value?: string | null; remarks?: string | null; photoUrl?: string | null; requiresPhoto?: boolean; requiresValue?: boolean; valueUnit?: string | null }
interface Run {
  id: string; outletId: string; templateId: string; runDate: string; status: string; assignedToEmployeeId?: string | null;
  notes?: string | null; verificationNote?: string | null; submittedAt?: string | null; verifiedAt?: string | null; createdAt: string;
  template?: { id: string; title: string; category: string; frequency: string; description?: string | null } | null;
  outlet?: { id: string; name: string; code: string } | null;
  assignedEmployee?: { id: string; fullName: string; employeeCode: string } | null;
  items?: RunItem[];
}
interface EmployeeLite { id: string; fullName: string; employeeCode: string; outletId?: string | null; employmentStatus?: string }
interface RoleLite { id: string; name: string; code: string }

type TemplateForm = {
  title: string; description: string; category: string; frequency: string; outletId: string; assigneeRoleId: string; isActive: boolean;
  items: { label: string; requiresPhoto: boolean; requiresValue: boolean; valueUnit: string }[];
};

const blankTemplateForm = (): TemplateForm => ({
  title: '', description: '', category: 'CLEANING', frequency: 'WEEKLY', outletId: '', assigneeRoleId: '', isActive: true,
  items: [{ label: '', requiresPhoto: false, requiresValue: false, valueUnit: '' }],
});

export default function QualityPage() {
  const { can, canAny, me, outletId } = useAuth();
  const qc = useQueryClient();
  const canRead = can('quality:read');
  const canManage = can('quality:manage');
  const canVerify = can('quality:verify');
  const canView = canAny(['quality:read', 'quality:manage', 'quality:verify']);

  const [tab, setTab] = useState('runs');
  const [runStatus, setRunStatus] = useState('');
  const [runCategory, setRunCategory] = useState('');
  const [assignedToMe, setAssignedToMe] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [createRunOpen, setCreateRunOpen] = useState(false);
  const [runForm, setRunForm] = useState({ outletId: '', templateId: '', runDate: todayISO(), assignedToEmployeeId: '' });
  const [runFormError, setRunFormError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [detailRunId, setDetailRunId] = useState<string | null>(null);
  const [templateModal, setTemplateModal] = useState<{ open: boolean; template: Template | null }>({ open: false, template: null });

  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const p = sp.get('tab');
      const linkedRun = sp.get('run') || sp.get('runId');
      if (p === 'runs' || p === 'templates') setTab(p);
      if (linkedRun) {
        setTab('runs');
        setDetailRunId(linkedRun);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const runsQ = useQuery({
    queryKey: ['quality-runs', runStatus, runCategory, assignedToMe, from, to],
    queryFn: () =>
      api.get<Run[]>(
        `/quality/runs${qs({
          status: runStatus || undefined, category: runCategory || undefined, assignedToMe: assignedToMe ? 'true' : undefined,
          from: from || undefined, to: to || undefined,
        })}`,
      ),
    enabled: canRead && tab === 'runs',
  });

  const templatesQ = useQuery({
    queryKey: ['quality-templates'],
    queryFn: () => api.get<Template[]>('/quality/templates'),
    enabled: canRead,
  });

  const employeesQ = useQuery({
    queryKey: ['quality-employees'],
    queryFn: () => api.get<EmployeeLite[]>('/employees?active=true'),
    enabled: canRead && can('employees:read'),
  });

  const rolesQ = useQuery({
    queryKey: ['quality-roles'],
    queryFn: () => api.get<RoleLite[]>('/roles'),
    enabled: can('roles:read') && canView,
  });

  const templates = templatesQ.data ?? [];
  const runs = runsQ.data ?? [];
  const employees = employeesQ.data ?? [];
  const roles = rolesQ.data ?? [];
  const activeTemplates = useMemo(() => templates.filter((t) => t.isActive), [templates]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['quality-runs'] });
    void qc.invalidateQueries({ queryKey: ['quality-templates'] });
    void qc.invalidateQueries({ queryKey: ['quality-run'] });
  };

  const openCreateRun = () => {
    setRunFormError(null);
    const oid = outletId ?? me?.outlets[0]?.id ?? '';
    setRunForm({ outletId: oid, templateId: '', runDate: todayISO(), assignedToEmployeeId: '' });
    setCreateRunOpen(true);
  };

  const eligibleTemplates = useMemo(
    () => activeTemplates.filter((t) => !t.outletId || t.outletId === runForm.outletId),
    [activeTemplates, runForm.outletId],
  );
  const eligibleEmployees = useMemo(
    () => employees.filter((e) => !runForm.outletId || !e.outletId || e.outletId === runForm.outletId),
    [employees, runForm.outletId],
  );

  const submitRun = async () => {
    setRunFormError(null);
    setBusy('create-run');
    try {
      await api.post('/quality/runs', {
        outletId: runForm.outletId,
        templateId: runForm.templateId,
        runDate: runForm.runDate || undefined,
        assignedToEmployeeId: runForm.assignedToEmployeeId || null,
      });
      toast.success('Checklist run created');
      setCreateRunOpen(false);
      invalidate();
    } catch (err) {
      setRunFormError(err);
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  const startRun = async (run: Run) => {
    setBusy(`start-${run.id}`);
    try {
      await api.post(`/quality/runs/${run.id}/start`);
      toast.success('Checklist started');
      invalidate();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  const deleteTemplate = async (t: Template) => {
    if (!window.confirm(`Delete checklist template "${t.title}"? Existing runs are kept.`)) return;
    setBusy(`del-${t.id}`);
    try {
      await api.del(`/quality/templates/${t.id}`);
      toast.success('Template deleted');
      invalidate();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  if (!canView || !canRead) {
    return (
      <div className="space-y-5">
        <PageHeader title="Quality & Hygiene" subtitle="Hygiene audits, checklists and inspections." />
        <AccessDenied permission="quality:read" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quality & Hygiene"
        subtitle="Run hygiene audits, assign checklists and verify submitted inspections."
        actions={
          <>
            <Button variant="outline" onClick={() => { void runsQ.refetch(); void templatesQ.refetch(); }} loading={runsQ.isFetching || templatesQ.isFetching}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            {canManage && tab === 'runs' ? <Button onClick={openCreateRun}><Plus className="h-4 w-4" /> New checklist run</Button> : null}
            {canManage && tab === 'templates' ? <Button onClick={() => setTemplateModal({ open: true, template: null })}><Plus className="h-4 w-4" /> New template</Button> : null}
          </>
        }
      />

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'runs', label: <span className="inline-flex items-center gap-1.5"><ClipboardCheck className="h-3.5 w-3.5" /> Checklist runs</span> },
          { id: 'templates', label: <span className="inline-flex items-center gap-1.5"><ClipboardList className="h-3.5 w-3.5" /> Templates</span>, count: templates.length },
        ]}
      />

      {tab === 'runs' ? (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-end gap-3 p-4">
              <Field label="Status" className="w-40">
                <Select value={runStatus} onChange={(e) => setRunStatus(e.target.value)}>
                  <option value="">All statuses</option>
                  {RUN_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                </Select>
              </Field>
              <Field label="Category" className="w-48">
                <Select value={runCategory} onChange={(e) => setRunCategory(e.target.value)}>
                  <option value="">All categories</option>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
                </Select>
              </Field>
              <Field label="From" className="w-40"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To" className="w-40"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
              <label className="flex h-9 cursor-pointer items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" className="h-4 w-4 accent-orange-600" checked={assignedToMe} onChange={(e) => setAssignedToMe(e.target.checked)} /> Assigned to me
              </label>
              {(runStatus || runCategory || from || to || assignedToMe) ? (
                <Button size="sm" variant="ghost" onClick={() => { setRunStatus(''); setRunCategory(''); setFrom(''); setTo(''); setAssignedToMe(false); }}>Clear filters</Button>
              ) : null}
            </div>
          </Card>

          <Card>
            {runsQ.isLoading ? <LoadingBlock label="Loading checklist runs." /> : runsQ.error ? <ErrorBlock error={runsQ.error} onRetry={() => runsQ.refetch()} /> : runs.length === 0 ? (
              <EmptyState
                icon={ShieldCheck}
                title="No checklist runs found"
                hint={canManage ? 'Generate a checklist run from an active template to start an inspection.' : 'Checklists assigned to your outlet will appear here.'}
                action={canManage ? <Button onClick={openCreateRun}><Plus className="h-4 w-4" /> New checklist run</Button> : undefined}
              />
            ) : (
              <Table
                colSpan={8}
                head={<tr><Th>Checklist</Th><Th>Outlet</Th><Th>Run date</Th><Th>Assigned to</Th><Th>Category</Th><Th>Status</Th><Th className="text-right">Progress</Th><Th className="text-right">Actions</Th></tr>}
              >
                {runs.map((r) => {
                  const done = (r.items ?? []).filter((i) => !!i.result).length;
                  const total = (r.items ?? []).length;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/60">
                      <Td>
                        <p className="font-medium text-slate-800">{r.template?.title ?? 'Checklist'}</p>
                        <p className="text-[11px] text-slate-400">{r.template?.frequency ? titleCase(r.template.frequency) : '-'} frequency</p>
                      </Td>
                      <Td className="text-xs text-slate-600">{r.outlet?.name ?? '-'}</Td>
                      <Td className="whitespace-nowrap text-xs text-slate-600">{fmtDate(r.runDate)}</Td>
                      <Td className="text-xs text-slate-600">{r.assignedEmployee ? `${r.assignedEmployee.fullName} (${r.assignedEmployee.employeeCode})` : '-'}</Td>
                      <Td>{r.template?.category ? <Badge tone="slate">{titleCase(r.template.category)}</Badge> : '-'}</Td>
                      <Td>
                        <StatusBadge status={r.status} />
                        {r.verificationNote && (r.status === 'REJECTED' || r.status === 'VERIFIED') ? (
                          <p className="mt-0.5 max-w-[160px] truncate text-[11px] text-slate-400" title={r.verificationNote}>{r.verificationNote}</p>
                        ) : null}
                      </Td>
                      <Td className="text-right text-xs tabular-nums text-slate-600">{total > 0 ? `${done}/${total}` : '-'}</Td>
                      <Td className="text-right">
                        <div className="flex justify-end gap-1.5">
                          {r.status === 'PENDING' && canManage ? (
                            <Button size="sm" variant="outline" loading={busy === `start-${r.id}`} onClick={() => void startRun(r)}><Play className="h-3.5 w-3.5" /> Start</Button>
                          ) : null}
                          <Button size="sm" variant={r.status === 'SUBMITTED' && canVerify && !canManage ? 'primary' : 'outline'} onClick={() => setDetailRunId(r.id)}>
                            <Eye className="h-3.5 w-3.5" /> {r.status === 'PENDING' || r.status === 'IN_PROGRESS' || r.status === 'SUBMITTED' ? 'Open / fill' : 'View'}
                          </Button>
                        </div>
                      </Td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Card>
        </div>
      ) : null}

      {tab === 'templates' ? (
        <Card>
          <CardHeader title="Checklist templates" subtitle="Reusable hygiene and quality checklists. Organization-wide templates can be used at any outlet." />
          {templatesQ.isLoading ? <LoadingBlock label="Loading templates." /> : templatesQ.error ? <ErrorBlock error={templatesQ.error} onRetry={() => templatesQ.refetch()} /> : templates.length === 0 ? (
            <EmptyState icon={ClipboardList} title="No checklist templates" hint="Create a template with checklist items to start running inspections." action={canManage ? <Button onClick={() => setTemplateModal({ open: true, template: null })}><Plus className="h-4 w-4" /> New template</Button> : undefined} />
          ) : (
            <Table
              colSpan={7}
              head={<tr><Th>Template</Th><Th>Category</Th><Th>Frequency</Th><Th>Outlet</Th><Th className="text-right">Items</Th><Th>Status</Th><Th className="text-right">Actions</Th></tr>}
            >
              {templates.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50/60">
                  <Td>
                    <p className="font-medium text-slate-800">{t.title}</p>
                    {t.description ? <p className="max-w-[340px] truncate text-xs text-slate-500">{t.description}</p> : null}
                  </Td>
                  <Td><Badge tone="violet">{titleCase(t.category)}</Badge></Td>
                  <Td className="text-xs text-slate-600">{titleCase(t.frequency)}</Td>
                  <Td className="text-xs text-slate-600">{t.outlet ? t.outlet.name : <Badge tone="blue">Org-wide</Badge>}</Td>
                  <Td className="text-right tabular-nums">{t.items?.length ?? 0}</Td>
                  <Td><Badge tone={t.isActive ? 'green' : 'slate'}>{t.isActive ? 'Active' : 'Inactive'}</Badge></Td>
                  <Td className="text-right">
                    {canManage ? (
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => setTemplateModal({ open: true, template: t })}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                        <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" loading={busy === `del-${t.id}`} onClick={() => void deleteTemplate(t)}><Trash2 className="h-3.5 w-3.5" /></Button>
                      </div>
                    ) : <span className="text-xs text-slate-400">View only</span>}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      ) : null}

      {/* Create run modal */}
      <Modal
        open={createRunOpen}
        onClose={() => setCreateRunOpen(false)}
        title="New checklist run"
        description="Generate a run from an active template. Each template can only be run once per day per outlet."
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateRunOpen(false)}>Cancel</Button>
            <Button onClick={submitRun} loading={busy === 'create-run'} disabled={!runForm.outletId || !runForm.templateId}>Create run</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Outlet" required>
            <Select
              value={runForm.outletId}
              onChange={(e) => setRunForm({ ...runForm, outletId: e.target.value, templateId: '', assignedToEmployeeId: '' })}
            >
              <option value="">Select outlet</option>
              {(me?.outlets ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </Field>
          <Field label="Template" required hint={eligibleTemplates.length === 0 ? 'No active templates are available for this outlet.' : undefined}>
            <Select value={runForm.templateId} onChange={(e) => setRunForm({ ...runForm, templateId: e.target.value })}>
              <option value="">Select template</option>
              {eligibleTemplates.map((t) => (
                <option key={t.id} value={t.id}>{t.title} ({titleCase(t.category)} - {titleCase(t.frequency)})</option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Run date" required>
              <Input type="date" value={runForm.runDate} onChange={(e) => setRunForm({ ...runForm, runDate: e.target.value })} />
            </Field>
            <Field label="Assign to employee (optional)">
              <Select value={runForm.assignedToEmployeeId} onChange={(e) => setRunForm({ ...runForm, assignedToEmployeeId: e.target.value })}>
                <option value="">Unassigned</option>
                {eligibleEmployees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
              </Select>
            </Field>
          </div>
          {formErrorBox(runFormError)}
        </div>
      </Modal>

      {detailRunId ? (
        <RunDetailModal
          runId={detailRunId}
          canManage={canManage}
          canVerify={canVerify}
          onClose={() => setDetailRunId(null)}
          onChanged={invalidate}
        />
      ) : null}

      {templateModal.open ? (
        <TemplateModal
          template={templateModal.template}
          outlets={me?.outlets ?? []}
          roles={roles}
          onClose={() => setTemplateModal({ open: false, template: null })}
          onSaved={() => { setTemplateModal({ open: false, template: null }); invalidate(); }}
        />
      ) : null}
    </div>
  );
}

function formErrorBox(err: unknown) {
  return err ? <ErrorNote error={err} /> : null;
}

/* -------------------------------------------------------------------------- */
/* Template create / edit modal                                               */
/* -------------------------------------------------------------------------- */

function TemplateModal({
  template,
  outlets,
  roles,
  onClose,
  onSaved,
}: {
  template: Template | null;
  outlets: AuthOutlet[];
  roles: RoleLite[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<TemplateForm>(blankTemplateForm);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (template) {
      setForm({
        title: template.title,
        description: template.description ?? '',
        category: template.category,
        frequency: template.frequency,
        outletId: template.outletId ?? '',
        assigneeRoleId: template.assigneeRoleId ?? '',
        isActive: template.isActive,
        items: (template.items ?? []).map((i) => ({
          label: i.label,
          requiresPhoto: !!i.requiresPhoto,
          requiresValue: !!i.requiresValue,
          valueUnit: i.valueUnit ?? '',
        })),
      });
    } else {
      setForm(blankTemplateForm());
    }
    setError(null);
  }, [template]);

  const updateItem = (idx: number, patch: Partial<TemplateForm['items'][number]>) => {
    setForm((f) => ({ ...f, items: f.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)) }));
  };

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      const payload = {
        outletId: form.outletId || null,
        title: form.title.trim(),
        description: form.description.trim() || null,
        category: form.category,
        frequency: form.frequency,
        assigneeRoleId: form.assigneeRoleId || null,
        isActive: form.isActive,
        items: form.items.map((i) => ({
          label: i.label.trim(),
          requiresPhoto: i.requiresPhoto,
          requiresValue: i.requiresValue,
          valueUnit: i.requiresValue && i.valueUnit.trim() ? i.valueUnit.trim() : null,
        })),
      };
      if (template) await api.patch(`/quality/templates/${template.id}`, payload);
      else await api.post('/quality/templates', payload);
      toast.success(template ? 'Template updated' : 'Template created');
      onSaved();
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const valid = form.title.trim().length >= 2 && form.items.length > 0 && form.items.every((i) => i.label.trim().length >= 2);

  return (
    <Modal
      open
      onClose={onClose}
      title={template ? 'Edit checklist template' : 'New checklist template'}
      description="Define the checklist items inspectors must complete. Photo and value requirements are enforced on submit."
      wide
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={saving} disabled={!valid}><Save className="h-4 w-4" /> {template ? 'Save changes' : 'Create template'}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Title" required className="sm:col-span-2">
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Daily Kitchen Opening Checklist" />
          </Field>
          <Field label="Category" required>
            <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
            </Select>
          </Field>
          <Field label="Frequency" required>
            <Select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
              {FREQUENCIES.map((f) => <option key={f} value={f}>{titleCase(f)}</option>)}
            </Select>
          </Field>
          <Field label="Outlet scope" hint="Leave as organization-wide to allow use at any outlet.">
            <Select value={form.outletId} onChange={(e) => setForm({ ...form, outletId: e.target.value })}>
              <option value="">Organization-wide</option>
              {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </Field>
          <Field label="Default assignee role (optional)">
            <Select value={form.assigneeRoleId} onChange={(e) => setForm({ ...form, assigneeRoleId: e.target.value })} disabled={roles.length === 0}>
              <option value="">{roles.length === 0 ? 'No roles available' : 'Any role'}</option>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
          <Field label="Description (optional)" className="sm:col-span-2">
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Purpose or instructions for inspectors" />
          </Field>
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="h-4 w-4 accent-orange-600" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active (available for new checklist runs)
        </label>

        <div className="flex items-center justify-between pt-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Checklist items</p>
          <Button size="sm" variant="outline" onClick={() => setForm((f) => ({ ...f, items: [...f.items, { label: '', requiresPhoto: false, requiresValue: false, valueUnit: '' }] }))}>
            <Plus className="h-3.5 w-3.5" /> Add item
          </Button>
        </div>
        <div className="space-y-2">
          {form.items.map((it, idx) => (
            <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
              <div className="flex items-start gap-2">
                <span className="mt-2 w-5 shrink-0 text-xs font-semibold text-slate-400">{idx + 1}.</span>
                <div className="min-w-0 flex-1 space-y-2">
                  <Input value={it.label} onChange={(e) => updateItem(idx, { label: e.target.value })} placeholder="Checklist item label, e.g. Fridge temperature recorded" />
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="checkbox" className="h-3.5 w-3.5 accent-orange-600" checked={it.requiresPhoto} onChange={(e) => updateItem(idx, { requiresPhoto: e.target.checked })} /> Photo required
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="checkbox" className="h-3.5 w-3.5 accent-orange-600" checked={it.requiresValue} onChange={(e) => updateItem(idx, { requiresValue: e.target.checked })} /> Value required
                    </label>
                    {it.requiresValue ? (
                      <Input value={it.valueUnit} onChange={(e) => updateItem(idx, { valueUnit: e.target.value })} placeholder="Unit (e.g. C, kg)" className="h-8 w-32 text-xs" />
                    ) : null}
                  </div>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  disabled={form.items.length <= 1}
                  onClick={() => setForm((f) => ({ ...f, items: f.items.filter((_, i) => i !== idx) }))}
                  title="Remove item"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
        {error ? <ErrorNote error={error} /> : null}
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Run detail / fill / verify modal                                           */
/* -------------------------------------------------------------------------- */

function RunDetailModal({
  runId,
  canManage,
  canVerify,
  onClose,
  onChanged,
}: {
  runId: string;
  canManage: boolean;
  canVerify: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const runQ = useQuery({
    queryKey: ['quality-run', runId],
    queryFn: () => api.get<Run>(`/quality/runs/${runId}`),
  });
  const run = runQ.data;
  const [notes, setNotes] = useState('');
  const [verifyNote, setVerifyNote] = useState('');
  const [rows, setRows] = useState<Record<string, { result: string; value: string; remarks: string; photoUrl: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [hydratedId, setHydratedId] = useState<string | null>(null);

  useEffect(() => {
    if (!run || hydratedId === run.id) return;
    setNotes(run.notes ?? '');
    setVerifyNote(run.verificationNote ?? '');
    const next: Record<string, { result: string; value: string; remarks: string; photoUrl: string }> = {};
    for (const it of run.items ?? []) {
      next[it.id] = { result: it.result ?? '', value: it.value ?? '', remarks: it.remarks ?? '', photoUrl: it.photoUrl ?? '' };
    }
    setRows(next);
    setHydratedId(run.id);
  }, [run, hydratedId]);

  const runItems = run?.items ?? [];
  const editable = !!run && (run.status === 'PENDING' || run.status === 'IN_PROGRESS') && canManage;
  const canStart = !!run && run.status === 'PENDING' && canManage;
  const canReview = !!run && run.status === 'SUBMITTED' && canVerify;

  const itemIssue = (it: RunItem): string | null => {
    const r = rows[it.id] ?? { result: '', value: '', remarks: '', photoUrl: '' };
    if (!r.result) return 'Choose OK, Not OK or N/A';
    if (it.requiresValue && r.result === 'OK' && !r.value.trim()) return `Enter a reading${it.valueUnit ? ` (${it.valueUnit})` : ''}`;
    if (it.requiresPhoto && r.result === 'NOT_OK' && !r.photoUrl.trim()) return 'Attach a photo URL for a Not OK result';
    const photo = r.photoUrl.trim();
    if (photo && !photo.startsWith('/uploads/') && !/^https?:\/\//i.test(photo)) return 'Photo URL must start with /uploads/ or http(s)://';
    return null;
  };
  const answeredCount = runItems.filter((it) => !!rows[it.id]?.result).length;
  const issueCount = editable ? runItems.filter((it) => itemIssue(it) !== null).length : 0;
  const canSubmit = editable && runItems.length > 0 && issueCount === 0;

  const patchRow = (id: string, patch: Partial<{ result: string; value: string; remarks: string; photoUrl: string }>) => {
    setRows((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { result: '', value: '', remarks: '', photoUrl: '' }), ...patch } }));
  };

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['quality-run', runId] });
    onChanged();
  };

  const start = async () => {
    setBusy('start'); setError(null);
    try {
      await api.post(`/quality/runs/${runId}/start`);
      toast.success('Checklist started');
      refresh();
    } catch (err) { setError(err); toast.error(errMsg(err)); } finally { setBusy(null); }
  };

  const submit = async () => {
    if (!run || !canSubmit) return;
    const items = (run.items ?? []).map((it) => {
      const r = rows[it.id] ?? { result: '', value: '', remarks: '', photoUrl: '' };
      return {
        runItemId: it.id,
        result: r.result as 'OK' | 'NOT_OK' | 'NA',
        value: r.value.trim() || undefined,
        remarks: r.remarks.trim() || undefined,
        photoUrl: r.photoUrl.trim() || undefined,
      };
    });
    setBusy('submit'); setError(null);
    try {
      await api.post(`/quality/runs/${runId}/submit`, { notes: notes.trim() || undefined, items });
      toast.success('Checklist submitted for verification');
      setHydratedId(null);
      refresh();
    } catch (err) { setError(err); toast.error(errMsg(err)); } finally { setBusy(null); }
  };

  const decide = async (decision: 'VERIFY' | 'REJECT') => {
    setBusy(decision); setError(null);
    try {
      await api.post(`/quality/runs/${runId}/verify`, { decision, note: verifyNote.trim() || undefined });
      toast.success(decision === 'VERIFY' ? 'Checklist verified' : 'Checklist rejected and returned');
      setHydratedId(null);
      refresh();
    } catch (err) { setError(err); toast.error(errMsg(err)); } finally { setBusy(null); }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={run ? run.template?.title ?? 'Checklist run' : 'Checklist run'}
      description={run ? `${run.outlet?.name ?? ''} - ${fmtDate(run.runDate)} - ${titleCase(run.status)}` : undefined}
      wide
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Close</Button>
          {canStart ? <Button onClick={start} loading={busy === 'start'}><Play className="h-4 w-4" /> Start checklist</Button> : null}
          {editable ? (
            <Button
              onClick={submit}
              loading={busy === 'submit'}
              disabled={!canSubmit}
              title={issueCount > 0 ? 'Answer every item and resolve the highlighted requirements before submitting' : undefined}
            >
              <Save className="h-4 w-4" /> Submit for verification
            </Button>
          ) : null}
          {canReview ? (
            <>
              <Button variant="outline" className="text-rose-600" onClick={() => decide('REJECT')} loading={busy === 'REJECT'}><XCircle className="h-4 w-4" /> Reject</Button>
              <Button variant="success" onClick={() => decide('VERIFY')} loading={busy === 'VERIFY'}><CheckCircle2 className="h-4 w-4" /> Verify</Button>
            </>
          ) : null}
        </>
      }
    >
      {runQ.isLoading ? <LoadingBlock label="Loading checklist." /> : runQ.error ? <ErrorBlock error={runQ.error} onRetry={() => runQ.refetch()} /> : run ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <StatusBadge status={run.status} />
            {run.template?.category ? <Badge tone="violet">{titleCase(run.template.category)}</Badge> : null}
            {run.template?.frequency ? <Badge tone="slate">{titleCase(run.template.frequency)}</Badge> : null}
            {run.assignedEmployee ? <span className="text-slate-500">Assigned to {run.assignedEmployee.fullName}</span> : null}
            {run.submittedAt ? <span className="text-slate-500">Submitted {fmtDateTime(run.submittedAt)}</span> : null}
            {run.verifiedAt ? <span className="text-slate-500">Verified {fmtDateTime(run.verifiedAt)}</span> : null}
          </div>
          {run.template?.description ? <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{run.template.description}</p> : null}
          {editable && runItems.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200">
              <span>Answered {answeredCount} of {runItems.length} items</span>
              {issueCount > 0 ? (
                <span className="font-medium text-amber-700">{issueCount} item{issueCount === 1 ? '' : 's'} still need attention</span>
              ) : (
                <span className="font-medium text-emerald-700">Ready to submit</span>
              )}
            </div>
          ) : null}

          {run.status === 'PENDING' && !canManage ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 ring-1 ring-amber-200">This checklist has not been started yet. Ask a quality manager to start it.</p>
          ) : null}
          {run.status === 'REJECTED' && run.verificationNote ? (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-200">Returned: {run.verificationNote}</p>
          ) : null}

          <div className="space-y-3">
            {(run.items ?? []).map((it, idx) => {
              const r = rows[it.id] ?? { result: it.result ?? '', value: it.value ?? '', remarks: it.remarks ?? '', photoUrl: it.photoUrl ?? '' };
              const showInputs = editable;
              return (
                <div key={it.id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 w-5 shrink-0 text-xs font-semibold text-slate-400">{idx + 1}.</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-800">{it.label}</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {it.requiresPhoto ? <Badge tone="amber">Photo required when Not OK</Badge> : null}
                        {it.requiresValue ? <Badge tone="blue">Reading required when OK{it.valueUnit ? ` (${it.valueUnit})` : ''}</Badge> : null}
                      </div>

                      {showInputs ? (
                        <div className="mt-3 space-y-2">
                          <div className="flex flex-wrap gap-1.5">
                            {(['OK', 'NOT_OK', 'NA'] as const).map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => patchRow(it.id, { result: opt })}
                                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ring-1 transition-colors ${
                                  r.result === opt
                                    ? opt === 'OK' ? 'bg-emerald-600 text-white ring-emerald-600' : opt === 'NOT_OK' ? 'bg-rose-600 text-white ring-rose-600' : 'bg-slate-700 text-white ring-slate-700'
                                    : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                {opt === 'OK' ? 'OK' : opt === 'NOT_OK' ? 'Not OK' : 'N/A'}
                              </button>
                            ))}
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            {it.requiresValue ? (
                              <Input value={r.value} onChange={(e) => patchRow(it.id, { value: e.target.value })} placeholder={`Value${it.valueUnit ? ` (${it.valueUnit})` : ''}`} className="h-8 text-xs" />
                            ) : null}
                            {it.requiresPhoto ? (
                              <Input value={r.photoUrl} onChange={(e) => patchRow(it.id, { photoUrl: e.target.value })} placeholder="Photo URL (/uploads/...)" className="h-8 text-xs" />
                            ) : null}
                            <Input value={r.remarks} onChange={(e) => patchRow(it.id, { remarks: e.target.value })} placeholder="Remarks (optional)" className={`h-8 text-xs ${it.requiresValue || it.requiresPhoto ? '' : 'sm:col-span-3'}`} />
                          </div>
                          {itemIssue(it) && (r.result || r.value.trim() || r.photoUrl.trim()) ? (
                            <p className="text-[11px] font-medium text-amber-700">{itemIssue(it)}</p>
                          ) : null}
                        </div>
                      ) : (
                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                          <Badge tone={r.result === 'OK' ? 'green' : r.result === 'NOT_OK' ? 'red' : r.result === 'NA' ? 'slate' : 'amber'}>
                            {r.result ? (r.result === 'NOT_OK' ? 'Not OK' : titleCase(r.result)) : 'Not answered'}
                          </Badge>
                          {r.value ? <span className="text-slate-600">Value: <strong>{r.value}</strong> {it.valueUnit ?? ''}</span> : null}
                          {r.remarks ? <span className="text-slate-600">Remarks: {r.remarks}</span> : null}
                          {r.photoUrl ? <a href={r.photoUrl} target="_blank" rel="noreferrer" className="font-medium text-orange-600 hover:underline">View photo</a> : null}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {editable ? (
            <Field label="Inspector notes (optional)">
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Overall observations from the inspection" />
            </Field>
          ) : run.notes ? (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600"><strong>Inspector notes:</strong> {run.notes}</div>
          ) : null}

          {canReview ? (
            <Field label="Verification note (optional for verify, recommended for reject)">
              <Textarea value={verifyNote} onChange={(e) => setVerifyNote(e.target.value)} placeholder="Note for the inspector" />
            </Field>
          ) : run.verificationNote ? (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600"><strong>Verification note:</strong> {run.verificationNote}</div>
          ) : null}

          {error ? <ErrorNote error={error} /> : null}
        </div>
      ) : null}
    </Modal>
  );
}
