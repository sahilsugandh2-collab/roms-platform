'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Building2, ClipboardList, Eye, FileText, PackageCheck, Pencil, Plus, Receipt, RefreshCw, Trash2, Truck, Wallet } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtDate, fmtDateTime, inr, num, qty, titleCase, todayISO } from '@/lib/format';
import {
  AccessDenied, Badge, Button, Card, CardHeader, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader, Select, StatusBadge, Table, Tabs, Td, Textarea, Th,
} from '@/components/ui';

interface InvItem { id: string; name: string; sku: string; costPerBaseUnit: number; isActive: boolean; baseUnit?: { code: string } | null }
interface Location { id: string; outletId: string; name: string; code: string; outlet?: { name: string } }
interface Supplier { id: string; name: string; contactPerson?: string | null; phone?: string | null; email?: string | null; address?: string | null; gstin?: string | null; paymentTermsDays: number; notes?: string | null; isActive: boolean; items?: { id: string; inventoryItemId: string; lastPurchasePrice: number | null; inventoryItem: { name: string; sku: string; baseUnit: { code: string } } }[]; _count?: { purchaseOrders: number } }
interface PrLine { id: string; inventoryItemId: string; quantity: number; unitId: string; estimatedUnitPrice: number; estimatedTotal: number; itemName: string; unitCode: string }
interface Pr { id: string; outletId: string; requestNumber: string; requiredByDate?: string | null; status: string; notes?: string | null; totalEstimated: number; decidedAt?: string | null; decisionNote?: string | null; createdAt: string; outlet?: { name: string; code: string }; lines: PrLine[]; requestedByName?: string | null; approvedByName?: string | null; _count?: { purchaseOrders: number } }
interface PoLine { id: string; inventoryItemId: string; quantity: number; unitId: string; unitPrice: number; taxRate: number; lineTotal: number; receivedQty: number; pendingQty: number; itemName: string; unitCode: string; unit?: { id: string; code: string; name: string; factorToBase: number } }
interface Po { id: string; outletId: string; poNumber: string; supplierId: string; purchaseRequestId?: string | null; status: string; expectedDeliveryDate?: string | null; notes?: string | null; subtotal: number; taxTotal: number; grandTotal: number; issuedAt: string; createdAt: string; supplier: { id: string; name: string }; outlet?: { name: string; code: string }; lines: PoLine[]; receipts?: { id: string; grnNumber: string; receivedAt: string; totalValue: number }[] }
interface GrnLine { id: string; quantity: number; baseQuantity: number; unitCostPerBaseUnit: number; totalCost: number; batchNo?: string | null; itemName: string; unitCode: string; baseUnitCode: string }
interface Grn { id: string; outletId: string; grnNumber: string; purchaseOrderId: string; locationId: string; invoiceNo?: string | null; notes?: string | null; totalValue: number; receivedAt: string; purchaseOrder?: { poNumber: string; supplier?: { name: string } | null } | null; outlet?: { name: string; code: string }; location?: { name: string; code: string } | null; lines: GrnLine[] }
interface InvPayment { id: string; amount: number; method: string; referenceNo?: string | null; paidAt: string; notes?: string | null }
interface Invoice { id: string; outletId: string; supplierId: string; purchaseOrderId?: string | null; goodsReceiptId?: string | null; invoiceNumber: string; invoiceDate: string; dueDate?: string | null; subtotal: number; taxTotal: number; grandTotal: number; paidAmount: number; status: string; notes?: string | null; supplier: { id: string; name: string }; outlet?: { name: string; code: string }; purchaseOrder?: { poNumber: string } | null; payments: InvPayment[]; balance: number }

type TabId = 'suppliers' | 'requests' | 'orders' | 'receipts' | 'invoices';
const emptySupplier = { id: '', name: '', contactPerson: '', phone: '', email: '', address: '', gstin: '', paymentTermsDays: '30', notes: '', isActive: true };
const PAY_METHODS = ['CASH', 'UPI', 'CARD', 'BANK', 'CHEQUE', 'OTHER'];

