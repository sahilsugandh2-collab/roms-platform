'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  CalendarDays, CalendarOff, CheckCircle2, Clock, ClipboardList, Edit3, LogIn, LogOut, Plus, RefreshCw, Search, Trash2, UserPlus, Users, XCircle,
} from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtDate, fmtDateTime, fmtTime, titleCase, todayISO } from '@/lib/format';
import {
  AccessDenied, Badge, Button, Card, CardHeader, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader,
  Select, StatusBadge, Table, Tabs, Td, Textarea, Th,
} from '@/components/ui';

interface Employee {
  id: string; employeeCode: string; fullName: string; email?: string | null; phone?: string | null; departmentId: string | null;
  designation?: string | null; outletId: string | null; joiningDate: string; employmentStatus: string; employmentType: string;
  address?: string | null; emergencyContact?: string | null; department?: { id: string; name: string } | null;
  outlet?: { id: string; name: string; code: string } | null; user?: { id: string; email: string; isActive: boolean } | null;
}
interface Department { id: string; name: string; description?: string | null; isActive: boolean; _count?: { employees: number } }
interface Shift { id: string; outletId: string; name: string; startTime: string; endTime: string; breakMinutes: number; isActive: boolean; outlet?: { id: string; name: string; code: string } | null }
interface ScheduleEntry {
  id: string; outletId: string; employeeId: string; shiftId: string; workDate: string; notes?: string | null;
  employee?: { id: string; fullName: string; employeeCode: string; designation?: string | null } | null;
  shift?: { id: string; name: string; startTime: string; endTime: string; breakMinutes: number } | null;
  outlet?: { id: string; name: string } | null;
}
interface AttendanceRecord {
  id: string; employeeId: string; outletId?: string; workDate: string; checkInAt?: string | null; checkOutAt?: string | null; status: string;
  minutesLate?: number | null; workedMinutes?: number | null; notes?: string | null;
  employee?: { id: string; fullName: string; employeeCode: string; designation?: string | null } | null;
  outlet?: { id: string; name: string } | null;
}
interface LeaveRequest {
  id: string; employeeId: string; fromDate: string; toDate: string; type: string; reason: string; status: string;
  decisionNote?: string | null; decidedAt?: string | null; createdAt: string; approvedByName?: string | null;
  employee?: { id: string; fullName: string; employeeCode: string; outlet?: { id: string; name: string } | null } | null;
}

const EMPLOYMENT_STATUSES = ['ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'EXITED'];
const EMPLOYMENT_TYPES = ['FULL_TIME', 'PART_TIME', 'CONTRACT'];
const ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'ON_LEAVE'];
const LEAVE_TYPES = ['CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER'];
const LEAVE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];

const addDaysISO = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const workedLabel = (mins?: number | null) => {
  if (mins == null) return '-';
  const m = Math.max(0, Math.round(Number(mins)));
  return `${Math.floor(m / 60)}h ${m % 60}m`;
};

/* ========================================================================== */
/* Page shell                                                                 */
/* ========================================================================== */

