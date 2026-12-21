'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { Armchair, Copy, Download, ExternalLink, Pencil, Plus, QrCode, RefreshCw, ShieldOff, Trash2, Users } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtDate, inr, titleCase } from '@/lib/format';
import {
  AccessDenied, Button, Card, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader, Select, StatusBadge, Textarea,
} from '@/components/ui';

interface TableOrder { id: string; orderNumber: string; status: string; grandTotal: number; createdAt: string }
interface QrToken { id: string; token: string; createdAt: string; expiresAt: string | null }
interface TableRow {
  id: string; outletId: string; name: string; section?: string | null; seats: number; status: string; sortOrder: number;
  outlet?: { id: string; name: string; code: string };
  qrTokens: QrToken[];
  orders: TableOrder[];
  activeQrToken?: (QrToken & { qrUrl: string }) | null;
}

const TABLE_STATUSES = ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'INACTIVE'];
const emptyForm = { name: '', section: '', seats: '4', sortOrder: '0', status: 'AVAILABLE' };

export default function TablesPage() {
  const qc = useQueryClient();
  const { can, canAny, outletId, outlet } = useAuth();
  const canRead = can('tables:read');
  const canManageTables = can('tables:manage');
  const canQr = can('qr:manage');
  const canStatus = canAny(['tables:manage', 'orders:serve', 'orders:manage']);

  const [sectionFilter, setSectionFilter] = useState('all');
  const [editTable, setEditTable] = useState<TableRow | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [qrTable, setQrTable] = useState<TableRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const { data: tables = [], isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['tables', outletId],
    queryFn: () => api.get<TableRow[]>(`/tables${qs({ outletId })}`),
    enabled: canRead && !!outletId,
  });

  const sections = useMemo(() => Array.from(new Set(tables.map((t) => t.section || 'Unassigned'))), [tables]);
  const visible = useMemo(() => tables.filter((t) => (sectionFilter === 'all' ? true : (t.section || 'Unassigned') === sectionFilter)), [tables, sectionFilter]);

  const grouped = useMemo(() => {
    const map = new Map<string, TableRow[]>();
    for (const t of visible) {
      const key = t.section || 'Unassigned';
      const arr = map.get(key) ?? [];
      arr.push(t);
      map.set(key, arr);
    }
    return [...map.entries()];
  }, [visible]);

  const stats = useMemo(() => ({
    total: tables.length,
    available: tables.filter((t) => t.status === 'AVAILABLE').length,
    occupied: tables.filter((t) => t.status === 'OCCUPIED').length,
    withQr: tables.filter((t) => t.activeQrToken).length,
  }), [tables]);

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ['tables'] });
    await refetch();
  };

  const openCreate = () => {
    setForm(emptyForm);
    setFormError(null);
    setCreateOpen(true);
  };
  const openEdit = (t: TableRow) => {
    setForm({ name: t.name, section: t.section ?? '', seats: String(t.seats), sortOrder: String(t.sortOrder ?? 0), status: t.status });
    setFormError(null);
    setEditTable(t);
  };

  const saveTable = async () => {
    setFormError(null);
    if (!form.name.trim()) { setFormError(new Error('Table name is required.')); return; }
    const seats = Number(form.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > 50) { setFormError(new Error('Seats must be a whole number between 1 and 50.')); return; }
    if (!outletId) return;
    setSaving(true);
    try {
      const payload = { name: form.name.trim(), section: form.section.trim() || null, seats, sortOrder: Number(form.sortOrder) || 0, status: form.status };
      if (editTable) {
        await api.patch(`/tables/${editTable.id}`, payload);
        toast.success('Table updated');
        setEditTable(null);
      } else {
        await api.post('/tables', { ...payload, outletId });
        toast.success('Table added');
        setCreateOpen(false);
      }
      await invalidate();
    } catch (e) {
      setFormError(e);
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (t: TableRow, status: string) => {
    setBusy(`status-${t.id}`);
    try {
      await api.patch(`/tables/${t.id}/status`, { status });
      toast.success(`${t.name} → ${titleCase(status)}`);
      await invalidate();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const removeTable = async (t: TableRow) => {
    if (!window.confirm(`Delete table “${t.name}”? Tables with historical orders can only be deactivated.`)) return;
    setBusy(`del-${t.id}`);
    try {
      await api.del(`/tables/${t.id}`);
      toast.success('Table deleted');
      await invalidate();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const generateQr = async (t: TableRow, revokeExisting = false) => {
    setBusy(`qr-${t.id}`);
    try {
      const token = await api.post<QrToken & { qrUrl: string }>(`/tables/${t.id}/qr-tokens`, { revokeExisting });
      toast.success(`QR code generated for ${t.name}`);
      await invalidate();
      setQrTable((prev) => (prev ? { ...prev, activeQrToken: token } : prev));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const revokeQr = async (t: TableRow, tokenId: string) => {
    if (!window.confirm('Revoke this QR code? Guests scanning it will no longer be able to order.')) return;
    setBusy(`revoke-${tokenId}`);
    try {
      await api.post(`/qr-tokens/${tokenId}/revoke`, {});
      toast.success('QR code revoked');
      await invalidate();
      setQrTable((prev) => (prev ? { ...prev, activeQrToken: null } : prev));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy to clipboard');
    }
  };

  if (!canRead) return <AccessDenied permission="tables:read" />;

  return (
    <div>
      <PageHeader
        title="Tables & QR Ordering"
        subtitle={outlet ? `${outlet.name} · Floor layout, live status and table-specific QR codes.` : 'Floor layout and QR ordering'}
        actions={
          <>
            <Button variant="outline" onClick={() => refetch()} loading={isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canManageTables ? <Button onClick={openCreate}><Plus className="h-4 w-4" /> Add table</Button> : null}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Tables" value={stats.total} />
        <MiniStat label="Available" value={stats.available} tone="text-emerald-700" />
        <MiniStat label="Occupied" value={stats.occupied} tone="text-amber-700" />
        <MiniStat label="QR active" value={`${stats.withQr} / ${stats.total}`} tone="text-orange-700" />
      </div>

      <div className="mb-4 flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setSectionFilter('all')} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${sectionFilter === 'all' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>All sections</button>
        {sections.map((s) => (
          <button key={s} type="button" onClick={() => setSectionFilter(s)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${sectionFilter === s ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>{s}</button>
        ))}
      </div>

      {isLoading ? <LoadingBlock label="Loading tables…" /> : error ? <ErrorBlock error={error} onRetry={() => refetch()} /> : tables.length === 0 ? (
        <Card><EmptyState icon={Armchair} title="No tables configured" hint="Add tables to start taking dine-in orders and generating QR codes." action={canManageTables ? <Button onClick={openCreate}><Plus className="h-4 w-4" /> Add table</Button> : undefined} /></Card>
      ) : (
        <div className="space-y-6">
          {grouped.map(([section, list]) => (
            <section key={section}>
              <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">{section} <span className="font-normal normal-case text-slate-400">({list.length})</span></h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {list.map((t) => (
                  <Card key={t.id} className="flex flex-col p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><Armchair className="h-4 w-4" /></span>
                          <div>
                            <div className="text-sm font-bold text-slate-900">{t.name}</div>
                            <div className="flex items-center gap-1 text-[11px] text-slate-400"><Users className="h-3 w-3" /> {t.seats} seats</div>
                          </div>
                        </div>
                      </div>
                      <StatusBadge status={t.status} />
                    </div>

                    {/* Open orders */}
                    <div className="mt-3 min-h-[34px]">
                      {t.orders.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {t.orders.map((o) => (
                            <Link key={o.id} href={`/orders/${o.id}`} className="inline-flex items-center gap-1 rounded-md bg-orange-50 px-2 py-1 text-[11px] font-semibold text-orange-700 ring-1 ring-orange-200 hover:bg-orange-100">
                              {o.orderNumber} · {inr(o.grandTotal)} <StatusBadge status={o.status} />
                            </Link>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-400">No open orders on this table.</p>
                      )}
                    </div>

                    {/* QR row */}
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-2">
                      <QrCode className={`h-4 w-4 ${t.activeQrToken ? 'text-emerald-600' : 'text-slate-300'}`} />
                      {t.activeQrToken ? (
                        <>
                          <span className="text-[11px] font-semibold text-emerald-700">QR active</span>
                          {t.activeQrToken.expiresAt ? <span className="text-[10px] text-slate-400">expires {fmtDate(t.activeQrToken.expiresAt)}</span> : null}
                          <div className="ml-auto flex gap-1">
                            <Button size="sm" variant="outline" onClick={() => setQrTable(t)}><QrCode className="h-3.5 w-3.5" /> Show</Button>
                            {canQr ? <Button size="sm" variant="ghost" onClick={() => generateQr(t, true)} loading={busy === `qr-${t.id}`} title="Revoke existing and generate a new QR"><RefreshCw className="h-3.5 w-3.5" /></Button> : null}
                          </div>
                        </>
                      ) : (
                        <>
                          <span className="text-[11px] text-slate-500">No active QR</span>
                          {canQr ? (
                            <Button size="sm" variant="outline" className="ml-auto" onClick={() => generateQr(t)} loading={busy === `qr-${t.id}`}>
                              <QrCode className="h-3.5 w-3.5" /> Generate QR
                            </Button>
                          ) : null}
                        </>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
                      {canStatus ? (
                        <Select
                          value={t.status}
                          disabled={busy === `status-${t.id}`}
                          onChange={(e) => changeStatus(t, e.target.value)}
                          className="h-8 w-auto min-w-[128px] py-1 text-xs"
                          aria-label={`Status for ${t.name}`}
                        >
                          {TABLE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                        </Select>
                      ) : null}
                      <div className="ml-auto flex gap-1">
                        {canManageTables ? (
                          <>
                            <Button size="icon" variant="ghost" onClick={() => openEdit(t)} title="Edit table" aria-label={`Edit ${t.name}`}><Pencil className="h-3.5 w-3.5" /></Button>
                            <Button size="icon" variant="ghost" className="text-rose-500 hover:bg-rose-50" onClick={() => removeTable(t)} loading={busy === `del-${t.id}`} title="Delete table" aria-label={`Delete ${t.name}`}><Trash2 className="h-3.5 w-3.5" /></Button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Create / edit modal */}
      <Modal
        open={createOpen || !!editTable}
        onClose={() => { setCreateOpen(false); setEditTable(null); }}
        title={editTable ? `Edit ${editTable.name}` : 'Add table'}
        description={editTable ? 'Update layout details or table status.' : 'Tables belong to the currently selected outlet.'}
        footer={<><Button variant="outline" onClick={() => { setCreateOpen(false); setEditTable(null); }}>Cancel</Button><Button onClick={saveTable} loading={saving}>{editTable ? 'Save changes' : 'Add table'}</Button></>}
      >
        <div className="space-y-3">
          <ErrorNote error={formError} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Table name" required><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. G-09" /></Field>
            <Field label="Section"><Input value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })} placeholder="e.g. Ground Floor" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Seats" required><Input type="number" min={1} max={50} value={form.seats} onChange={(e) => setForm({ ...form, seats: e.target.value })} /></Field>
            <Field label="Sort order"><Input type="number" min={0} value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} /></Field>
          </div>
          <Field label="Status"><Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{TABLE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
        </div>
      </Modal>

      {/* QR modal */}
      {qrTable ? <QrModal table={qrTable} canQr={canQr} busy={busy} onClose={() => setQrTable(null)} onCopy={copy} onGenerate={(t, revoke) => generateQr(t, revoke)} onRevoke={(t, tokenId) => revokeQr(t, tokenId)} /> : null}
    </div>
  );
}

function MiniStat({ label, value, tone = 'text-slate-900' }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <Card className="px-4 py-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-0.5 text-xl font-bold tabular-nums ${tone}`}>{value}</div>
    </Card>
  );
}

function QrModal({
  table, canQr, busy, onClose, onCopy, onGenerate, onRevoke,
}: {
  table: TableRow; canQr: boolean; busy: string | null; onClose: () => void; onCopy: (s: string) => void;
  onGenerate: (t: TableRow, revoke: boolean) => void; onRevoke: (t: TableRow, tokenId: string) => void;
}) {
  const token = table.activeQrToken;
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!token?.qrUrl) { setDataUrl(null); return; }
    QRCode.toDataURL(token.qrUrl, { width: 560, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#0f172a', light: '#ffffff' } })
      .then((url) => { if (!cancelled) setDataUrl(url); })
      .catch(() => { if (!cancelled) setDataUrl(null); });
    return () => { cancelled = true; };
  }, [token?.qrUrl]);

  const download = () => {
    if (!dataUrl || !table.activeQrToken) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `qr-${table.name.replace(/\s+/g, '-').toLowerCase()}.png`;
    a.click();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`QR ordering · ${table.name}`}
      description="Guests scan this code to view the menu and place table orders. Only the table token, public menu and the guest's own orders are exposed."
      footer={
        <>
          {token && canQr ? <Button variant="danger" loading={busy === `revoke-${token.id}`} onClick={() => onRevoke(table, token.id)}><ShieldOff className="h-4 w-4" /> Revoke</Button> : null}
          {canQr ? <Button variant="outline" loading={busy === `qr-${table.id}`} onClick={() => onGenerate(table, !!token)}><RefreshCw className="h-4 w-4" /> {token ? 'Regenerate' : 'Generate'}</Button> : null}
          <Button variant="outline" onClick={onClose}>Close</Button>
        </>
      }
    >
      {!token ? (
        <EmptyState icon={QrCode} title="No active QR code" hint={canQr ? 'Generate a table-specific QR code to enable guest ordering.' : 'Ask a manager with QR permissions to generate a code.'} />
      ) : (
        <div className="space-y-4">
          <div className="flex justify-center rounded-xl border border-slate-200 bg-slate-50 p-4">
            {dataUrl ? <img src={dataUrl} alt={`QR code for ${table.name}`} className="h-56 w-56 rounded-lg bg-white p-2 shadow-sm" /> : <div className="flex h-56 w-56 items-center justify-center text-xs text-slate-400">Generating image…</div>}
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-medium text-slate-500">Guest ordering link</div>
            <div className="mt-1 break-all font-mono text-[11px] text-slate-700">{token.qrUrl}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => onCopy(token.qrUrl)}><Copy className="h-3.5 w-3.5" /> Copy link</Button>
              <a href={token.qrUrl} target="_blank" rel="noreferrer"><Button size="sm" variant="outline"><ExternalLink className="h-3.5 w-3.5" /> Open guest page</Button></a>
              <Button size="sm" variant="outline" onClick={download} disabled={!dataUrl}><Download className="h-3.5 w-3.5" /> Download PNG</Button>
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-400">
            Created {fmtDate(token.createdAt)} · {token.expiresAt ? `expires ${fmtDate(token.expiresAt)}` : 'no expiry'}. Revoking invalidates this code immediately. Ordering can also be switched off per outlet in Settings.
          </p>
        </div>
      )}
    </Modal>
  );
}