export default function ProcurementPage() {
  const qc = useQueryClient();
  const { can, outletId, outlet, me } = useAuth();
  const canRead = can('procurement:read');
  const canSuppliers = can('suppliers:read');
  const canManageSuppliers = can('suppliers:manage');
  const canRequest = can('procurement:request');
  const canApprove = can('procurement:approve');
  const canManage = can('procurement:manage');
  const canReceive = can('procurement:receive');
  const canPay = can('procurement:pay');
  const [tab, setTab] = useState<TabId>('orders');
  const [busy, setBusy] = useState<string | null>(null);

  // Deep link from approval notifications: /procurement?tab=requests
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('tab');
    const valid: TabId[] = ['suppliers', 'requests', 'orders', 'receipts', 'invoices'];
    if (p && (valid as string[]).includes(p)) setTab(p as TabId);
  }, []);

  const suppliersQ = useQuery({ queryKey: ['proc-suppliers'], queryFn: () => api.get<Supplier[]>('/procurement/suppliers'), enabled: canSuppliers });
  const prsQ = useQuery({ queryKey: ['proc-prs', outletId], queryFn: () => api.get<Pr[]>(`/procurement/purchase-requests${qs({ outletId })}`), enabled: canRead && !!outletId });
  const posQ = useQuery({ queryKey: ['proc-pos', outletId], queryFn: () => api.get<Po[]>(`/procurement/purchase-orders${qs({ outletId })}`), enabled: canRead && !!outletId });
  const grnsQ = useQuery({ queryKey: ['proc-grns', outletId], queryFn: () => api.get<Grn[]>(`/procurement/goods-receipts${qs({ outletId })}`), enabled: canRead && !!outletId && (tab === 'receipts' || tab === 'invoices') });
  const invsQ = useQuery({ queryKey: ['proc-invoices', outletId], queryFn: () => api.get<Invoice[]>(`/procurement/invoices${qs({ outletId })}`), enabled: canRead && !!outletId && tab === 'invoices' });
  const itemsQ = useQuery({ queryKey: ['inv-items'], queryFn: () => api.get<InvItem[]>('/inventory/items'), enabled: canRead });
  const uomsQ = useQuery({ queryKey: ['inv-uoms'], queryFn: () => api.get<{ id: string; code: string; name: string }[]>('/inventory/uoms'), enabled: canRead });
  const locsQ = useQuery({ queryKey: ['inv-locations', outletId], queryFn: () => api.get<Location[]>(`/inventory/locations${qs({ outletId })}`), enabled: canRead && !!outletId });

  const suppliers = suppliersQ.data ?? [];
  const prs = prsQ.data ?? [];
  const pos = posQ.data ?? [];
  const grns = grnsQ.data ?? [];
  const invoices = invsQ.data ?? [];
  const items = itemsQ.data ?? [];
  const uoms = uomsQ.data ?? [];
  const locations = locsQ.data ?? [];
  const baseLoc = locations[0];

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['proc-suppliers'] }),
      qc.invalidateQueries({ queryKey: ['proc-prs'] }),
      qc.invalidateQueries({ queryKey: ['proc-pos'] }),
      qc.invalidateQueries({ queryKey: ['proc-grns'] }),
      qc.invalidateQueries({ queryKey: ['proc-invoices'] }),
      qc.invalidateQueries({ queryKey: ['inv-stock'] }),
      qc.invalidateQueries({ queryKey: ['inv-moves'] }),
    ]);
  };
  const run = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try { await fn(); toast.success(msg); await invalidate(); return true; }
    catch (e) { toast.error(errMsg(e)); return false; }
    finally { setBusy(null); }
  };

  /* ── supplier modal ── */
  const [supOpen, setSupOpen] = useState(false);
  const [supForm, setSupForm] = useState(emptySupplier);
  const [supError, setSupError] = useState<unknown>(null);
  const openSup = (s?: Supplier) => {
    setSupForm(s ? { id: s.id, name: s.name, contactPerson: s.contactPerson ?? '', phone: s.phone ?? '', email: s.email ?? '', address: s.address ?? '', gstin: s.gstin ?? '', paymentTermsDays: String(s.paymentTermsDays ?? 30), notes: s.notes ?? '', isActive: s.isActive } : emptySupplier);
    setSupError(null); setSupOpen(true);
  };
  const submitSup = async () => {
    setSupError(null);
    if (!supForm.name.trim()) { setSupError(new Error('Supplier name is required.')); return; }
    setBusy('sup');
    try {
      const payload = { name: supForm.name.trim(), contactPerson: supForm.contactPerson.trim() || null, phone: supForm.phone.trim() || null, email: supForm.email.trim() || null, address: supForm.address.trim() || null, gstin: supForm.gstin.trim() || null, paymentTermsDays: Number(supForm.paymentTermsDays) || 0, notes: supForm.notes.trim() || null, isActive: supForm.isActive };
      if (supForm.id) await api.patch(`/procurement/suppliers/${supForm.id}`, payload); else await api.post('/procurement/suppliers', payload);
      toast.success(supForm.id ? 'Supplier updated' : 'Supplier added'); setSupOpen(false); await invalidate();
    } catch (e) { setSupError(e); } finally { setBusy(null); }
  };

  /* ── PR modal ── */
  const [prOpen, setPrOpen] = useState(false);
  const [prForm, setPrForm] = useState({ requiredByDate: '', notes: '', lines: [{ inventoryItemId: '', quantity: '', unitId: '', estimatedUnitPrice: '' }] });
  const [prError, setPrError] = useState<unknown>(null);
  const openPr = () => { setPrForm({ requiredByDate: todayISO(), notes: '', lines: [{ inventoryItemId: '', quantity: '', unitId: uoms[0]?.id ?? '', estimatedUnitPrice: '' }] }); setPrError(null); setPrOpen(true); };
  const onPickItem = (idx: number, itemId: string, kind: 'pr' | 'po') => {
    const it = items.find((i) => i.id === itemId);
    if (kind === 'pr') setPrForm((f) => ({ ...f, lines: f.lines.map((l, i) => (i === idx ? { ...l, inventoryItemId: itemId, estimatedUnitPrice: l.estimatedUnitPrice === '' && it ? String(it.costPerBaseUnit) : l.estimatedUnitPrice } : l)) }));
    else setPoForm((f) => ({ ...f, lines: f.lines.map((l, i) => (i === idx ? { ...l, inventoryItemId: itemId, unitPrice: l.unitPrice === '' && it ? String(it.costPerBaseUnit) : l.unitPrice } : l)) }));
  };
  const submitPr = async () => {
    setPrError(null);
    if (!outletId) return;
    const lines = prForm.lines.filter((l) => l.inventoryItemId && Number(l.quantity) > 0).map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: Number(l.quantity), unitId: l.unitId || uoms[0]?.id, estimatedUnitPrice: Number(l.estimatedUnitPrice) || 0 }));
    if (lines.length === 0) { setPrError(new Error('Add at least one item with quantity.')); return; }
    setBusy('pr');
    try {
      await api.post('/procurement/purchase-requests', { outletId, requiredByDate: prForm.requiredByDate || null, notes: prForm.notes.trim() || null, lines });
      toast.success('Purchase request submitted for approval'); setPrOpen(false); await invalidate();
    } catch (e) { setPrError(e); } finally { setBusy(null); }
  };

  /* ── PO modal ── */
  const [poOpen, setPoOpen] = useState(false);
  const [poForm, setPoForm] = useState({ supplierId: '', purchaseRequestId: '', expectedDeliveryDate: '', notes: '', lines: [{ inventoryItemId: '', quantity: '', unitId: '', unitPrice: '', taxRate: '5' }] });
  const [poError, setPoError] = useState<unknown>(null);
  const openPo = (pr?: Pr) => {
    setPoForm({
      supplierId: '', purchaseRequestId: pr?.id ?? '', expectedDeliveryDate: todayISO(), notes: pr ? `Against ${pr.requestNumber}` : '',
      lines: pr ? pr.lines.map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: String(l.quantity), unitId: l.unitId, unitPrice: String(l.estimatedUnitPrice || ''), taxRate: '5' })) : [{ inventoryItemId: '', quantity: '', unitId: uoms[0]?.id ?? '', unitPrice: '', taxRate: '5' }],
    });
    setPoError(null); setPoOpen(true);
  };
  const submitPo = async () => {
    setPoError(null);
    if (!outletId) return;
    if (!poForm.supplierId) { setPoError(new Error('Choose a supplier.')); return; }
    const lines = poForm.lines.filter((l) => l.inventoryItemId && Number(l.quantity) > 0).map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: Number(l.quantity), unitId: l.unitId || uoms[0]?.id, unitPrice: Number(l.unitPrice) || 0, taxRate: Number(l.taxRate) || 0 }));
    if (lines.length === 0) { setPoError(new Error('Add at least one order line.')); return; }
    setBusy('po');
    try {
      await api.post('/procurement/purchase-orders', { supplierId: poForm.supplierId, outletId, purchaseRequestId: poForm.purchaseRequestId || null, expectedDeliveryDate: poForm.expectedDeliveryDate || null, notes: poForm.notes.trim() || null, lines });
      toast.success('Purchase order issued'); setPoOpen(false); await invalidate();
    } catch (e) { setPoError(e); } finally { setBusy(null); }
  };

  /* ── GRN modal ── */
  const [grnOpen, setGrnOpen] = useState(false);
  const [grnForm, setGrnForm] = useState({ purchaseOrderId: '', locationId: '', invoiceNo: '', notes: '', lines: [] as { purchaseOrderLineId: string; itemName: string; unitCode: string; pendingQty: number; unitPrice: number; quantity: string; unitCost: string; batchNo: string }[] });
  const [grnError, setGrnError] = useState<unknown>(null);
  const receivablePos = pos.filter((p) => !['CLOSED', 'CANCELLED'].includes(p.status) && p.lines.some((l) => Number(l.pendingQty) > 0));
  const openGrn = (po?: Po) => {
    const chosen = po ?? receivablePos[0];
    setGrnForm({
      purchaseOrderId: chosen?.id ?? '', locationId: baseLoc?.id ?? '', invoiceNo: '', notes: '',
      lines: (chosen?.lines ?? []).map((l) => ({ purchaseOrderLineId: l.id, itemName: l.itemName, unitCode: l.unitCode, pendingQty: Number(l.pendingQty), unitPrice: Number(l.unitPrice), quantity: String(l.pendingQty), unitCost: String(l.unitPrice), batchNo: '' })),
    });
    setGrnError(null); setGrnOpen(true);
  };
  const changeGrnPo = (id: string) => {
    const po = receivablePos.find((p) => p.id === id);
    setGrnForm((f) => ({ ...f, purchaseOrderId: id, lines: (po?.lines ?? []).map((l) => ({ purchaseOrderLineId: l.id, itemName: l.itemName, unitCode: l.unitCode, pendingQty: Number(l.pendingQty), unitPrice: Number(l.unitPrice), quantity: String(l.pendingQty), unitCost: String(l.unitPrice), batchNo: '' })) }));
  };
  const submitGrn = async () => {
    setGrnError(null);
    if (!grnForm.purchaseOrderId || !grnForm.locationId) { setGrnError(new Error('Choose the purchase order and a receiving location.')); return; }
    const lines = grnForm.lines.filter((l) => Number(l.quantity) > 0).map((l) => ({ purchaseOrderLineId: l.purchaseOrderLineId, quantity: Number(l.quantity), unitCost: l.unitCost === '' ? null : Number(l.unitCost), batchNo: l.batchNo.trim() || null }));
    if (lines.length === 0) { setGrnError(new Error('Enter received quantity for at least one line.')); return; }
    setBusy('grn');
    try {
      await api.post('/procurement/goods-receipts', { purchaseOrderId: grnForm.purchaseOrderId, locationId: grnForm.locationId, invoiceNo: grnForm.invoiceNo.trim() || null, notes: grnForm.notes.trim() || null, lines });
      toast.success('Goods receipt posted — stock updated'); setGrnOpen(false); await invalidate();
    } catch (e) { setGrnError(e); } finally { setBusy(null); }
  };

  /* ── Invoice + payment ── */
  const [invOpen, setInvOpen] = useState(false);
  const [invForm, setInvForm] = useState({ supplierId: '', purchaseOrderId: '', goodsReceiptId: '', invoiceNumber: '', invoiceDate: todayISO(), dueDate: '', subtotal: '', taxTotal: '0', notes: '' });
  const [invError, setInvError] = useState<unknown>(null);
  const [payInv, setPayInv] = useState<Invoice | null>(null);
  const [payForm, setPayForm] = useState({ amount: '', method: 'BANK', referenceNo: '', notes: '' });
  const [payError, setPayError] = useState<unknown>(null);
  const openInvoice = (g?: Grn) => {
    const po = g ? pos.find((p) => p.id === g.purchaseOrderId) : undefined;
    const sub = g ? g.lines.reduce((a, l) => a + Number(l.totalCost), 0) : 0;
    setInvForm({ supplierId: po?.supplierId ?? '', purchaseOrderId: po?.id ?? '', goodsReceiptId: g?.id ?? '', invoiceNumber: g?.invoiceNo ?? '', invoiceDate: todayISO(), dueDate: '', subtotal: sub ? sub.toFixed(2) : '', taxTotal: '0', notes: '' });
    setInvError(null); setInvOpen(true);
  };
  const submitInvoice = async () => {
    setInvError(null);
    if (!outletId) return;
    if (!invForm.supplierId || !invForm.invoiceNumber.trim() || invForm.invoiceDate === '') { setInvError(new Error('Supplier, invoice number and invoice date are required.')); return; }
    setBusy('inv');
    try {
      await api.post('/procurement/invoices', { outletId, supplierId: invForm.supplierId, purchaseOrderId: invForm.purchaseOrderId || null, goodsReceiptId: invForm.goodsReceiptId || null, invoiceNumber: invForm.invoiceNumber.trim(), invoiceDate: invForm.invoiceDate, dueDate: invForm.dueDate || null, subtotal: Number(invForm.subtotal) || 0, taxTotal: Number(invForm.taxTotal) || 0, notes: invForm.notes.trim() || null });
      toast.success('Supplier invoice recorded'); setInvOpen(false); await invalidate();
    } catch (e) { setInvError(e); } finally { setBusy(null); }
  };
  const openPay = (inv: Invoice) => { setPayForm({ amount: Number(inv.balance).toFixed(2), method: 'BANK', referenceNo: '', notes: '' }); setPayError(null); setPayInv(inv); };
  const submitPay = async () => {
    setPayError(null);
    if (!payInv) return;
    const amt = Number(payForm.amount);
    if (!(amt > 0)) { setPayError(new Error('Enter a payment amount.')); return; }
    if (amt > Number(payInv.balance) + 0.005) { setPayError(new Error(`Payment cannot exceed the outstanding balance of ${inr(payInv.balance)}.`)); return; }
    setBusy('pay');
    try {
      await api.post(`/procurement/invoices/${payInv.id}/payments`, { outletId: payInv.outletId, amount: amt, method: payForm.method, referenceNo: payForm.referenceNo.trim() || null, notes: payForm.notes.trim() || null });
      toast.success('Supplier payment recorded'); setPayInv(null); await invalidate();
    } catch (e) { setPayError(e); } finally { setBusy(null); }
  };

  const [viewPo, setViewPo] = useState<Po | null>(null);
  const [viewGrn, setViewGrn] = useState<Grn | null>(null);

  const pendingPr = useMemo(() => prs.filter((p) => p.status === 'PENDING').length, [prs]);

  if (!canRead) return <AccessDenied permission="procurement:read" />;

  return (
    <div>
      <PageHeader
        title="Procurement"
        subtitle={outlet ? `${outlet.name} · Suppliers, purchase requests, purchase orders, goods receipts and supplier invoices.` : 'Procurement'}
        actions={<Button variant="outline" onClick={() => { prsQ.refetch(); posQ.refetch(); grnsQ.refetch(); invsQ.refetch(); suppliersQ.refetch(); }} loading={posQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>}
      />

      <Tabs value={tab} onChange={(v) => setTab(v as TabId)} className="mb-4" tabs={[
        { id: 'orders', label: `Purchase orders (${pos.length})` },
        { id: 'requests', label: `Requests (${prs.length})` },
        { id: 'receipts', label: `Goods receipts (${grns.length})` },
        { id: 'invoices', label: `Invoices (${invoices.length})` },
        { id: 'suppliers', label: `Suppliers (${suppliers.length})` },
      ]} />

      {/* ───────────── PURCHASE ORDERS ───────────── */}
      {tab === 'orders' ? (
        <div className="space-y-4">
          {canManage ? <div className="flex justify-end"><Button onClick={() => openPo()}><Plus className="h-4 w-4" /> New purchase order</Button></div> : null}
          {posQ.isLoading ? <LoadingBlock label="Loading purchase orders…" /> : posQ.error ? <ErrorBlock error={posQ.error} onRetry={() => posQ.refetch()} /> : pos.length === 0 ? <Card><EmptyState icon={ClipboardList} title="No purchase orders" hint={canManage ? 'Approve a purchase request and convert it to a PO, or create a PO directly.' : 'Purchase orders appear here once issued by a manager.'} action={canManage ? <Button onClick={() => openPo()}><Plus className="h-4 w-4" /> New purchase order</Button> : undefined} /></Card> : (
            <Card>
              <Table colSpan={7} head={<tr><Th>PO</Th><Th>Supplier</Th><Th>Expected</Th><Th className="text-right">Lines</Th><Th className="text-right">Grand total</Th><Th>Status</Th><Th className="text-right">Actions</Th></tr>}>
                {pos.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/60">
                    <Td><div className="font-semibold text-slate-900">{p.poNumber}</div><div className="text-[11px] text-slate-400">issued {fmtDate(p.issuedAt)}</div></Td>
                    <Td className="text-sm text-slate-700">{p.supplier?.name}</Td>
                    <Td className="text-xs text-slate-500">{p.expectedDeliveryDate ? fmtDate(p.expectedDeliveryDate) : '—'}</Td>
                    <Td className="text-right tabular-nums">{p.lines.length}</Td>
                    <Td className="text-right font-semibold tabular-nums">{inr(p.grandTotal)}</Td>
                    <Td><StatusBadge status={p.status} /></Td>
                    <Td className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => setViewPo(p)}><Eye className="h-3.5 w-3.5" /> View</Button>
                        {canReceive && !['CLOSED', 'CANCELLED'].includes(p.status) && p.lines.some((l) => Number(l.pendingQty) > 0) ? <Button size="sm" onClick={() => openGrn(p)}><PackageCheck className="h-3.5 w-3.5" /> Receive</Button> : null}
                        {canManage && ['ISSUED', 'PARTIALLY_RECEIVED'].includes(p.status) ? <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" loading={busy === `po-cancel-${p.id}`} onClick={() => { if (window.confirm(`Cancel ${p.poNumber}?`)) void run(`po-cancel-${p.id}`, () => api.post(`/procurement/purchase-orders/${p.id}/cancel`, {}), `${p.poNumber} cancelled`); }}><Trash2 className="h-3.5 w-3.5" /></Button> : null}
                      </div>
                    </Td>
                  </tr>
                ))}
              </Table>
            </Card>
          )}
        </div>
      ) : null}

      {/* ───────────── REQUESTS ───────────── */}
      {tab === 'requests' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">{pendingPr} request{pendingPr === 1 ? '' : 's'} awaiting approval. Approvers cannot approve requests they raised themselves.</p>
            {canRequest ? <Button onClick={openPr}><Plus className="h-4 w-4" /> New request</Button> : null}
          </div>
          <Card>
            {prsQ.isLoading ? <LoadingBlock label="Loading purchase requests…" /> : prsQ.error ? <ErrorBlock error={prsQ.error} onRetry={() => prsQ.refetch()} /> : prs.length === 0 ? <EmptyState icon={ClipboardList} title="No purchase requests" hint="Raise a request when low-stock items need replenishing; a manager approves it and converts it to a PO." /> : (
              <div className="divide-y divide-slate-100">
                {prs.map((p) => (
                  <div key={p.id} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2"><span className="font-bold text-slate-900">{p.requestNumber}</span><StatusBadge status={p.status} /></div>
                        <div className="mt-0.5 text-xs text-slate-500">Raised by {p.requestedByName ?? '—'} · {fmtDateTime(p.createdAt)}{p.requiredByDate ? ` · needed by ${fmtDate(p.requiredByDate)}` : ''}</div>
                        {p.notes ? <div className="mt-0.5 text-xs text-slate-500">{p.notes}</div> : null}
                        {p.decisionNote ? <div className="mt-0.5 text-[11px] text-slate-400">Decision: {p.decisionNote}{p.approvedByName ? ` — ${p.approvedByName}` : ''}</div> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold tabular-nums text-slate-800">{inr(p.totalEstimated)}</span>
                        {p.status === 'PENDING' && canApprove ? (
                          <>
                            <Button size="sm" variant="success" loading={busy === `pr-a-${p.id}`} onClick={() => run(`pr-a-${p.id}`, () => api.post(`/procurement/purchase-requests/${p.id}/decision`, { decision: 'APPROVE', note: null }), `${p.requestNumber} approved`)}>Approve</Button>
                            <Button size="sm" variant="danger" loading={busy === `pr-r-${p.id}`} onClick={() => run(`pr-r-${p.id}`, () => api.post(`/procurement/purchase-requests/${p.id}/decision`, { decision: 'REJECT', note: null }), `${p.requestNumber} rejected`)}>Reject</Button>
                          </>
                        ) : null}
                        {p.status === 'APPROVED' && canManage && !p._count?.purchaseOrders ? <Button size="sm" onClick={() => openPo(p)}><Truck className="h-3.5 w-3.5" /> Create PO</Button> : null}
                      </div>
                    </div>
                    <ul className="mt-2.5 flex flex-wrap gap-1.5">
                      {p.lines.map((l) => <li key={l.id} className="rounded-lg bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700 ring-1 ring-slate-200">{l.itemName} · <b>{qty(l.quantity)} {l.unitCode}</b> @ {inr(l.estimatedUnitPrice)}</li>)}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* ───────────── GOODS RECEIPTS ───────────── */}
      {tab === 'receipts' ? (
        <div className="space-y-4">
          {canReceive ? <div className="flex justify-end"><Button onClick={() => openGrn()} disabled={receivablePos.length === 0} title={receivablePos.length === 0 ? 'No open purchase orders with pending quantities' : undefined}><PackageCheck className="h-4 w-4" /> Receive goods</Button></div> : null}
          <Card>
            {grnsQ.isLoading ? <LoadingBlock label="Loading goods receipts…" /> : grnsQ.error ? <ErrorBlock error={grnsQ.error} onRetry={() => grnsQ.refetch()} /> : grns.length === 0 ? <EmptyState icon={PackageCheck} title="No goods receipts" hint="Receiving against a purchase order is the only way stock increases from purchases. It posts PURCHASE_RECEIPT movements and updates item costs." /> : (
              <Table colSpan={6} head={<tr><Th>GRN</Th><Th>PO / Supplier</Th><Th>Location</Th><Th>Received</Th><Th className="text-right">Value</Th><Th className="text-right">Actions</Th></tr>}>
                {grns.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/60">
                    <Td><div className="font-semibold text-slate-900">{g.grnNumber}</div>{g.invoiceNo ? <div className="text-[11px] text-slate-400">Invoice {g.invoiceNo}</div> : null}</Td>
                    <Td className="text-xs"><div className="font-medium text-slate-700">{g.purchaseOrder?.poNumber}</div><div className="text-slate-400">{g.purchaseOrder?.supplier?.name}</div></Td>
                    <Td className="text-xs text-slate-600">{g.location?.name}</Td>
                    <Td className="text-xs text-slate-500">{fmtDateTime(g.receivedAt)}</Td>
                    <Td className="text-right font-semibold tabular-nums">{inr(g.totalValue)}</Td>
                    <Td className="text-right"><div className="flex justify-end gap-1"><Button size="sm" variant="outline" onClick={() => setViewGrn(g)}><Eye className="h-3.5 w-3.5" /> View</Button>{canPay ? <Button size="sm" variant="ghost" onClick={() => openInvoice(g)}><Receipt className="h-3.5 w-3.5" /> Invoice</Button> : null}</div></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      ) : null}

      {/* ───────────── INVOICES ───────────── */}
      {tab === 'invoices' ? (
        <div className="space-y-4">
          {canPay ? <div className="flex justify-end"><Button onClick={() => openInvoice()}><Plus className="h-4 w-4" /> New supplier invoice</Button></div> : null}
          <Card>
            {invsQ.isLoading ? <LoadingBlock label="Loading invoices…" /> : invsQ.error ? <ErrorBlock error={invsQ.error} onRetry={() => invsQ.refetch()} /> : invoices.length === 0 ? <EmptyState icon={Receipt} title="No supplier invoices" hint="Record supplier invoices against POs or GRNs and track payments and outstanding payables." /> : (
              <Table colSpan={7} head={<tr><Th>Invoice</Th><Th>Supplier</Th><Th>Date / Due</Th><Th className="text-right">Total</Th><Th className="text-right">Paid</Th><Th className="text-right">Balance</Th><Th className="text-right">Actions</Th></tr>}>
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/60">
                    <Td><div className="font-semibold text-slate-900">{inv.invoiceNumber}</div><div className="flex items-center gap-1.5 text-[11px] text-slate-400"><StatusBadge status={inv.status} />{inv.purchaseOrder ? <span>{inv.purchaseOrder.poNumber}</span> : null}</div></Td>
                    <Td className="text-sm text-slate-700">{inv.supplier?.name}</Td>
                    <Td className="text-xs text-slate-500">{fmtDate(inv.invoiceDate)}{inv.dueDate ? <div>due {fmtDate(inv.dueDate)}</div> : null}</Td>
                    <Td className="text-right tabular-nums">{inr(inv.grandTotal)}</Td>
                    <Td className="text-right tabular-nums text-emerald-700">{inr(inv.paidAmount)}</Td>
                    <Td className={`text-right font-semibold tabular-nums ${Number(inv.balance) > 0.01 ? 'text-rose-600' : 'text-slate-400'}`}>{inr(inv.balance)}</Td>
                    <Td className="text-right">
                      {canPay && Number(inv.balance) > 0.01 ? <Button size="sm" loading={busy === `pay-open-${inv.id}`} onClick={() => openPay(inv)}><Wallet className="h-3.5 w-3.5" /> Record payment</Button> : <span className="text-xs text-slate-400">{inv.payments.length} payment{inv.payments.length === 1 ? '' : 's'}</span>}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      ) : null}

      {/* ───────────── SUPPLIERS ───────────── */}
      {tab === 'suppliers' ? (
        !canSuppliers ? <AccessDenied permission="suppliers:read" /> : (
          <div className="space-y-4">
            {canManageSuppliers ? <div className="flex justify-end"><Button onClick={() => openSup()}><Plus className="h-4 w-4" /> Add supplier</Button></div> : null}
            {suppliersQ.isLoading ? <LoadingBlock label="Loading suppliers…" /> : suppliersQ.error ? <ErrorBlock error={suppliersQ.error} onRetry={() => suppliersQ.refetch()} /> : suppliers.length === 0 ? <Card><EmptyState icon={Building2} title="No suppliers" hint="Add vendors to raise purchase orders." /></Card> : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {suppliers.map((s) => (
                  <Card key={s.id} className="flex flex-col p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div><div className="font-bold text-slate-900">{s.name}</div><div className="text-[11px] text-slate-400">{s.contactPerson || 'No contact'} {s.phone ? `· ${s.phone}` : ''}</div></div>
                      <Badge tone={s.isActive ? 'green' : 'slate'}>{s.isActive ? 'Active' : 'Inactive'}</Badge>
                    </div>
                    <div className="mt-2 space-y-0.5 text-[11px] text-slate-500">
                      {s.email ? <div>{s.email}</div> : null}
                      {s.gstin ? <div>GSTIN {s.gstin}</div> : null}
                      <div>Payment terms: {s.paymentTermsDays} days · {s._count?.purchaseOrders ?? 0} POs</div>
                    </div>
                    {s.items && s.items.length > 0 ? <div className="mt-2 flex flex-wrap gap-1">{s.items.slice(0, 6).map((si) => <span key={si.id} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{si.inventoryItem?.name}</span>)}</div> : null}
                    {canManageSuppliers ? <div className="mt-3 flex justify-end gap-1 border-t border-slate-100 pt-3"><Button size="sm" variant="outline" onClick={() => openSup(s)}><Pencil className="h-3.5 w-3.5" /> Edit</Button></div> : null}
                  </Card>
                ))}
              </div>
            )}
          </div>
        )
      ) : null}

      {/* ═════════ Modals ═════════ */}

      <Modal open={supOpen} onClose={() => setSupOpen(false)} title={supForm.id ? 'Edit supplier' : 'Add supplier'} footer={<><Button variant="outline" onClick={() => setSupOpen(false)}>Cancel</Button><Button onClick={submitSup} loading={busy === 'sup'}>{supForm.id ? 'Save changes' : 'Add supplier'}</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={supError} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required><Input value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} /></Field>
            <Field label="Contact person"><Input value={supForm.contactPerson} onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })} /></Field>
            <Field label="Phone"><Input value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} /></Field>
            <Field label="Email"><Input type="email" value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} /></Field>
            <Field label="GSTIN"><Input value={supForm.gstin} onChange={(e) => setSupForm({ ...supForm, gstin: e.target.value })} /></Field>
            <Field label="Payment terms (days)"><Input type="number" min={0} max={365} value={supForm.paymentTermsDays} onChange={(e) => setSupForm({ ...supForm, paymentTermsDays: e.target.value })} /></Field>
          </div>
          <Field label="Address"><Textarea rows={2} value={supForm.address} onChange={(e) => setSupForm({ ...supForm, address: e.target.value })} /></Field>
          <Field label="Notes"><Input value={supForm.notes} onChange={(e) => setSupForm({ ...supForm, notes: e.target.value })} /></Field>
          <label className="flex w-fit cursor-pointer items-center gap-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={supForm.isActive} onChange={(e) => setSupForm({ ...supForm, isActive: e.target.checked })} className="h-4 w-4 accent-orange-600" /> Active supplier</label>
        </div>
      </Modal>

      <Modal open={prOpen} onClose={() => setPrOpen(false)} title="New purchase request" description="Requests need approval by a manager (not the requester) before a PO can be raised." wide footer={<><Button variant="outline" onClick={() => setPrOpen(false)}>Cancel</Button><Button onClick={submitPr} loading={busy === 'pr'}>Submit request</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={prError} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Needed by"><Input type="date" value={prForm.requiredByDate} onChange={(e) => setPrForm({ ...prForm, requiredByDate: e.target.value })} /></Field>
            <Field label="Notes"><Input value={prForm.notes} onChange={(e) => setPrForm({ ...prForm, notes: e.target.value })} placeholder="Optional context" /></Field>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between"><span className="text-xs font-medium text-slate-600">Requested items</span><Button size="sm" variant="outline" onClick={() => setPrForm((f) => ({ ...f, lines: [...f.lines, { inventoryItemId: '', quantity: '', unitId: uoms[0]?.id ?? '', estimatedUnitPrice: '' }] }))}><Plus className="h-3.5 w-3.5" /> Add line</Button></div>
            <div className="space-y-2">
              {prForm.lines.map((ln, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <div className="col-span-5"><Select value={ln.inventoryItemId} onChange={(e) => onPickItem(idx, e.target.value, 'pr')} aria-label="Item"><option value="">Select item…</option>{items.filter((i) => i.isActive).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}</Select></div>
                  <div className="col-span-2"><Input type="number" min={0} step="0.001" placeholder="Qty" value={ln.quantity} onChange={(e) => setPrForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)) }))} aria-label="Quantity" /></div>
                  <div className="col-span-2"><Select value={ln.unitId} onChange={(e) => setPrForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, unitId: e.target.value } : x)) }))} aria-label="Unit">{uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}</Select></div>
                  <div className="col-span-2"><Input type="number" min={0} step="0.01" placeholder="Est. price" value={ln.estimatedUnitPrice} onChange={(e) => setPrForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, estimatedUnitPrice: e.target.value } : x)) }))} aria-label="Estimated unit price" /></div>
                  <div className="col-span-1"><Button variant="ghost" size="icon" className="text-rose-500 hover:bg-rose-50" disabled={prForm.lines.length <= 1} onClick={() => setPrForm((f) => ({ ...f, lines: f.lines.filter((_, i) => i !== idx) }))} aria-label="Remove line"><Trash2 className="h-4 w-4" /></Button></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      <Modal open={poOpen} onClose={() => setPoOpen(false)} title="New purchase order" description={poForm.purchaseRequestId ? 'Converted from an approved purchase request.' : 'Issuing a PO does not change stock — stock increases only when goods are received.'} wide footer={<><Button variant="outline" onClick={() => setPoOpen(false)}>Cancel</Button><Button onClick={submitPo} loading={busy === 'po'}>Issue purchase order</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={poError} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Supplier" required><Select value={poForm.supplierId} onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })}><option value="">Select supplier…</option>{suppliers.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            <Field label="Expected delivery"><Input type="date" value={poForm.expectedDeliveryDate} onChange={(e) => setPoForm({ ...poForm, expectedDeliveryDate: e.target.value })} /></Field>
            <Field label="Notes"><Input value={poForm.notes} onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })} /></Field>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between"><span className="text-xs font-medium text-slate-600">Order lines</span><Button size="sm" variant="outline" onClick={() => setPoForm((f) => ({ ...f, lines: [...f.lines, { inventoryItemId: '', quantity: '', unitId: uoms[0]?.id ?? '', unitPrice: '', taxRate: '5' }] }))}><Plus className="h-3.5 w-3.5" /> Add line</Button></div>
            <div className="space-y-2">
              {poForm.lines.map((ln, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <div className="col-span-4"><Select value={ln.inventoryItemId} onChange={(e) => onPickItem(idx, e.target.value, 'po')} aria-label="Item"><option value="">Select item…</option>{items.filter((i) => i.isActive).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}</Select></div>
                  <div className="col-span-2"><Input type="number" min={0} step="0.001" placeholder="Qty" value={ln.quantity} onChange={(e) => setPoForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)) }))} aria-label="Quantity" /></div>
                  <div className="col-span-2"><Select value={ln.unitId} onChange={(e) => setPoForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, unitId: e.target.value } : x)) }))} aria-label="Unit">{uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}</Select></div>
                  <div className="col-span-2"><Input type="number" min={0} step="0.01" placeholder="Unit price" value={ln.unitPrice} onChange={(e) => setPoForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, unitPrice: e.target.value } : x)) }))} aria-label="Unit price" /></div>
                  <div className="col-span-1"><Input type="number" min={0} max={100} step="0.01" placeholder="Tax %" value={ln.taxRate} onChange={(e) => setPoForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, taxRate: e.target.value } : x)) }))} aria-label="Tax rate" /></div>
                  <div className="col-span-1"><Button variant="ghost" size="icon" className="text-rose-500 hover:bg-rose-50" disabled={poForm.lines.length <= 1} onClick={() => setPoForm((f) => ({ ...f, lines: f.lines.filter((_, i) => i !== idx) }))} aria-label="Remove line"><Trash2 className="h-4 w-4" /></Button></div>
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">Unit price is in the selected order unit (e.g. per KG). Receiving converts to the base unit. The server computes subtotal, tax and grand total.</p>
          </div>
        </div>
      </Modal>

      <Modal open={grnOpen} onClose={() => setGrnOpen(false)} title="Receive goods" description="Posts PURCHASE_RECEIPT movements to the stock ledger and creates batches. Quantities can be received in part." wide footer={<><Button variant="outline" onClick={() => setGrnOpen(false)}>Cancel</Button><Button onClick={submitGrn} loading={busy === 'grn'}>Post goods receipt</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={grnError} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Purchase order" required><Select value={grnForm.purchaseOrderId} onChange={(e) => changeGrnPo(e.target.value)}><option value="">Select PO…</option>{receivablePos.map((p) => <option key={p.id} value={p.id}>{p.poNumber} · {p.supplier?.name}</option>)}</Select></Field>
            <Field label="Receive into location" required><Select value={grnForm.locationId} onChange={(e) => setGrnForm({ ...grnForm, locationId: e.target.value })}><option value="">Select…</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}</Select></Field>
            <Field label="Supplier invoice no."><Input value={grnForm.invoiceNo} onChange={(e) => setGrnForm({ ...grnForm, invoiceNo: e.target.value })} placeholder="Optional" /></Field>
          </div>
          {grnForm.lines.length === 0 ? <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">Pick a purchase order to see its pending lines.</p> : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <Table colSpan={5} head={<tr><Th>Item</Th><Th className="text-right">Pending</Th><Th className="w-28">Receive qty</Th><Th className="w-32">Unit cost</Th><Th className="w-32">Batch no.</Th></tr>}>
                {grnForm.lines.map((l, idx) => (
                  <tr key={l.purchaseOrderLineId} className={l.pendingQty <= 0 ? 'opacity-40' : ''}>
                    <Td><div className="font-medium text-slate-800">{l.itemName}</div><div className="text-[11px] text-slate-400">{l.unitCode}</div></Td>
                    <Td className="text-right tabular-nums">{num(l.pendingQty, 3)}</Td>
                    <Td><Input type="number" min={0} max={l.pendingQty} step="0.001" value={l.quantity} disabled={l.pendingQty <= 0} onChange={(e) => setGrnForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)) }))} className="h-8 w-24" /></Td>
                    <Td><Input type="number" min={0} step="0.01" value={l.unitCost} disabled={l.pendingQty <= 0} onChange={(e) => setGrnForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, unitCost: e.target.value } : x)) }))} className="h-8 w-24" /></Td>
                    <Td><Input value={l.batchNo} disabled={l.pendingQty <= 0} onChange={(e) => setGrnForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, batchNo: e.target.value } : x)) }))} className="h-8 w-28" placeholder="Auto" /></Td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
          <Field label="Notes"><Input value={grnForm.notes} onChange={(e) => setGrnForm({ ...grnForm, notes: e.target.value })} /></Field>
        </div>
      </Modal>

      <Modal open={invOpen} onClose={() => setInvOpen(false)} title="Record supplier invoice" description="Invoices track what the supplier billed. Payments reduce the outstanding balance." footer={<><Button variant="outline" onClick={() => setInvOpen(false)}>Cancel</Button><Button onClick={submitInvoice} loading={busy === 'inv'}>Save invoice</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={invError} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Supplier" required><Select value={invForm.supplierId} onChange={(e) => setInvForm({ ...invForm, supplierId: e.target.value })}><option value="">Select supplier…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            <Field label="Invoice number" required><Input value={invForm.invoiceNumber} onChange={(e) => setInvForm({ ...invForm, invoiceNumber: e.target.value })} /></Field>
            <Field label="PO (optional)"><Select value={invForm.purchaseOrderId} onChange={(e) => setInvForm({ ...invForm, purchaseOrderId: e.target.value })}><option value="">None</option>{pos.map((p) => <option key={p.id} value={p.id}>{p.poNumber} · {p.supplier?.name}</option>)}</Select></Field>
            <Field label="GRN (optional)"><Select value={invForm.goodsReceiptId} onChange={(e) => setInvForm({ ...invForm, goodsReceiptId: e.target.value })}><option value="">None</option>{grns.map((g) => <option key={g.id} value={g.id}>{g.grnNumber}</option>)}</Select></Field>
            <Field label="Invoice date" required><Input type="date" value={invForm.invoiceDate} onChange={(e) => setInvForm({ ...invForm, invoiceDate: e.target.value })} /></Field>
            <Field label="Due date"><Input type="date" value={invForm.dueDate} onChange={(e) => setInvForm({ ...invForm, dueDate: e.target.value })} /></Field>
            <Field label="Subtotal (₹)" required><Input type="number" min={0} step="0.01" value={invForm.subtotal} onChange={(e) => setInvForm({ ...invForm, subtotal: e.target.value })} /></Field>
            <Field label="Tax total (₹)"><Input type="number" min={0} step="0.01" value={invForm.taxTotal} onChange={(e) => setInvForm({ ...invForm, taxTotal: e.target.value })} /></Field>
          </div>
          <Field label="Notes"><Input value={invForm.notes} onChange={(e) => setInvForm({ ...invForm, notes: e.target.value })} /></Field>
        </div>
      </Modal>

      <Modal open={!!payInv} onClose={() => setPayInv(null)} title="Record supplier payment" description={payInv ? `${payInv.invoiceNumber} · ${payInv.supplier?.name} · outstanding ${inr(payInv.balance)}` : ''} footer={<><Button variant="outline" onClick={() => setPayInv(null)}>Cancel</Button><Button onClick={submitPay} loading={busy === 'pay'}>Record payment</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={payError} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount (₹)" required><Input type="number" min={0} step="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} /></Field>
            <Field label="Method"><Select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>{PAY_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}</Select></Field>
          </div>
          <Field label="Reference no."><Input value={payForm.referenceNo} onChange={(e) => setPayForm({ ...payForm, referenceNo: e.target.value })} placeholder="UTR / cheque no." /></Field>
          <Field label="Notes"><Input value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} /></Field>
          {payInv && payInv.payments.length > 0 ? (
            <div className="rounded-lg border border-slate-200 p-2.5 text-[11px] text-slate-600"><div className="mb-1 font-semibold text-slate-700">Previous payments</div>{payInv.payments.map((p) => <div key={p.id} className="flex justify-between"><span>{fmtDate(p.paidAt)} · {p.method}{p.referenceNo ? ` · ${p.referenceNo}` : ''}</span><span className="font-semibold tabular-nums">{inr(p.amount)}</span></div>)}</div>
          ) : null}
        </div>
      </Modal>

      {/* PO detail */}
      <Modal open={!!viewPo} onClose={() => setViewPo(null)} title={viewPo ? `${viewPo.poNumber} · ${viewPo.supplier?.name}` : ''} description={viewPo ? `Status ${titleCase(viewPo.status)} · issued ${fmtDateTime(viewPo.issuedAt)}${viewPo.expectedDeliveryDate ? ` · expected ${fmtDate(viewPo.expectedDeliveryDate)}` : ''}` : undefined} wide footer={<Button variant="outline" onClick={() => setViewPo(null)}>Close</Button>}>
        {viewPo ? (
          <div className="space-y-3">
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <Table colSpan={7} head={<tr><Th>Item</Th><Th className="text-right">Ordered</Th><Th className="text-right">Received</Th><Th className="text-right">Pending</Th><Th className="text-right">Unit price</Th><Th className="text-right">Tax %</Th><Th className="text-right">Line total</Th></tr>}>
                {viewPo.lines.map((l) => <tr key={l.id}><Td className="font-medium text-slate-800">{l.itemName}</Td><Td className="text-right tabular-nums">{qty(l.quantity)} {l.unitCode}</Td><Td className="text-right tabular-nums">{qty(l.receivedQty)}</Td><Td className="text-right tabular-nums">{qty(l.pendingQty)}</Td><Td className="text-right tabular-nums">{inr(l.unitPrice)}</Td><Td className="text-right tabular-nums">{num(l.taxRate, 2)}%</Td><Td className="text-right font-semibold tabular-nums">{inr(l.lineTotal)}</Td></tr>)}
              </Table>
            </div>
            <div className="ml-auto w-full max-w-xs space-y-1 rounded-lg bg-slate-50 p-3 text-xs">
              <div className="flex justify-between text-slate-600"><span>Subtotal</span><span className="tabular-nums">{inr(viewPo.subtotal)}</span></div>
              <div className="flex justify-between text-slate-600"><span>Tax</span><span className="tabular-nums">{inr(viewPo.taxTotal)}</span></div>
              <div className="flex justify-between border-t border-slate-200 pt-1 text-sm font-bold text-slate-900"><span>Grand total</span><span className="tabular-nums">{inr(viewPo.grandTotal)}</span></div>
            </div>
            {viewPo.receipts && viewPo.receipts.length > 0 ? <div className="text-xs text-slate-500"><b>Receipts:</b> {viewPo.receipts.map((r) => `${r.grnNumber} (${fmtDate(r.receivedAt)} · ${inr(r.totalValue)})`).join(' · ')}</div> : null}
          </div>
        ) : null}
      </Modal>

      {/* GRN detail */}
      <Modal open={!!viewGrn} onClose={() => setViewGrn(null)} title={viewGrn ? `${viewGrn.grnNumber} · ${viewGrn.purchaseOrder?.poNumber}` : ''} description={viewGrn ? `Received ${fmtDateTime(viewGrn.receivedAt)} into ${viewGrn.location?.name} · ${viewGrn.purchaseOrder?.supplier?.name}${viewGrn.invoiceNo ? ` · invoice ${viewGrn.invoiceNo}` : ''}` : undefined} wide footer={<Button variant="outline" onClick={() => setViewGrn(null)}>Close</Button>}>
        {viewGrn ? (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <Table colSpan={6} head={<tr><Th>Item</Th><Th className="text-right">Received</Th><Th className="text-right">Base qty</Th><Th className="text-right">Cost / base unit</Th><Th className="text-right">Total cost</Th><Th>Batch</Th></tr>}>
              {viewGrn.lines.map((l) => <tr key={l.id}><Td className="font-medium text-slate-800">{l.itemName}</Td><Td className="text-right tabular-nums">{qty(l.quantity)} {l.unitCode}</Td><Td className="text-right tabular-nums">{qty(l.baseQuantity)} {l.baseUnitCode}</Td><Td className="text-right tabular-nums">{inr(l.unitCostPerBaseUnit)}</Td><Td className="text-right font-semibold tabular-nums">{inr(l.totalCost)}</Td><Td className="text-xs text-slate-500">{l.batchNo ?? '—'}</Td></tr>)}
            </Table>
            <div className="flex justify-between border-t border-slate-200 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-900"><span>Total value</span><span className="tabular-nums">{inr(viewGrn.totalValue)}</span></div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