export default function EmployeesPage() {
  const { can, canAny } = useAuth();
  const canEmpRead = can('employees:read');
  const canEmpManage = can('employees:manage');
  const canAttRead = can('attendance:read');
  const canAttMark = can('attendance:mark');
  const canAttManage = can('attendance:manage');
  const canAnyPeople = canAny(['employees:read', 'employees:manage', 'attendance:read', 'attendance:mark', 'attendance:manage']);

  const [tab, setTab] = useState('employees');

  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('tab');
      if (p && ['employees', 'attendance', 'schedule', 'shifts', 'leave', 'departments'].includes(p)) setTab(p);
    } catch {
      /* ignore */
    }
  }, []);

  if (!canAnyPeople) {
    return (
      <div className="space-y-5">
        <PageHeader title="People & Workforce" subtitle="Employees, scheduling, attendance and leave." />
        <AccessDenied permission="employees:read" />
      </div>
    );
  }

  const tabs: { id: string; label: React.ReactNode }[] = [];
  if (canEmpRead) tabs.push({ id: 'employees', label: <span className="inline-flex items-center gap-1.5"><Users className="h-3.5 w-3.5" /> Employees</span> });
  if (canAttRead || canAttMark || canAttManage) tabs.push({ id: 'attendance', label: <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" /> Attendance</span> });
  if (canEmpRead) tabs.push({ id: 'schedule', label: <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" /> Schedule</span> });
  if (canEmpRead) tabs.push({ id: 'shifts', label: <span className="inline-flex items-center gap-1.5"><ClipboardList className="h-3.5 w-3.5" /> Shifts</span> });
  if (canEmpRead) tabs.push({ id: 'leave', label: <span className="inline-flex items-center gap-1.5"><CalendarOff className="h-3.5 w-3.5" /> Leave</span> });
  if (canEmpRead) tabs.push({ id: 'departments', label: <span className="inline-flex items-center gap-1.5"><Users className="h-3.5 w-3.5" /> Departments</span> });

  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id ?? 'employees';

  return (
    <div className="space-y-5">
      <PageHeader
        title="People & Workforce"
        subtitle="Manage staff records, shifts, rosters, attendance and leave requests."
      />
      <Tabs value={activeTab} onChange={setTab} tabs={tabs} />
      {activeTab === 'employees' && canEmpRead ? <EmployeesTab canManage={canEmpManage} canMark={canAttMark} outlets={[]} /> : null}
      {activeTab === 'attendance' ? <AttendanceTab canManage={canAttManage} canMark={canAttMark} canRead={canAttRead} /> : null}
      {activeTab === 'schedule' && canEmpRead ? <ScheduleTab canManage={canEmpManage} /> : null}
      {activeTab === 'shifts' && canEmpRead ? <ShiftsTab canManage={canEmpManage} /> : null}
      {activeTab === 'leave' && canEmpRead ? <LeaveTab canManage={canAttManage} canCreate={canAttMark} /> : null}
      {activeTab === 'departments' && canEmpRead ? <DepartmentsTab canManage={canEmpManage} /> : null}
    </div>
  );
}

/* ========================================================================== */
/* Employees tab                                                              */
/* ========================================================================== */

type EmployeeForm = {
  employeeCode: string; fullName: string; email: string; phone: string; designation: string; departmentId: string;
  outletId: string; joiningDate: string; employmentStatus: string; employmentType: string; address: string; emergencyContact: string;
};

const blankEmployeeForm = (outletId: string): EmployeeForm => ({
  employeeCode: '', fullName: '', email: '', phone: '', designation: '', departmentId: '', outletId,
  joiningDate: todayISO(), employmentStatus: 'ACTIVE', employmentType: 'FULL_TIME', address: '', emergencyContact: '',
});

function EmployeesTab({ canManage, canMark }: { canManage: boolean; canMark: boolean; outlets: unknown[] }) {
  const { me, outletId } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [modal, setModal] = useState<{ open: boolean; employee: Employee | null }>({ open: false, employee: null });
  const [form, setForm] = useState<EmployeeForm>(() => blankEmployeeForm(outletId ?? ''));
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const employeesQ = useQuery({
    queryKey: ['employees', search, statusFilter, deptFilter],
    queryFn: () =>
      api.get<Employee[]>(
        `/employees${qs({ search: search.trim() || undefined, employmentStatus: statusFilter || undefined, departmentId: deptFilter || undefined })}`,
      ),
  });
  const departmentsQ = useQuery({ queryKey: ['departments'], queryFn: () => api.get<Department[]>('/departments') });
  const departments = departmentsQ.data ?? [];
  const rows = employeesQ.data ?? [];

  const openCreate = () => {
    setError(null);
    setForm(blankEmployeeForm(outletId ?? me?.outlets[0]?.id ?? ''));
    setModal({ open: true, employee: null });
  };

  const openEdit = (e: Employee) => {
    setError(null);
    setForm({
      employeeCode: e.employeeCode,
      fullName: e.fullName,
      email: e.email ?? '',
      phone: e.phone ?? '',
      designation: e.designation ?? '',
      departmentId: e.departmentId ?? '',
      outletId: e.outletId ?? '',
      joiningDate: String(e.joiningDate).slice(0, 10),
      employmentStatus: e.employmentStatus,
      employmentType: e.employmentType,
      address: e.address ?? '',
      emergencyContact: e.emergencyContact ?? '',
    });
    setModal({ open: true, employee: e });
  };

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      const payload = {
        employeeCode: form.employeeCode.trim(),
        fullName: form.fullName.trim(),
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        designation: form.designation.trim() || null,
        departmentId: form.departmentId || null,
        outletId: form.outletId || null,
        joiningDate: form.joiningDate,
        employmentStatus: form.employmentStatus,
        employmentType: form.employmentType,
        address: form.address.trim() || null,
        emergencyContact: form.emergencyContact.trim() || null,
      };
      if (modal.employee) await api.patch(`/employees/${modal.employee.id}`, payload);
      else await api.post('/employees', payload);
      toast.success(modal.employee ? 'Employee updated' : 'Employee created');
      setModal({ open: false, employee: null });
      void qc.invalidateQueries({ queryKey: ['employees'] });
      void qc.invalidateQueries({ queryKey: ['departments'] });
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const checkAction = async (emp: Employee, action: 'check-in' | 'check-out') => {
    setBusy(`${action}-${emp.id}`);
    try {
      const res = await api.post<{ status?: string; workedMinutes?: number }>(`/attendance/${action}`, { employeeId: emp.id });
      toast.success(action === 'check-in' ? `${emp.fullName} checked in${res?.status ? ` (${titleCase(res.status)})` : ''}` : `${emp.fullName} checked out${res?.workedMinutes != null ? ` - ${workedLabel(res.workedMinutes)} worked` : ''}`);
      void qc.invalidateQueries({ queryKey: ['attendance'] });
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Search" className="w-56">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, code or phone" className="pl-8" />
              </div>
            </Field>
            <Field label="Status" className="w-40">
              <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                {EMPLOYMENT_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
              </Select>
            </Field>
            <Field label="Department" className="w-48">
              <Select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
                <option value="">All departments</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => employeesQ.refetch()} loading={employeesQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canManage ? <Button onClick={openCreate}><UserPlus className="h-4 w-4" /> New employee</Button> : null}
          </div>
        </div>
      </Card>

      <Card>
        {employeesQ.isLoading ? <LoadingBlock label="Loading employees." /> : employeesQ.error ? <ErrorBlock error={employeesQ.error} onRetry={() => employeesQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={Users} title="No employees found" hint={canManage ? 'Add your first staff member to start scheduling and tracking attendance.' : 'Try adjusting the filters.'} action={canManage ? <Button onClick={openCreate}><UserPlus className="h-4 w-4" /> New employee</Button> : undefined} />
        ) : (
          <Table
            colSpan={7}
            head={<tr><Th>Employee</Th><Th>Contact</Th><Th>Outlet / Dept</Th><Th>Joined</Th><Th>Status</Th><Th>Type</Th><Th className="text-right">Actions</Th></tr>}
          >
            {rows.map((e) => (
              <tr key={e.id} className="hover:bg-slate-50/60">
                <Td>
                  <p className="font-medium text-slate-800">{e.fullName}</p>
                  <p className="text-[11px] text-slate-400">{e.employeeCode}{e.designation ? ` - ${e.designation}` : ''}</p>
                </Td>
                <Td className="text-xs text-slate-600">
                  {e.email || e.phone ? (
                    <>
                      {e.email ? <p>{e.email}</p> : null}
                      {e.phone ? <p className="text-slate-400">{e.phone}</p> : null}
                    </>
                  ) : <span className="text-slate-400">-</span>}
                </Td>
                <Td className="text-xs text-slate-600">
                  <p>{e.outlet?.name ?? 'Unassigned'}</p>
                  <p className="text-slate-400">{e.department?.name ?? 'No department'}</p>
                </Td>
                <Td className="whitespace-nowrap text-xs text-slate-500">{fmtDate(e.joiningDate)}</Td>
                <Td><StatusBadge status={e.employmentStatus} /></Td>
                <Td className="text-xs text-slate-600">{titleCase(e.employmentType)}</Td>
                <Td className="text-right">
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {canMark && e.employmentStatus === 'ACTIVE' && e.outletId ? (
                      <>
                        <Button size="sm" variant="outline" loading={busy === `check-in-${e.id}`} onClick={() => void checkAction(e, 'check-in')} title="Check in for today">
                          <LogIn className="h-3.5 w-3.5" /> In
                        </Button>
                        <Button size="sm" variant="outline" loading={busy === `check-out-${e.id}`} onClick={() => void checkAction(e, 'check-out')} title="Check out for today">
                          <LogOut className="h-3.5 w-3.5" /> Out
                        </Button>
                      </>
                    ) : null}
                    {canManage ? (
                      <Button size="sm" variant="outline" onClick={() => openEdit(e)}><Edit3 className="h-3.5 w-3.5" /> Edit</Button>
                    ) : null}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal
        open={modal.open}
        onClose={() => setModal({ open: false, employee: null })}
        title={modal.employee ? 'Edit employee' : 'New employee'}
        description={modal.employee ? `Update the record for ${modal.employee.fullName}.` : 'Create a staff record. Linking a login user is optional.'}
        wide
        footer={
          <>
            <Button variant="outline" onClick={() => setModal({ open: false, employee: null })}>Cancel</Button>
            <Button onClick={save} loading={saving} disabled={form.employeeCode.trim().length < 2 || form.fullName.trim().length < 2 || !form.joiningDate}>
              {modal.employee ? 'Save changes' : 'Create employee'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Employee code" required>
              <Input value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value.toUpperCase() })} placeholder="e.g. EMP-021" />
            </Field>
            <Field label="Full name" required>
              <Input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} placeholder="Employee full name" />
            </Field>
            <Field label="Email (optional)">
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@example.com" />
            </Field>
            <Field label="Phone (optional)">
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 ..." />
            </Field>
            <Field label="Designation (optional)">
              <Input value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} placeholder="e.g. Line Cook" />
            </Field>
            <Field label="Department">
              <Select value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
                <option value="">No department</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            <Field label="Outlet" hint="Required for scheduling and attendance.">
              <Select value={form.outletId} onChange={(e) => setForm({ ...form, outletId: e.target.value })}>
                <option value="">Unassigned</option>
                {(me?.outlets ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select>
            </Field>
            <Field label="Joining date" required>
              <Input type="date" value={form.joiningDate} onChange={(e) => setForm({ ...form, joiningDate: e.target.value })} />
            </Field>
            <Field label="Employment status">
              <Select value={form.employmentStatus} onChange={(e) => setForm({ ...form, employmentStatus: e.target.value })}>
                {EMPLOYMENT_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
              </Select>
            </Field>
            <Field label="Employment type">
              <Select value={form.employmentType} onChange={(e) => setForm({ ...form, employmentType: e.target.value })}>
                {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
              </Select>
            </Field>
            <Field label="Emergency contact (optional)">
              <Input value={form.emergencyContact} onChange={(e) => setForm({ ...form, emergencyContact: e.target.value })} placeholder="Name and phone" />
            </Field>
            <Field label="Address (optional)">
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
          </div>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      </Modal>
    </div>
  );
}

/* ========================================================================== */
/* Attendance tab                                                             */
/* ========================================================================== */

type EmployeeOption = { id: string; fullName: string; employeeCode: string; outletId?: string | null; outletName?: string | null; employmentStatus?: string };

function AttendanceTab({ canManage }: { canManage: boolean; canMark: boolean; canRead: boolean }) {
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const [date, setDate] = useState(todayISO());
  const [status, setStatus] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [markOpen, setMarkOpen] = useState(false);
  const [markForm, setMarkForm] = useState({ employeeId: '', workDate: todayISO(), status: 'PRESENT', checkIn: '', checkOut: '', notes: '' });
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const canListEmployees = can('employees:read');
  const employeesQ = useQuery({ queryKey: ['employees', '__all__'], queryFn: () => api.get<Employee[]>('/employees'), enabled: canListEmployees });

  const attendanceQ = useQuery({
    queryKey: ['attendance', date, status, employeeId],
    queryFn: () => api.get<AttendanceRecord[]>(`/attendance${qs({ date: date || undefined, status: status || undefined, employeeId: employeeId || undefined })}`),
  });
  const rows = attendanceQ.data ?? [];

  // Users with attendance:read but not employees:read still need a way to pick employees:
  // derive the options from the employee details embedded in attendance rows.
  const employeeOptions = useMemo<EmployeeOption[]>(() => {
    if (canListEmployees) {
      return (employeesQ.data ?? []).map((e) => ({
        id: e.id, fullName: e.fullName, employeeCode: e.employeeCode, outletId: e.outletId,
        outletName: e.outlet?.name ?? null, employmentStatus: e.employmentStatus,
      }));
    }
    const seen = new Map<string, EmployeeOption>();
    // /auth/me returns the employee's name and code too, even though the shared AuthMe type is narrower.
    const own = me?.employee as { id: string; fullName?: string; employeeCode?: string; outletId: string | null } | null | undefined;
    if (own) {
      seen.set(own.id, {
        id: own.id, fullName: own.fullName ?? 'My attendance record', employeeCode: own.employeeCode ?? 'ME',
        outletId: own.outletId ?? null, outletName: me?.outlets.find((o) => o.id === own.outletId)?.name ?? null,
        employmentStatus: 'ACTIVE',
      });
    }
    for (const r of rows) {
      if (r.employee && !seen.has(r.employee.id)) {
        seen.set(r.employee.id, {
          id: r.employee.id, fullName: r.employee.fullName, employeeCode: r.employee.employeeCode,
          outletId: r.outletId ?? r.outlet?.id ?? null, outletName: r.outlet?.name ?? null,
        });
      }
    }
    return Array.from(seen.values());
  }, [canListEmployees, employeesQ.data, rows, me?.employee, me?.outlets]);
  const assignable = useMemo(() => employeeOptions.filter((e) => !!e.outletId && e.employmentStatus !== 'EXITED'), [employeeOptions]);

  const openMark = () => {
    setError(null);
    const preferred = employeeOptions.find((e) => e.id === employeeId) ?? assignable.find((e) => e.employmentStatus === 'ACTIVE') ?? assignable[0];
    setMarkForm({ employeeId: preferred?.id ?? '', workDate: date || todayISO(), status: 'PRESENT', checkIn: '', checkOut: '', notes: '' });
    setMarkOpen(true);
  };

  const submitMark = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.post('/attendance/mark', {
        employeeId: markForm.employeeId,
        workDate: markForm.workDate,
        status: markForm.status,
        checkInAt: markForm.checkIn ? new Date(markForm.checkIn).toISOString() : null,
        checkOutAt: markForm.checkOut ? new Date(markForm.checkOut).toISOString() : null,
        notes: markForm.notes.trim() || undefined,
      });
      toast.success('Attendance recorded');
      setMarkOpen(false);
      void qc.invalidateQueries({ queryKey: ['attendance'] });
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Work date" hint="Clear to view the last 7 days." className="w-44">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Status" className="w-40">
              <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">All statuses</option>
                {ATTENDANCE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
              </Select>
            </Field>
            <Field label="Employee" className="w-52">
              <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">All employees</option>
                {employeeOptions.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
              </Select>
            </Field>
            {date ? <Button size="sm" variant="ghost" onClick={() => setDate('')}>View last 7 days</Button> : null}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => attendanceQ.refetch()} loading={attendanceQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canManage ? <Button onClick={openMark}><Plus className="h-4 w-4" /> Mark attendance</Button> : null}
          </div>
        </div>
      </Card>

      <Card>
        {attendanceQ.isLoading ? <LoadingBlock label="Loading attendance." /> : attendanceQ.error ? <ErrorBlock error={attendanceQ.error} onRetry={() => attendanceQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={Clock} title="No attendance records" hint={date ? `No attendance marked for ${fmtDate(date)}.` : 'No attendance in the last 7 days.'} />
        ) : (
          <Table
            colSpan={8}
            head={<tr><Th>Employee</Th><Th>Work date</Th><Th>Status</Th><Th>Check in</Th><Th>Check out</Th><Th className="text-right">Worked</Th><Th className="text-right">Late</Th><Th>Notes</Th></tr>}
          >
            {rows.map((a) => (
              <tr key={a.id} className="hover:bg-slate-50/60">
                <Td>
                  <p className="font-medium text-slate-800">{a.employee?.fullName ?? '-'}</p>
                  <p className="text-[11px] text-slate-400">{a.employee?.employeeCode}{a.outlet?.name ? ` - ${a.outlet.name}` : ''}</p>
                </Td>
                <Td className="whitespace-nowrap text-xs text-slate-600">{fmtDate(a.workDate)}</Td>
                <Td><StatusBadge status={a.status} /></Td>
                <Td className="whitespace-nowrap text-xs text-slate-600">{a.checkInAt ? fmtTime(a.checkInAt) : '-'}</Td>
                <Td className="whitespace-nowrap text-xs text-slate-600">{a.checkOutAt ? fmtTime(a.checkOutAt) : '-'}</Td>
                <Td className="text-right text-xs tabular-nums text-slate-700">{workedLabel(a.workedMinutes)}</Td>
                <Td className="text-right text-xs tabular-nums text-slate-600">{a.minutesLate != null && a.minutesLate > 0 ? `${a.minutesLate} min` : '-'}</Td>
                <Td className="max-w-[200px] truncate text-xs text-slate-500">{a.notes || '-'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal
        open={markOpen}
        onClose={() => setMarkOpen(false)}
        title="Mark attendance"
        description="Record or correct an employee's attendance for a work date."
        footer={
          <>
            <Button variant="outline" onClick={() => setMarkOpen(false)}>Cancel</Button>
            <Button onClick={submitMark} loading={saving} disabled={!markForm.employeeId || !markForm.workDate}>Save attendance</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Employee" required hint={assignable.length === 0 ? 'No employees with an outlet assignment are available to mark.' : undefined}>
            <Select value={markForm.employeeId} onChange={(e) => setMarkForm({ ...markForm, employeeId: e.target.value })}>
              <option value="">Select employee</option>
              {assignable.map((e) => (
                <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode}) - {e.outletName ?? 'Outlet'}</option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Work date" required>
              <Input type="date" value={markForm.workDate} onChange={(e) => setMarkForm({ ...markForm, workDate: e.target.value })} />
            </Field>
            <Field label="Status" required>
              <Select value={markForm.status} onChange={(e) => setMarkForm({ ...markForm, status: e.target.value })}>
                {ATTENDANCE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
              </Select>
            </Field>
            <Field label="Check-in (optional)">
              <Input type="datetime-local" value={markForm.checkIn} onChange={(e) => setMarkForm({ ...markForm, checkIn: e.target.value })} />
            </Field>
            <Field label="Check-out (optional)">
              <Input type="datetime-local" value={markForm.checkOut} onChange={(e) => setMarkForm({ ...markForm, checkOut: e.target.value })} />
            </Field>
          </div>
          <Field label="Notes (optional)">
            <Textarea value={markForm.notes} onChange={(e) => setMarkForm({ ...markForm, notes: e.target.value })} placeholder="Reason for manual entry or correction" />
          </Field>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      </Modal>
    </div>
  );
}

/* ========================================================================== */
/* Schedule tab                                                               */
/* ========================================================================== */

function ScheduleTab({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(addDaysISO(13));
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ employeeId: '', shiftId: '', workDate: todayISO(), notes: '' });
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const employeesQ = useQuery({ queryKey: ['employees', '__all__'], queryFn: () => api.get<Employee[]>('/employees') });
  const shiftsQ = useQuery({ queryKey: ['shifts'], queryFn: () => api.get<Shift[]>('/shifts') });
  const scheduleQ = useQuery({
    queryKey: ['schedule', from, to],
    queryFn: () => api.get<ScheduleEntry[]>(`/schedule${qs({ from: from || undefined, to: to || undefined })}`),
  });
  const employees = employeesQ.data ?? [];
  const shifts = shiftsQ.data ?? [];
  const rows = scheduleQ.data ?? [];

  const selectedEmp = employees.find((e) => e.id === form.employeeId);
  const eligibleShifts = useMemo(
    () => shifts.filter((s) => s.isActive && (!selectedEmp?.outletId || s.outletId === selectedEmp.outletId)),
    [shifts, selectedEmp],
  );

  const openAdd = () => {
    setError(null);
    const emp = employees.find((e) => e.employmentStatus === 'ACTIVE' && e.outletId);
    const firstShift = shifts.find((s) => s.isActive && (!emp?.outletId || s.outletId === emp.outletId));
    setForm({ employeeId: emp?.id ?? '', shiftId: firstShift?.id ?? '', workDate: todayISO(), notes: '' });
    setAddOpen(true);
  };

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.post('/schedule', {
        employeeId: form.employeeId,
        shiftId: form.shiftId,
        workDate: form.workDate,
        notes: form.notes.trim() || undefined,
      });
      toast.success('Shift scheduled');
      setAddOpen(false);
      void qc.invalidateQueries({ queryKey: ['schedule'] });
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row: ScheduleEntry) => {
    if (!window.confirm(`Remove ${row.employee?.fullName ?? 'this employee'}'s ${row.shift?.name ?? ''} shift on ${fmtDate(row.workDate)}?`)) return;
    setBusy(row.id);
    try {
      await api.del(`/schedule/${row.id}`);
      toast.success('Shift removed from schedule');
      void qc.invalidateQueries({ queryKey: ['schedule'] });
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="From" className="w-40"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To" className="w-40"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => scheduleQ.refetch()} loading={scheduleQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canManage ? <Button onClick={openAdd} disabled={employees.length === 0 || shifts.length === 0}><Plus className="h-4 w-4" /> Schedule shift</Button> : null}
          </div>
        </div>
      </Card>

      <Card>
        {scheduleQ.isLoading ? <LoadingBlock label="Loading schedule." /> : scheduleQ.error ? <ErrorBlock error={scheduleQ.error} onRetry={() => scheduleQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={CalendarDays} title="No shifts scheduled" hint={canManage ? 'Build the roster by assigning employees to shifts.' : 'No roster entries in this date range.'} action={canManage && employees.length > 0 && shifts.length > 0 ? <Button onClick={openAdd}><Plus className="h-4 w-4" /> Schedule shift</Button> : undefined} />
        ) : (
          <Table
            colSpan={6}
            head={<tr><Th>Work date</Th><Th>Employee</Th><Th>Shift</Th><Th>Outlet</Th><Th>Notes</Th>{canManage ? <Th className="text-right">Actions</Th> : null}</tr>}
          >
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50/60">
                <Td className="whitespace-nowrap text-xs font-medium text-slate-700">{fmtDate(r.workDate)}</Td>
                <Td>
                  <p className="font-medium text-slate-800">{r.employee?.fullName ?? '-'}</p>
                  <p className="text-[11px] text-slate-400">{r.employee?.employeeCode}{r.employee?.designation ? ` - ${r.employee.designation}` : ''}</p>
                </Td>
                <Td>
                  <p className="text-sm text-slate-800">{r.shift?.name ?? '-'}</p>
                  {r.shift ? <p className="text-[11px] text-slate-400">{r.shift.startTime} - {r.shift.endTime} ({r.shift.breakMinutes} min break)</p> : null}
                </Td>
                <Td className="text-xs text-slate-600">{r.outlet?.name ?? '-'}</Td>
                <Td className="max-w-[200px] truncate text-xs text-slate-500">{r.notes || '-'}</Td>
                {canManage ? (
                  <Td className="text-right">
                    <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" loading={busy === r.id} onClick={() => void remove(r)}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </Td>
                ) : null}
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Schedule shift"
        description="Assign an employee to a shift on a work date. Re-assigning the same shift updates the entry."
        footer={
          <>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button onClick={submit} loading={saving} disabled={!form.employeeId || !form.shiftId || !form.workDate}>Schedule shift</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Employee" required>
            <Select value={form.employeeId} onChange={(e) => {
              const emp = employees.find((x) => x.id === e.target.value);
              const nextShift = shifts.find((s) => s.isActive && (!emp?.outletId || s.outletId === emp.outletId));
              setForm({ ...form, employeeId: e.target.value, shiftId: nextShift?.id ?? '' });
            }}>
              <option value="">Select employee</option>
              {employees.filter((e) => e.outletId && e.employmentStatus !== 'EXITED').map((e) => (
                <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode}) - {e.outlet?.name ?? 'Outlet'}</option>
              ))}
            </Select>
          </Field>
          <Field label="Shift" required hint={selectedEmp?.outletId && eligibleShifts.length === 0 ? 'No active shifts exist for this employee\'s outlet. Create shifts first.' : undefined}>
            <Select value={form.shiftId} onChange={(e) => setForm({ ...form, shiftId: e.target.value })}>
              <option value="">Select shift</option>
              {eligibleShifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.startTime} - {s.endTime})</option>)}
            </Select>
          </Field>
          <Field label="Work date" required>
            <Input type="date" value={form.workDate} onChange={(e) => setForm({ ...form, workDate: e.target.value })} />
          </Field>
          <Field label="Notes (optional)">
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      </Modal>
    </div>
  );
}

/* ========================================================================== */
/* Shifts tab                                                                 */
/* ========================================================================== */

function ShiftsTab({ canManage }: { canManage: boolean }) {
  const { me, outletId } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ outletId: '', name: '', startTime: '09:00', endTime: '17:00', breakMinutes: '30', isActive: true });
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const shiftsQ = useQuery({ queryKey: ['shifts'], queryFn: () => api.get<Shift[]>('/shifts') });
  const rows = shiftsQ.data ?? [];

  const openCreate = () => {
    setError(null);
    setForm({ outletId: outletId ?? me?.outlets[0]?.id ?? '', name: '', startTime: '09:00', endTime: '17:00', breakMinutes: '30', isActive: true });
    setOpen(true);
  };

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.post('/shifts', {
        outletId: form.outletId,
        name: form.name.trim(),
        startTime: form.startTime,
        endTime: form.endTime,
        breakMinutes: Number(form.breakMinutes || 0),
        isActive: form.isActive,
      });
      toast.success('Shift created');
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['shifts'] });
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Shift definitions"
          subtitle="Standard shift timings per outlet, used for rosters and late calculations."
          actions={
            <>
              <Button variant="outline" onClick={() => shiftsQ.refetch()} loading={shiftsQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
              {canManage ? <Button onClick={openCreate}><Plus className="h-4 w-4" /> New shift</Button> : null}
            </>
          }
        />
        {shiftsQ.isLoading ? <LoadingBlock label="Loading shifts." /> : shiftsQ.error ? <ErrorBlock error={shiftsQ.error} onRetry={() => shiftsQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={ClipboardList} title="No shifts defined" hint={canManage ? 'Create shift timings such as Morning or Evening for your outlets.' : 'No shift definitions for your outlets yet.'} action={canManage ? <Button onClick={openCreate}><Plus className="h-4 w-4" /> New shift</Button> : undefined} />
        ) : (
          <Table
            colSpan={6}
            head={<tr><Th>Outlet</Th><Th>Shift name</Th><Th>Start</Th><Th>End</Th><Th className="text-right">Break</Th><Th>Status</Th></tr>}
          >
            {rows.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50/60">
                <Td className="text-xs text-slate-600">{s.outlet?.name ?? '-'}</Td>
                <Td className="font-medium text-slate-800">{s.name}</Td>
                <Td className="tabular-nums text-slate-700">{s.startTime}</Td>
                <Td className="tabular-nums text-slate-700">{s.endTime}</Td>
                <Td className="text-right text-xs tabular-nums text-slate-600">{s.breakMinutes} min</Td>
                <Td><Badge tone={s.isActive ? 'green' : 'slate'}>{s.isActive ? 'Active' : 'Inactive'}</Badge></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="New shift"
        description="Define a reusable shift for an outlet."
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={submit} loading={saving} disabled={!form.outletId || form.name.trim().length < 2 || !form.startTime || !form.endTime || form.startTime === form.endTime}>Create shift</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Outlet" required>
            <Select value={form.outletId} onChange={(e) => setForm({ ...form, outletId: e.target.value })}>
              <option value="">Select outlet</option>
              {(me?.outlets ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </Field>
          <Field label="Shift name" required>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Morning" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Start time" required><Input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></Field>
            <Field label="End time" required><Input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></Field>
          </div>
          <Field label="Break (minutes)">
            <Input type="number" min="0" max="180" value={form.breakMinutes} onChange={(e) => setForm({ ...form, breakMinutes: e.target.value })} />
          </Field>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-orange-600" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active
          </label>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      </Modal>
    </div>
  );
}

/* ========================================================================== */
/* Leave tab                                                                  */
/* ========================================================================== */

function LeaveTab({ canManage, canCreate }: { canManage: boolean; canCreate: boolean }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const [status, setStatus] = useState('PENDING');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ employeeId: '', fromDate: todayISO(), toDate: todayISO(), type: 'CASUAL', reason: '' });
  const [decision, setDecision] = useState<{ leave: LeaveRequest; decision: 'APPROVE' | 'REJECT' } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const employeesQ = useQuery({ queryKey: ['employees', '__all__'], queryFn: () => api.get<Employee[]>('/employees') });
  const leaveQ = useQuery({
    queryKey: ['leave-requests', status],
    queryFn: () => api.get<LeaveRequest[]>(`/leave-requests${qs({ status: status || undefined })}`),
  });
  const employees = employeesQ.data ?? [];
  const rows = leaveQ.data ?? [];

  // Employees can only request their own leave unless they hold attendance:manage.
  const selectable = useMemo(() => {
    const base = employees.filter((e) => e.employmentStatus !== 'EXITED');
    if (canManage) return base;
    const ownId = me?.employee?.id;
    return base.filter((e) => !!ownId && e.id === ownId);
  }, [employees, canManage, me?.employee?.id]);

  const openCreate = () => {
    setError(null);
    setForm({
      employeeId: (selectable.find((e) => e.employmentStatus === 'ACTIVE') ?? selectable[0])?.id ?? '',
      fromDate: todayISO(), toDate: todayISO(), type: 'CASUAL', reason: '',
    });
    setCreateOpen(true);
  };

  const submitCreate = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.post('/leave-requests', {
        employeeId: form.employeeId,
        fromDate: form.fromDate,
        toDate: form.toDate,
        type: form.type,
        reason: form.reason.trim(),
      });
      toast.success('Leave request submitted');
      setCreateOpen(false);
      void qc.invalidateQueries({ queryKey: ['leave-requests'] });
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const submitDecision = async () => {
    if (!decision) return;
    setError(null);
    setSaving(true);
    try {
      await api.post(`/leave-requests/${decision.leave.id}/decision`, { decision: decision.decision, note: decisionNote.trim() || undefined });
      toast.success(decision.decision === 'APPROVE' ? 'Leave approved' : 'Leave rejected');
      setDecision(null);
      setDecisionNote('');
      void qc.invalidateQueries({ queryKey: ['leave-requests'] });
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const days = (l: { fromDate: string; toDate: string }) => {
    const a = new Date(String(l.fromDate).slice(0, 10)).getTime();
    const b = new Date(String(l.toDate).slice(0, 10)).getTime();
    return Math.max(1, Math.round((b - a) / 86400000) + 1);
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3 p-4">
          <Field label="Status" className="w-44">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              {LEAVE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
            </Select>
          </Field>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => leaveQ.refetch()} loading={leaveQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canCreate ? <Button onClick={openCreate} disabled={selectable.length === 0} title={selectable.length === 0 ? 'No employee record is linked to your account for a self request.' : undefined}><Plus className="h-4 w-4" /> New leave request</Button> : null}
          </div>
        </div>
      </Card>

      <Card>
        {leaveQ.isLoading ? <LoadingBlock label="Loading leave requests." /> : leaveQ.error ? <ErrorBlock error={leaveQ.error} onRetry={() => leaveQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={CalendarOff} title="No leave requests" hint={status ? `No ${titleCase(status).toLowerCase()} leave requests.` : 'Leave requests from employees will appear here.'} />
        ) : (
          <Table
            colSpan={8}
            head={<tr><Th>Employee</Th><Th>Type</Th><Th>From</Th><Th>To</Th><Th className="text-right">Days</Th><Th>Reason</Th><Th>Status</Th><Th className="text-right">Actions</Th></tr>}
          >
            {rows.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50/60">
                <Td>
                  <p className="font-medium text-slate-800">{l.employee?.fullName ?? '-'}</p>
                  <p className="text-[11px] text-slate-400">{l.employee?.employeeCode}{l.employee?.outlet?.name ? ` - ${l.employee.outlet.name}` : ''}</p>
                </Td>
                <Td><Badge tone="slate">{titleCase(l.type)}</Badge></Td>
                <Td className="whitespace-nowrap text-xs text-slate-600">{fmtDate(l.fromDate)}</Td>
                <Td className="whitespace-nowrap text-xs text-slate-600">{fmtDate(l.toDate)}</Td>
                <Td className="text-right text-xs tabular-nums text-slate-700">{days(l)}</Td>
                <Td className="max-w-[220px] truncate text-xs text-slate-500" title={l.reason}>{l.reason}</Td>
                <Td>
                  <StatusBadge status={l.status} />
                  {l.decisionNote ? <p className="mt-0.5 max-w-[140px] truncate text-[11px] text-slate-400" title={l.decisionNote}>{l.decisionNote}</p> : null}
                </Td>
                <Td className="text-right">
                  {l.status === 'PENDING' && canManage ? (
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="success" onClick={() => { setError(null); setDecisionNote(''); setDecision({ leave: l, decision: 'APPROVE' }); }}><CheckCircle2 className="h-3.5 w-3.5" /> Approve</Button>
                      <Button size="sm" variant="outline" onClick={() => { setError(null); setDecisionNote(''); setDecision({ leave: l, decision: 'REJECT' }); }}><XCircle className="h-3.5 w-3.5" /> Reject</Button>
                    </div>
                  ) : l.status !== 'PENDING' ? (
                    <span className="text-xs text-slate-400">{l.approvedByName ? `By ${l.approvedByName}` : l.decidedAt ? fmtDateTime(l.decidedAt) : '-'}</span>
                  ) : (
                    <span className="text-xs text-slate-400">Awaiting decision</span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New leave request"
        description="Employees can request their own leave; requesting leave for someone else requires HR permission."
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={submitCreate} loading={saving} disabled={!form.employeeId || !form.fromDate || !form.toDate || form.reason.trim().length < 3}>Submit request</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field
            label="Employee"
            required
            hint={!canManage && selectable.length === 0 ? 'Your login is not linked to an employee record, so you cannot request leave here.' : !canManage ? 'You can request leave for your own employee record.' : undefined}
          >
            <Select value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
              <option value="">Select employee</option>
              {selectable.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="From date" required><Input type="date" value={form.fromDate} onChange={(e) => setForm({ ...form, fromDate: e.target.value })} /></Field>
            <Field label="To date" required><Input type="date" value={form.toDate} min={form.fromDate} onChange={(e) => setForm({ ...form, toDate: e.target.value })} /></Field>
          </div>
          <Field label="Leave type" required>
            <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {LEAVE_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
            </Select>
          </Field>
          <Field label="Reason" required>
            <Textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Brief reason for the leave" />
          </Field>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      </Modal>

      <Modal
        open={!!decision}
        onClose={() => setDecision(null)}
        title={decision?.decision === 'APPROVE' ? 'Approve leave' : 'Reject leave'}
        description={decision ? `${decision.leave.employee?.fullName ?? 'Employee'} - ${titleCase(decision.leave.type)} leave, ${fmtDate(decision.leave.fromDate)} to ${fmtDate(decision.leave.toDate)}` : undefined}
        footer={
          <>
            <Button variant="outline" onClick={() => setDecision(null)}>Cancel</Button>
            <Button variant={decision?.decision === 'APPROVE' ? 'success' : 'danger'} onClick={submitDecision} loading={saving}>
              {decision?.decision === 'APPROVE' ? 'Approve leave' : 'Reject leave'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">Reason given: {decision?.leave.reason}</div>
          <Field label="Decision note (optional)">
            <Textarea value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} placeholder={decision?.decision === 'APPROVE' ? 'Optional note' : 'Explain why the request is rejected'} />
          </Field>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      </Modal>
    </div>
  );
}

/* ========================================================================== */
/* Departments tab                                                            */
/* ========================================================================== */

function DepartmentsTab({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', isActive: true });
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const departmentsQ = useQuery({ queryKey: ['departments'], queryFn: () => api.get<Department[]>('/departments') });
  const rows = departmentsQ.data ?? [];

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.post('/departments', { name: form.name.trim(), description: form.description.trim() || undefined, isActive: form.isActive });
      toast.success('Department created');
      setOpen(false);
      setForm({ name: '', description: '', isActive: true });
      void qc.invalidateQueries({ queryKey: ['departments'] });
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Departments"
          subtitle="Organize staff into kitchen, service, finance and other teams."
          actions={
            <>
              <Button variant="outline" onClick={() => departmentsQ.refetch()} loading={departmentsQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
              {canManage ? <Button onClick={() => { setError(null); setForm({ name: '', description: '', isActive: true }); setOpen(true); }}><Plus className="h-4 w-4" /> New department</Button> : null}
            </>
          }
        />
        {departmentsQ.isLoading ? <LoadingBlock label="Loading departments." /> : departmentsQ.error ? <ErrorBlock error={departmentsQ.error} onRetry={() => departmentsQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={Users} title="No departments" hint={canManage ? 'Create departments to group employees and route tasks.' : 'No departments have been set up yet.'} action={canManage ? <Button onClick={() => { setError(null); setForm({ name: '', description: '', isActive: true }); setOpen(true); }}><Plus className="h-4 w-4" /> New department</Button> : undefined} />
        ) : (
          <Table
            colSpan={4}
            head={<tr><Th>Department</Th><Th>Description</Th><Th className="text-right">Employees</Th><Th>Status</Th></tr>}
          >
            {rows.map((d) => (
              <tr key={d.id} className="hover:bg-slate-50/60">
                <Td className="font-medium text-slate-800">{d.name}</Td>
                <Td className="text-xs text-slate-500">{d.description || '-'}</Td>
                <Td className="text-right tabular-nums">{d._count?.employees ?? 0}</Td>
                <Td><Badge tone={d.isActive ? 'green' : 'slate'}>{d.isActive ? 'Active' : 'Inactive'}</Badge></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="New department"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={submit} loading={saving} disabled={form.name.trim().length < 2}>Create department</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Name" required><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Kitchen" /></Field>
          <Field label="Description (optional)"><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-orange-600" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active
          </label>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      </Modal>
    </div>
  );
}
