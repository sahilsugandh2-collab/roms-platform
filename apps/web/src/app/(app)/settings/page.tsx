'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Building2, ChevronLeft, ChevronRight, Edit3, History, KeyRound, Plus, RefreshCw, Save, Search, Settings2, ShieldCheck, Store, Trash2, UserCog, Users,
} from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtDateTime, titleCase } from '@/lib/format';
import {
  AccessDenied, Badge, Button, Card, CardHeader, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader,
  Select, StatCard, StatusBadge, Table, Tabs, Td, Textarea, Th,
} from '@/components/ui';

/* ========================================================================== */
/* Types & constants                                                          */
/* ========================================================================== */

interface Org {
  id: string; name: string; legalName?: string | null; phone?: string | null; email?: string | null; address?: string | null;
  gstin?: string | null; currency: string; timezone: string; settings?: Record<string, unknown>;
  accessibleOutlets?: { id: string; name: string; code: string }[];
}
interface OutletListItem { id: string; name: string; code: string; timezone?: string }
interface TaxConfig { pricesIncludeTax?: boolean; roundOff?: boolean; defaultTaxRate?: number; gstin?: string | null; fssaiNumber?: string | null; serviceChargePercent?: number }
interface OutletDetail {
  id: string; name: string; code: string; address?: string | null; city?: string | null; state?: string | null; pincode?: string | null;
  phone?: string | null; email?: string | null; timezone: string; taxConfig?: TaxConfig | null; settings?: Record<string, any> | null; isActive: boolean;
}
interface RoleLite { id: string; code: string; name: string; description?: string | null; isSystem: boolean; permissionCodes: string[]; assignmentsCount: number }
interface PermissionRow { code: string; module: string; action: string; description?: string }
interface UserAssignment { id?: string; roleId: string; outletId: string | null; role?: { id?: string; code?: string; name: string } | null }
interface UserRow {
  id: string; email: string; fullName: string; phone?: string | null; isActive: boolean; mfaEnabled?: boolean;
  lastLoginAt?: string | null; createdAt: string; roleAssignments: UserAssignment[];
}
interface AuditRow {
  id: string; outletId?: string | null; userId?: string | null; action: string; entityType: string; entityId?: string | null;
  before?: unknown; after?: unknown; reason?: string | null; createdAt: string;
  outlet?: { id: string; name: string; code: string } | null; userName?: string | null; userEmail?: string | null;
}

const CONSUMPTION_TRIGGERS = ['ACCEPTED', 'READY', 'SERVED'];
const TIMEZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];

/* ========================================================================== */
/* Page shell                                                                 */
/* ========================================================================== */

export default function SettingsPage() {
  const { can, canAny } = useAuth();
  const canOrg = can('settings:read');
  const canOutlets = canAny(['outlets:read', 'outlets:manage', 'settings:manage']);
  const canUsers = can('users:read');
  const canRoles = can('roles:read');
  const canAudit = can('audit:read');

  const [tab, setTab] = useState('organization');

  const tabs = useMemo(() => {
    const list: { id: string; label: React.ReactNode }[] = [];
    if (canOrg) list.push({ id: 'organization', label: <span className="inline-flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5" /> Organization</span> });
    if (canOutlets) list.push({ id: 'outlets', label: <span className="inline-flex items-center gap-1.5"><Store className="h-3.5 w-3.5" /> Outlets</span> });
    if (canUsers) list.push({ id: 'users', label: <span className="inline-flex items-center gap-1.5"><Users className="h-3.5 w-3.5" /> Users</span> });
    if (canRoles) list.push({ id: 'roles', label: <span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" /> Roles & Permissions</span> });
    if (canAudit) list.push({ id: 'audit', label: <span className="inline-flex items-center gap-1.5"><History className="h-3.5 w-3.5" /> Audit Trail</span> });
    return list;
  }, [canOrg, canOutlets, canUsers, canRoles, canAudit]);

  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('tab');
      if (p && tabs.some((t) => t.id === p)) setTab(p);
    } catch {
      /* ignore */
    }
  }, [tabs]);

  if (tabs.length === 0) {
    return (
      <div className="space-y-5">
        <PageHeader title="Settings & Admin" subtitle="Organization, outlets, users, roles and audit trail." />
        <AccessDenied permission="settings:read" />
      </div>
    );
  }

  const active = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;

  return (
    <div className="space-y-5">
      <PageHeader title="Settings & Admin" subtitle="Configure your organization, outlets, users, roles and review the audit trail." />
      <Tabs value={active} onChange={setTab} tabs={tabs} />
      {active === 'organization' ? <OrgTab /> : null}
      {active === 'outlets' ? <OutletsTab /> : null}
      {active === 'users' ? <UsersTab /> : null}
      {active === 'roles' ? <RolesTab /> : null}
      {active === 'audit' ? <AuditTab /> : null}
    </div>
  );
}

/* ========================================================================== */
/* Organization                                                               */
/* ========================================================================== */

function OrgTab() {
  const { can, me, refresh } = useAuth();
  const qc = useQueryClient();
  const canManage = can('settings:manage') && !!me?.orgWide;
  const orgQ = useQuery({ queryKey: ['organization'], queryFn: () => api.get<Org>('/organization') });
  const [form, setForm] = useState({ name: '', legalName: '', phone: '', email: '', address: '', gstin: '', currency: 'INR', timezone: 'Asia/Kolkata' });
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [loadedId, setLoadedId] = useState<string | null>(null);

  useEffect(() => {
    const o = orgQ.data;
    if (!o || loadedId === o.id) return;
    setLoadedId(o.id);
    setForm({
      name: o.name, legalName: o.legalName ?? '', phone: o.phone ?? '', email: o.email ?? '', address: o.address ?? '',
      gstin: o.gstin ?? '', currency: o.currency ?? 'INR', timezone: o.timezone ?? 'Asia/Kolkata',
    });
  }, [orgQ.data, loadedId]);

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.patch('/organization', {
        name: form.name.trim(),
        legalName: form.legalName.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        gstin: form.gstin.trim() || null,
        currency: form.currency.trim().toUpperCase(),
        timezone: form.timezone.trim(),
      });
      toast.success('Organization profile updated');
      void qc.invalidateQueries({ queryKey: ['organization'] });
      void refresh();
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
          title="Organization profile"
          subtitle="Legal and contact details used across receipts, reports and documents."
          actions={<Button variant="outline" onClick={() => orgQ.refetch()} loading={orgQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>}
        />
        {orgQ.isLoading ? <LoadingBlock label="Loading organization." /> : orgQ.error ? <ErrorBlock error={orgQ.error} onRetry={() => orgQ.refetch()} /> : (
          <div className="space-y-4 p-4">
            {!canManage ? (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200">
                {me?.orgWide ? 'You have read-only access. settings:manage is required to edit organization settings.' : 'Only organization-wide administrators can change organization settings.'}
              </p>
            ) : null}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <Field label="Organization name" required><Input value={form.name} disabled={!canManage} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
              <Field label="Legal name"><Input value={form.legalName} disabled={!canManage} onChange={(e) => setForm({ ...form, legalName: e.target.value })} /></Field>
              <Field label="GSTIN"><Input value={form.gstin} disabled={!canManage} onChange={(e) => setForm({ ...form, gstin: e.target.value })} placeholder="Optional" /></Field>
              <Field label="Phone"><Input value={form.phone} disabled={!canManage} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
              <Field label="Email"><Input type="email" value={form.email} disabled={!canManage} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Currency"><Input value={form.currency} maxLength={3} disabled={!canManage} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} /></Field>
                <Field label="Timezone">
                  <Select value={form.timezone} disabled={!canManage} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
                    {Array.from(new Set([form.timezone, ...TIMEZONES])).filter(Boolean).map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                  </Select>
                </Field>
              </div>
              <Field label="Address" className="sm:col-span-2 xl:col-span-3"><Textarea value={form.address} disabled={!canManage} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
            </div>
            {error ? <ErrorNote error={error} /> : null}
            {canManage ? (
              <div className="flex justify-end">
                <Button onClick={save} loading={saving} disabled={form.name.trim().length < 2 || form.currency.trim().length !== 3}><Save className="h-4 w-4" /> Save organization</Button>
              </div>
            ) : null}
          </div>
        )}
      </Card>
      {orgQ.data?.accessibleOutlets?.length ? (
        <Card>
          <CardHeader title="Accessible outlets" subtitle="Outlets available to your account." />
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {orgQ.data.accessibleOutlets.map((o) => (
              <div key={o.id} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
                <p className="font-medium text-slate-800">{o.name}</p>
                <p className="text-xs text-slate-500">{o.code}</p>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

/* ========================================================================== */
/* Outlets                                                                    */
/* ========================================================================== */

type OutletModalState = { open: boolean; mode: 'create' | 'details' | 'settings'; outletId: string | null };

function OutletsTab() {
  const { can, me, outletId } = useAuth();
  const qc = useQueryClient();
  const canCreate = can('outlets:manage');
  const [modal, setModal] = useState<OutletModalState>({ open: false, mode: 'details', outletId: null });
  const outletsQ = useQuery({ queryKey: ['outlets'], queryFn: () => api.get<OutletListItem[]>('/outlets') });
  const rows = outletsQ.data ?? [];
  const currentOutletName = me?.outlets.find((o) => o.id === outletId)?.name;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Outlets"
          subtitle={currentOutletName ? `Active outlet in the switcher: ${currentOutletName}.` : 'Manage outlet profiles, tax configuration and operating settings.'}
          actions={
            <>
              <Button variant="outline" onClick={() => outletsQ.refetch()} loading={outletsQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
              {canCreate ? <Button onClick={() => setModal({ open: true, mode: 'create', outletId: null })}><Plus className="h-4 w-4" /> New outlet</Button> : null}
            </>
          }
        />
        {outletsQ.isLoading ? <LoadingBlock label="Loading outlets." /> : outletsQ.error ? <ErrorBlock error={outletsQ.error} onRetry={() => outletsQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={Store} title="No outlets" hint="Create your first outlet to start taking orders." />
        ) : (
          <Table
            colSpan={4}
            head={<tr><Th>Outlet</Th><Th>Code</Th><Th>Timezone</Th><Th className="text-right">Actions</Th></tr>}
          >
            {rows.map((o) => {
              const canSettings = can('settings:manage', o.id);
              return (
                <tr key={o.id} className="hover:bg-slate-50/60">
                  <Td>
                    <p className="font-medium text-slate-800">{o.name} {o.id === outletId ? <Badge tone="orange" className="ml-1">Active</Badge> : null}</p>
                  </Td>
                  <Td className="text-xs text-slate-600">{o.code}</Td>
                  <Td className="text-xs text-slate-600">{o.timezone ?? '-'}</Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setModal({ open: true, mode: 'details', outletId: o.id })}><Edit3 className="h-3.5 w-3.5" /> Details</Button>
                      {canSettings ? (
                        <Button size="sm" variant="outline" onClick={() => setModal({ open: true, mode: 'settings', outletId: o.id })}><Settings2 className="h-3.5 w-3.5" /> Settings</Button>
                      ) : null}
                    </div>
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      {modal.open && modal.mode === 'create' ? <CreateOutletModal onClose={() => setModal({ open: false, mode: 'details', outletId: null })} onSaved={() => { setModal({ open: false, mode: 'details', outletId: null }); void qc.invalidateQueries({ queryKey: ['outlets'] }); void qc.invalidateQueries({ queryKey: ['organization'] }); }} /> : null}
      {modal.open && modal.mode !== 'create' && modal.outletId ? (
        <OutletModal
          outletId={modal.outletId}
          mode={modal.mode}
          canEdit={modal.mode === 'settings' ? can('settings:manage', modal.outletId) : canCreate}
          onClose={() => setModal({ open: false, mode: 'details', outletId: null })}
          onSaved={() => {
            void qc.invalidateQueries({ queryKey: ['outlets'] });
            void qc.invalidateQueries({ queryKey: ['outlet-detail', modal.outletId] });
            void qc.invalidateQueries({ queryKey: ['organization'] });
          }}
        />
      ) : null}
    </div>
  );
}

function CreateOutletModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: '', code: '', address: '', city: '', state: '', pincode: '', phone: '', email: '', timezone: 'Asia/Kolkata' });
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.post('/outlets', {
        name: form.name.trim(), code: form.code.trim().toUpperCase(), address: form.address.trim() || undefined,
        city: form.city.trim() || undefined, state: form.state.trim() || undefined, pincode: form.pincode.trim() || undefined,
        phone: form.phone.trim() || undefined, email: form.email.trim() || undefined, timezone: form.timezone,
      });
      toast.success('Outlet created');
      onSaved();
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="New outlet"
      description="Create a new restaurant location. Default tax and operating settings are applied automatically."
      wide
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={saving} disabled={form.name.trim().length < 2 || !/^[A-Za-z0-9_-]{2,12}$/.test(form.code.trim())}>Create outlet</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Outlet name" required><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Spice Route Kondapur" /></Field>
        <Field label="Outlet code" required hint="2-12 letters, numbers, - or _. Shown on orders and reports."><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="e.g. HYD-KON" /></Field>
        <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        <Field label="Email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Address" className="sm:col-span-2"><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
        <Field label="City"><Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
        <Field label="State"><Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} /></Field>
        <Field label="Pincode"><Input value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} /></Field>
        <Field label="Timezone">
          <Select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
            {TIMEZONES.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
          </Select>
        </Field>
      </div>
      {error ? <div className="mt-3"><ErrorNote error={error} /></div> : null}
    </Modal>
  );
}

function OutletModal({ outletId, mode, canEdit, onClose, onSaved }: { outletId: string; mode: 'details' | 'settings'; canEdit: boolean; onClose: () => void; onSaved: () => void }) {
  const detailQ = useQuery({ queryKey: ['outlet-detail', outletId], queryFn: () => api.get<OutletDetail>(`/outlets/${outletId}`) });
  const outlet = detailQ.data;
  const [details, setDetails] = useState({ name: '', code: '', address: '', city: '', state: '', pincode: '', phone: '', email: '', timezone: 'Asia/Kolkata', isActive: true, pricesIncludeTax: false, roundOff: false, defaultTaxRate: '5', gstin: '', fssaiNumber: '', serviceChargePercent: '0' });
  const [settings, setSettings] = useState({ qrPayBeforeSubmit: false, receiptFooter: '', consumptionTrigger: 'READY', lowStockAlerts: true, delayedOrderMinutes: '20', discountLimitPercent: '0', stockAdjustmentApprovalThreshold: '0', enableQrOrdering: true, enableQrPayment: false, qrPaymentNote: '' });
  const [hydrated, setHydrated] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!outlet || hydrated === outlet.id) return;
    setHydrated(outlet.id);
    const tc = outlet.taxConfig ?? {};
    const s = outlet.settings ?? {};
    setDetails({
      name: outlet.name, code: outlet.code, address: outlet.address ?? '', city: outlet.city ?? '', state: outlet.state ?? '',
      pincode: outlet.pincode ?? '', phone: outlet.phone ?? '', email: outlet.email ?? '', timezone: outlet.timezone ?? 'Asia/Kolkata',
      isActive: outlet.isActive, pricesIncludeTax: !!tc.pricesIncludeTax, roundOff: !!tc.roundOff,
      defaultTaxRate: String(tc.defaultTaxRate ?? 5), gstin: tc.gstin ?? '', fssaiNumber: tc.fssaiNumber ?? '', serviceChargePercent: String(tc.serviceChargePercent ?? 0),
    });
    setSettings({
      qrPayBeforeSubmit: !!s.qrPayBeforeSubmit, receiptFooter: s.receiptFooter ?? '',
      consumptionTrigger: s.consumptionTrigger ?? 'READY', lowStockAlerts: s.lowStockAlerts ?? true,
      delayedOrderMinutes: String(s.delayedOrderMinutes ?? 20), discountLimitPercent: String(s.discountLimitPercent ?? 0),
      stockAdjustmentApprovalThreshold: String(s.stockAdjustmentApprovalThreshold ?? 0), enableQrOrdering: s.enableQrOrdering ?? true,
      enableQrPayment: !!s.enableQrPayment, qrPaymentNote: s.qrPaymentNote ?? '',
    });
  }, [outlet, hydrated]);

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      if (mode === 'details') {
        await api.patch(`/outlets/${outletId}`, {
          name: details.name.trim(), code: details.code.trim().toUpperCase(), address: details.address.trim() || undefined,
          city: details.city.trim() || undefined, state: details.state.trim() || undefined, pincode: details.pincode.trim() || undefined,
          phone: details.phone.trim() || undefined, email: details.email.trim() || null, timezone: details.timezone, isActive: details.isActive,
          taxConfig: {
            pricesIncludeTax: details.pricesIncludeTax, roundOff: details.roundOff, defaultTaxRate: Number(details.defaultTaxRate || 0),
            gstin: details.gstin.trim() || null, fssaiNumber: details.fssaiNumber.trim() || null,
            serviceChargePercent: Number(details.serviceChargePercent || 0),
          },
        });
        toast.success('Outlet details updated');
      } else {
        await api.patch(`/outlets/${outletId}/settings`, {
          qrPayBeforeSubmit: settings.qrPayBeforeSubmit, receiptFooter: settings.receiptFooter.trim(),
          consumptionTrigger: settings.consumptionTrigger, lowStockAlerts: settings.lowStockAlerts,
          delayedOrderMinutes: Number(settings.delayedOrderMinutes || 20), discountLimitPercent: Number(settings.discountLimitPercent || 0),
          stockAdjustmentApprovalThreshold: Number(settings.stockAdjustmentApprovalThreshold || 0),
          enableQrOrdering: settings.enableQrOrdering, enableQrPayment: settings.enableQrPayment, qrPaymentNote: settings.qrPaymentNote.trim(),
        });
        toast.success('Outlet operating settings updated');
      }
      setHydrated(null);
      onSaved();
      onClose();
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={outlet ? `${outlet.name} - ${mode === 'details' ? 'details & tax' : 'operating settings'}` : 'Outlet'}
      description={outlet ? `Outlet code ${outlet.code}` : undefined}
      wide
      footer={
        <>
          <Button variant="outline" onClick={onClose}>{canEdit ? 'Cancel' : 'Close'}</Button>
          {canEdit ? (
            <Button onClick={save} loading={saving} disabled={!outlet || (mode === 'details' && (details.name.trim().length < 2 || !/^[A-Za-z0-9_-]{2,12}$/.test(details.code.trim())))}>
              <Save className="h-4 w-4" /> Save changes
            </Button>
          ) : null}
        </>
      }
    >
      {detailQ.isLoading ? <LoadingBlock label="Loading outlet." /> : detailQ.error ? <ErrorBlock error={detailQ.error} onRetry={() => detailQ.refetch()} /> : outlet ? (
        mode === 'details' ? (
          <div className="space-y-4">
            {!canEdit ? (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200">Read-only: outlets:manage is required to change outlet details or tax configuration.</p>
            ) : null}
            <fieldset disabled={!canEdit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Outlet name" required><Input value={details.name} onChange={(e) => setDetails({ ...details, name: e.target.value })} /></Field>
              <Field label="Outlet code" required><Input value={details.code} onChange={(e) => setDetails({ ...details, code: e.target.value.toUpperCase() })} /></Field>
              <Field label="Phone"><Input value={details.phone} onChange={(e) => setDetails({ ...details, phone: e.target.value })} /></Field>
              <Field label="Email"><Input type="email" value={details.email} onChange={(e) => setDetails({ ...details, email: e.target.value })} /></Field>
              <Field label="Address" className="sm:col-span-2"><Input value={details.address} onChange={(e) => setDetails({ ...details, address: e.target.value })} /></Field>
              <Field label="City"><Input value={details.city} onChange={(e) => setDetails({ ...details, city: e.target.value })} /></Field>
              <Field label="State"><Input value={details.state} onChange={(e) => setDetails({ ...details, state: e.target.value })} /></Field>
              <Field label="Pincode"><Input value={details.pincode} onChange={(e) => setDetails({ ...details, pincode: e.target.value })} /></Field>
              <Field label="Timezone">
                <Select value={details.timezone} onChange={(e) => setDetails({ ...details, timezone: e.target.value })}>
                  {Array.from(new Set([details.timezone, ...TIMEZONES])).filter(Boolean).map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                </Select>
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4 accent-orange-600" checked={details.isActive} onChange={(e) => setDetails({ ...details, isActive: e.target.checked })} /> Outlet is active
            </label>
            <div className="rounded-lg border border-slate-200 p-3">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Tax & billing configuration</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Default tax rate (%)"><Input type="number" min="0" max="100" step="0.01" value={details.defaultTaxRate} onChange={(e) => setDetails({ ...details, defaultTaxRate: e.target.value })} /></Field>
                <Field label="Service charge (%)"><Input type="number" min="0" max="100" step="0.01" value={details.serviceChargePercent} onChange={(e) => setDetails({ ...details, serviceChargePercent: e.target.value })} /></Field>
                <Field label="GSTIN on receipts"><Input value={details.gstin} onChange={(e) => setDetails({ ...details, gstin: e.target.value })} placeholder="Optional" /></Field>
                <Field label="FSSAI number"><Input value={details.fssaiNumber} onChange={(e) => setDetails({ ...details, fssaiNumber: e.target.value })} placeholder="Optional" /></Field>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-700">
                <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-orange-600" checked={details.pricesIncludeTax} onChange={(e) => setDetails({ ...details, pricesIncludeTax: e.target.checked })} /> Menu prices include tax</label>
                <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-orange-600" checked={details.roundOff} onChange={(e) => setDetails({ ...details, roundOff: e.target.checked })} /> Round off bill totals</label>
              </div>
            </div>
            </fieldset>
            {error ? <ErrorNote error={error} /> : null}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Consumption trigger" hint="When recipe stock is consumed for an order item.">
                <Select value={settings.consumptionTrigger} onChange={(e) => setSettings({ ...settings, consumptionTrigger: e.target.value })}>
                  {CONSUMPTION_TRIGGERS.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
                </Select>
              </Field>
              <Field label="Delayed order threshold (minutes)" hint="Orders open beyond this trigger a delay alert.">
                <Input type="number" min="1" max="240" value={settings.delayedOrderMinutes} onChange={(e) => setSettings({ ...settings, delayedOrderMinutes: e.target.value })} />
              </Field>
              <Field label="Discount limit (% of bill)" hint="Managers cannot approve discounts above this percentage.">
                <Input type="number" min="0" max="100" step="0.01" value={settings.discountLimitPercent} onChange={(e) => setSettings({ ...settings, discountLimitPercent: e.target.value })} />
              </Field>
              <Field label="Stock adjustment approval threshold" hint="Adjustment value above this requires approval.">
                <Input type="number" min="0" step="0.01" value={settings.stockAdjustmentApprovalThreshold} onChange={(e) => setSettings({ ...settings, stockAdjustmentApprovalThreshold: e.target.value })} />
              </Field>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-700">
              <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-orange-600" checked={settings.lowStockAlerts} onChange={(e) => setSettings({ ...settings, lowStockAlerts: e.target.checked })} /> Low stock alerts</label>
              <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-orange-600" checked={settings.enableQrOrdering} onChange={(e) => setSettings({ ...settings, enableQrOrdering: e.target.checked })} /> Enable QR ordering</label>
              <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-orange-600" checked={settings.enableQrPayment} onChange={(e) => setSettings({ ...settings, enableQrPayment: e.target.checked })} /> Enable QR payment</label>
              <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-orange-600" checked={settings.qrPayBeforeSubmit} onChange={(e) => setSettings({ ...settings, qrPayBeforeSubmit: e.target.checked })} /> Require QR payment before submit</label>
            </div>
            <Field label="QR payment note"><Textarea value={settings.qrPaymentNote} onChange={(e) => setSettings({ ...settings, qrPaymentNote: e.target.value })} placeholder="Shown to guests on the QR ordering page" /></Field>
            <Field label="Receipt footer"><Textarea value={settings.receiptFooter} onChange={(e) => setSettings({ ...settings, receiptFooter: e.target.value })} placeholder="Thank-you message printed on receipts" /></Field>
            {error ? <ErrorNote error={error} /> : null}
          </div>
        )
      ) : null}
    </Modal>
  );
}

/* ========================================================================== */
/* Users                                                                      */
/* ========================================================================== */

function UsersTab() {
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const canManage = can('users:manage');
  const canReadRoles = can('roles:read');
  const [search, setSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [userModal, setUserModal] = useState<{ open: boolean; user: UserRow | null }>({ open: false, user: null });
  const [resetUser, setResetUser] = useState<UserRow | null>(null);

  const usersQ = useQuery({
    queryKey: ['users', search, activeFilter],
    queryFn: () => api.get<UserRow[]>(`/users${qs({ search: search.trim() || undefined, isActive: activeFilter || undefined })}`),
  });
  const rolesQ = useQuery({
    queryKey: ['roles'],
    queryFn: () => api.get<RoleLite[]>('/roles'),
    enabled: canReadRoles || canManage,
  });
  const outlets = me?.outlets ?? [];
  const rows = usersQ.data ?? [];
  const roles = rolesQ.data ?? [];

  const outletName = (id: string | null) => (id ? outlets.find((o) => o.id === id)?.name ?? 'Outlet' : 'Org-wide');

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['users'] });
    void qc.invalidateQueries({ queryKey: ['roles'] });
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Search" className="w-60">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or email" className="pl-8" />
              </div>
            </Field>
            <Field label="Status" className="w-36">
              <Select value={activeFilter} onChange={(e) => setActiveFilter(e.target.value)}>
                <option value="">All users</option>
                <option value="true">Active</option>
                <option value="false">Inactive</option>
              </Select>
            </Field>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => usersQ.refetch()} loading={usersQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canManage ? <Button onClick={() => setUserModal({ open: true, user: null })}><Plus className="h-4 w-4" /> New user</Button> : null}
          </div>
        </div>
      </Card>

      <Card>
        {usersQ.isLoading ? <LoadingBlock label="Loading users." /> : usersQ.error ? <ErrorBlock error={usersQ.error} onRetry={() => usersQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={Users} title="No users found" hint={canManage ? 'Invite staff by creating user accounts and assigning roles.' : 'Try adjusting the search or filters.'} />
        ) : (
          <Table
            colSpan={6}
            head={<tr><Th>User</Th><Th>Roles & scope</Th><Th>Contact</Th><Th>Status</Th><Th>Last login</Th><Th className="text-right">Actions</Th></tr>}
          >
            {rows.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50/60">
                <Td>
                  <p className="font-medium text-slate-800">{u.fullName} {u.id === me?.user.id ? <Badge tone="orange" className="ml-1">You</Badge> : null}</p>
                  <p className="text-xs text-slate-500">{u.email}</p>
                </Td>
                <Td>
                  <div className="flex max-w-[320px] flex-wrap gap-1">
                    {u.roleAssignments.map((a, idx) => (
                      <Badge key={a.id ?? idx} tone={a.outletId ? 'slate' : 'blue'}>
                        {a.role?.name ?? 'Role'} - {outletName(a.outletId)}
                      </Badge>
                    ))}
                  </div>
                </Td>
                <Td className="text-xs text-slate-600">{u.phone || '-'}</Td>
                <Td><Badge tone={u.isActive ? 'green' : 'slate'}>{u.isActive ? 'Active' : 'Inactive'}</Badge></Td>
                <Td className="whitespace-nowrap text-xs text-slate-500">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : 'Never'}</Td>
                <Td className="text-right">
                  {canManage ? (
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setUserModal({ open: true, user: u })}><Edit3 className="h-3.5 w-3.5" /> Edit</Button>
                      <Button size="sm" variant="outline" onClick={() => setResetUser(u)}><KeyRound className="h-3.5 w-3.5" /> Reset password</Button>
                    </div>
                  ) : <span className="text-xs text-slate-400">View only</span>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {userModal.open ? (
        <UserModal
          user={userModal.user}
          roles={roles}
          outlets={outlets}
          isSelf={userModal.user?.id === me?.user.id}
          onClose={() => setUserModal({ open: false, user: null })}
          onSaved={() => { setUserModal({ open: false, user: null }); invalidate(); }}
        />
      ) : null}
      {resetUser ? (
        <ResetPasswordModal user={resetUser} onClose={() => setResetUser(null)} />
      ) : null}
    </div>
  );
}

function UserModal({
  user, roles, outlets, isSelf, onClose, onSaved,
}: {
  user: UserRow | null;
  roles: RoleLite[];
  outlets: { id: string; name: string }[];
  isSelf: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({ email: '', fullName: '', phone: '', password: '', isActive: true });
  const [assignments, setAssignments] = useState<{ roleId: string; outletId: string }[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const hydratedRef = useRef(false);

  // Hydrate once when the modal opens. Roles may still be loading; do not reset the form when they arrive.
  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    if (user) {
      setForm({ email: user.email, fullName: user.fullName, phone: user.phone ?? '', password: '', isActive: user.isActive });
      setAssignments(
        user.roleAssignments.length > 0
          ? user.roleAssignments.map((a) => ({ roleId: a.roleId, outletId: a.outletId ?? '' }))
          : [{ roleId: roles[0]?.id ?? '', outletId: '' }],
      );
    } else {
      setForm({ email: '', fullName: '', phone: '', password: '', isActive: true });
      setAssignments([{ roleId: roles[0]?.id ?? '', outletId: '' }]);
    }
  }, [user, roles]);

  // Fill in a default role for fresh assignment rows once roles finish loading.
  useEffect(() => {
    if (roles.length === 0) return;
    setAssignments((list) => list.map((a) => (a.roleId ? a : { ...a, roleId: roles[0].id })));
  }, [roles]);

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      const mapped = assignments.filter((a) => !!a.roleId).map((a) => ({ roleId: a.roleId, outletId: a.outletId || null }));
      if (user) {
        const payload: Record<string, unknown> = { fullName: form.fullName.trim(), phone: form.phone.trim() || null, isActive: form.isActive };
        if (!isSelf) payload.assignments = mapped;
        await api.patch(`/users/${user.id}`, payload);
        toast.success('User updated');
      } else {
        await api.post('/users', {
          email: form.email.trim(),
          fullName: form.fullName.trim(),
          phone: form.phone.trim() || undefined,
          password: form.password,
          isActive: form.isActive,
          assignments: mapped,
        });
        toast.success('User created');
      }
      onSaved();
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const valid = form.fullName.trim().length >= 2 && (user || (/^\S+@\S+\.\S+$/.test(form.email.trim()) && form.password.length >= 8)) && assignments.length > 0 && assignments.every((a) => !!a.roleId);

  return (
    <Modal
      open
      onClose={onClose}
      title={user ? `Edit user - ${user.fullName}` : 'New user'}
      description={user ? 'Update profile, status and role assignments. Changing role scope revokes active sessions.' : 'Create a login account and assign at least one role and scope.'}
      wide
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={saving} disabled={!valid}><Save className="h-4 w-4" /> {user ? 'Save changes' : 'Create user'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Full name" required><Input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></Field>
          <Field label="Email" required hint={user ? 'Email cannot be changed after creation.' : undefined}>
            <Input type="email" value={form.email} disabled={!!user} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@example.com" />
          </Field>
          <Field label="Phone (optional)"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          {!user ? (
            <Field label="Temporary password" required hint="At least 8 characters. Share it securely with the user.">
              <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
            </Field>
          ) : null}
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="h-4 w-4 accent-orange-600" checked={form.isActive} disabled={isSelf} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Account is active
        </label>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Role assignments</p>
            <Button size="sm" variant="outline" onClick={() => setAssignments((a) => [...a, { roleId: roles[0]?.id ?? '', outletId: '' }])} disabled={roles.length === 0}><Plus className="h-3.5 w-3.5" /> Add assignment</Button>
          </div>
          {roles.length === 0 ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 ring-1 ring-amber-200">No roles available. You need roles:read to list assignable roles.</p> : null}
          {isSelf ? <p className="mb-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 ring-1 ring-slate-200">You cannot change your own role assignments.</p> : null}
          <div className="space-y-2">
            {assignments.map((a, idx) => (
              <div key={idx} className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50/50 p-3">
                <Field label="Role" className="min-w-[180px] flex-1">
                  <Select value={a.roleId} disabled={isSelf} onChange={(e) => setAssignments((list) => list.map((x, i) => (i === idx ? { ...x, roleId: e.target.value } : x)))}>
                    <option value="">Select role</option>
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </Select>
                </Field>
                <Field label="Scope" className="min-w-[180px] flex-1">
                  <Select value={a.outletId} disabled={isSelf} onChange={(e) => setAssignments((list) => list.map((x, i) => (i === idx ? { ...x, outletId: e.target.value } : x)))}>
                    <option value="">Organization-wide</option>
                    {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </Select>
                </Field>
                <Button size="icon" variant="ghost" className="h-9 w-9 text-slate-400 hover:bg-rose-50 hover:text-rose-600" disabled={isSelf || assignments.length <= 1} onClick={() => setAssignments((list) => list.filter((_, i) => i !== idx))} title="Remove assignment">
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        </div>
        {error ? <ErrorNote error={error} /> : null}
      </div>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      const res = await api.post<{ message?: string }>(`/users/${user.id}/reset-password`, { newPassword: password });
      toast.success(res?.message ?? 'Password reset');
      onClose();
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Reset password - ${user.fullName}`}
      description="The user's sessions will be revoked and they must change this password after signing in."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={submit} loading={saving} disabled={password.length < 8 || password !== confirm}>Reset password</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="New temporary password" required hint="At least 8 characters.">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Confirm password" required>
          <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        </Field>
        {confirm && password !== confirm ? <p className="text-xs text-rose-600">Passwords do not match.</p> : null}
        {error ? <ErrorNote error={error} /> : null}
      </div>
    </Modal>
  );
}

/* ========================================================================== */
/* Roles & permissions                                                        */
/* ========================================================================== */

function RolesTab() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const canManage = can('roles:manage');
  const [modal, setModal] = useState<{ open: boolean; role: RoleLite | null }>({ open: false, role: null });
  const [busy, setBusy] = useState<string | null>(null);

  const rolesQ = useQuery({ queryKey: ['roles'], queryFn: () => api.get<RoleLite[]>('/roles') });
  const permsQ = useQuery({ queryKey: ['permissions'], queryFn: () => api.get<PermissionRow[]>('/permissions') });
  const rows = rolesQ.data ?? [];
  const permissions = permsQ.data ?? [];

  const remove = async (role: RoleLite) => {
    if (!window.confirm(`Delete role "${role.name}"? This cannot be undone.`)) return;
    setBusy(role.id);
    try {
      await api.del(`/roles/${role.id}`);
      toast.success('Role deleted');
      void qc.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Roles" value={rows.length} hint="Access templates" icon={ShieldCheck} tone="violet" loading={rolesQ.isLoading} />
        <StatCard label="Permissions" value={permissions.length} hint="Granular capabilities" icon={KeyRound} tone="blue" loading={permsQ.isLoading} />
        <StatCard label="Custom roles" value={rows.filter((r) => !r.isSystem).length} hint="Editable or removable" icon={UserCog} tone="orange" loading={rolesQ.isLoading} />
        <StatCard label="Assigned seats" value={rows.reduce((a, r) => a + (r.assignmentsCount ?? 0), 0)} hint="User role assignments" icon={Users} tone="emerald" loading={rolesQ.isLoading} />
      </div>

      <Card>
        <CardHeader
          title="Roles & permissions"
          subtitle="Role permissions determine what each user can see and do within their assigned outlet scope."
          actions={
            <>
              <Button variant="outline" onClick={() => { void rolesQ.refetch(); void permsQ.refetch(); }} loading={rolesQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
              {canManage ? <Button onClick={() => setModal({ open: true, role: null })}><Plus className="h-4 w-4" /> New role</Button> : null}
            </>
          }
        />
        {rolesQ.isLoading ? <LoadingBlock label="Loading roles." /> : rolesQ.error ? <ErrorBlock error={rolesQ.error} onRetry={() => rolesQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No roles defined" />
        ) : (
          <Table
            colSpan={5}
            head={<tr><Th>Role</Th><Th>Description</Th><Th className="text-right">Permissions</Th><Th className="text-right">Assigned</Th><Th className="text-right">Actions</Th></tr>}
          >
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50/60">
                <Td>
                  <p className="font-medium text-slate-800">{r.name} {r.isSystem ? <Badge tone="blue" className="ml-1">System</Badge> : <Badge tone="violet" className="ml-1">Custom</Badge>}</p>
                  <p className="text-[11px] text-slate-400">{r.code}</p>
                </Td>
                <Td className="max-w-[360px] text-xs text-slate-500">{r.description || '-'}</Td>
                <Td className="text-right tabular-nums">{r.permissionCodes.length}</Td>
                <Td className="text-right tabular-nums">{r.assignmentsCount ?? 0}</Td>
                <Td className="text-right">
                  {canManage ? (
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setModal({ open: true, role: r })}><Edit3 className="h-3.5 w-3.5" /> {r.code === 'owner' ? 'View' : 'Edit'}</Button>
                      {!r.isSystem && r.code !== 'owner' ? (
                        <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" loading={busy === r.id} disabled={(r.assignmentsCount ?? 0) > 0} title={(r.assignmentsCount ?? 0) > 0 ? 'Reassign users before deleting' : 'Delete role'} onClick={() => void remove(r)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      ) : null}
                    </div>
                  ) : <span className="text-xs text-slate-400">View only</span>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {modal.open ? (
        <RoleModal
          role={modal.role}
          permissions={permissions}
          onClose={() => setModal({ open: false, role: null })}
          onSaved={() => { setModal({ open: false, role: null }); void qc.invalidateQueries({ queryKey: ['roles'] }); void qc.invalidateQueries({ queryKey: ['permissions'] }); }}
        />
      ) : null}
    </div>
  );
}

function RoleModal({ role, permissions, onClose, onSaved }: { role: RoleLite | null; permissions: PermissionRow[]; onClose: () => void; onSaved: () => void }) {
  const locked = role?.code === 'owner';
  const [form, setForm] = useState({ code: '', name: '', description: '' });
  const [selected, setSelected] = useState<string[]>(role?.permissionCodes ?? []);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const groups = useMemo(() => {
    const map = new Map<string, PermissionRow[]>();
    for (const p of permissions) {
      const key = p.module || 'other';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(p);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [permissions]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const toggle = (code: string) => {
    setSelected((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  };

  const toggleModule = (mod: string) => {
    const codes = (groups.find((g) => g[0] === mod)?.[1] ?? []).map((p) => p.code);
    const allSelected = codes.every((c) => selectedSet.has(c));
    setSelected((prev) => (allSelected ? prev.filter((c) => !codes.includes(c)) : Array.from(new Set([...prev, ...codes]))));
  };

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      const payload = { name: form.name.trim(), description: form.description.trim() || null, permissionCodes: selected };
      if (role) await api.patch(`/roles/${role.id}`, payload);
      else await api.post('/roles', { ...payload, code: form.code.trim() });
      toast.success(role ? 'Role updated' : 'Role created');
      onSaved();
    } catch (err) {
      setError(err);
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const filteredGroups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map(([mod, perms]) => [mod, perms.filter((p) => p.code.toLowerCase().includes(q) || (p.description ?? '').toLowerCase().includes(q) || mod.toLowerCase().includes(q))] as [string, PermissionRow[]])
      .filter(([, perms]) => perms.length > 0);
  }, [groups, filter]);

  const valid = form.name.trim().length >= 2 && (role || /^[a-z][a-z0-9_]{1,49}$/.test(form.code.trim())) && selected.length > 0;

  return (
    <Modal
      open
      onClose={onClose}
      title={role ? (locked ? 'View role - Owner' : `Edit role - ${role.name}`) : 'New role'}
      description={role?.code === 'owner' ? 'The built-in owner role always has full access and cannot be modified.' : 'Select the permissions this role grants. You can only grant permissions you hold yourself.'}
      wide
      footer={
        <>
          <Button variant="outline" onClick={onClose}>{locked ? 'Close' : 'Cancel'}</Button>
          {!locked ? <Button onClick={submit} loading={saving} disabled={!valid}><Save className="h-4 w-4" /> {role ? 'Save role' : 'Create role'}</Button> : null}
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Role name" required><Input value={form.name} disabled={locked} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Shift Supervisor" /></Field>
          <Field label="Role code" required hint={role ? 'Code cannot be changed.' : 'Lowercase letters, numbers and underscores.'}>
            <Input value={role ? role.code : form.code} disabled={!!role || locked} onChange={(e) => setForm({ ...form, code: e.target.value.toLowerCase() })} placeholder="e.g. shift_supervisor" />
          </Field>
          <Field label="Description"><Input value={form.description} disabled={locked} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What this role is for" /></Field>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Permissions ({selected.length} selected)</p>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter permissions" className="h-8 w-56 pl-8 text-xs" />
            </div>
            {!locked ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setSelected(permissions.map((p) => p.code))}>Select all</Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button>
              </>
            ) : null}
          </div>
        </div>

        <div className="max-h-[46vh] space-y-3 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/40 p-3">
          {filteredGroups.length === 0 ? <p className="py-4 text-center text-xs text-slate-400">No permissions match your filter.</p> : null}
          {filteredGroups.map(([mod, perms]) => {
            const allSelected = perms.every((p) => selectedSet.has(p.code));
            return (
              <div key={mod} className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <input type="checkbox" className="h-4 w-4 accent-orange-600" disabled={locked} checked={allSelected} onChange={() => toggleModule(mod)} />
                    {titleCase(mod)}
                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium normal-case text-slate-500">{perms.length}</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {perms.map((p) => (
                    <label key={p.code} className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-slate-50 ${locked ? 'cursor-default' : ''}`} title={p.description}>
                      <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-orange-600" disabled={locked} checked={selectedSet.has(p.code)} onChange={() => toggle(p.code)} />
                      <span>
                        <span className="font-medium text-slate-700">{p.code}</span>
                        {p.description ? <span className="block text-[11px] text-slate-400">{p.description}</span> : null}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {error ? <ErrorNote error={error} /> : null}
      </div>
    </Modal>
  );
}

/* ========================================================================== */
/* Audit trail                                                                */
/* ========================================================================== */

function AuditTab() {
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
  }, [action, entityType, from, to]);

  const auditQ = useQuery({
    queryKey: ['audit', action, entityType, from, to, page],
    queryFn: () =>
      api.page<AuditRow>(`/audit-logs${qs({ action: action.trim() || undefined, entityType: entityType.trim() || undefined, from: from || undefined, to: to || undefined, page, pageSize: 20 })}`),
    placeholderData: keepPreviousData,
  });
  const rows = auditQ.data?.data ?? [];
  const meta = auditQ.data?.meta ?? {};
  const totalPages = Math.max(1, Number(meta.totalPages ?? 1));
  const total = Number(meta.total ?? rows.length);

  const jsonText = (v: unknown): string => {
    if (v === null || v === undefined) return '-';
    try {
      return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
    } catch {
      return String(v);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <Field label="Action contains" className="w-52"><Input value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. order.cancelled" /></Field>
          <Field label="Entity type" className="w-44"><Input value={entityType} onChange={(e) => setEntityType(e.target.value.toUpperCase())} placeholder="e.g. ORDER" /></Field>
          <Field label="From" className="w-40"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To" className="w-40"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Button variant="outline" onClick={() => auditQ.refetch()} loading={auditQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
          {(action || entityType || from || to) ? (
            <Button variant="ghost" size="sm" onClick={() => { setAction(''); setEntityType(''); setFrom(''); setTo(''); }}>Clear filters</Button>
          ) : null}
        </div>
      </Card>

      <Card>
        {auditQ.isLoading ? <LoadingBlock label="Loading audit trail." /> : auditQ.error ? <ErrorBlock error={auditQ.error} onRetry={() => auditQ.refetch()} /> : rows.length === 0 ? (
          <EmptyState icon={History} title="No audit entries found" hint="Actions across orders, inventory, users and settings are recorded here." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map((r) => {
              const open = expanded === r.id;
              return (
                <li key={r.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="slate">{r.entityType ? titleCase(r.entityType) : 'Entity'}</Badge>
                        <span className="text-sm font-medium text-slate-800">{r.action}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {r.userName ? `${r.userName}${r.userEmail ? ` (${r.userEmail})` : ''}` : 'System'}
                        {r.outlet ? ` - ${r.outlet.name}` : ''}
                        {r.entityId ? ` - ${r.entityId.slice(0, 8)}...` : ''}
                      </p>
                      {r.reason ? <p className="mt-0.5 text-xs text-slate-500">Reason: {r.reason}</p> : null}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="whitespace-nowrap text-xs text-slate-400">{fmtDateTime(r.createdAt)}</span>
                      <Button size="sm" variant="ghost" onClick={() => setExpanded(open ? null : r.id)}>{open ? 'Hide' : 'Details'}</Button>
                    </div>
                  </div>
                  {open ? (
                    <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-2">
                      <div>
                        <p className="mb-1 font-semibold uppercase tracking-wide text-slate-400">Before</p>
                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-slate-600">{jsonText(r.before)}</pre>
                      </div>
                      <div>
                        <p className="mb-1 font-semibold uppercase tracking-wide text-slate-400">After</p>
                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-slate-600">{jsonText(r.after)}</pre>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {!auditQ.isLoading && !auditQ.error && rows.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
            <span>Showing {rows.length} of {total} entries</span>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeft className="h-3.5 w-3.5" /> Previous</Button>
              <span className="px-2 tabular-nums">Page {page} of {totalPages}</span>
              <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Next <ChevronRight className="h-3.5 w-3.5" /></Button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
