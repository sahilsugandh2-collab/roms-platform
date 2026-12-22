'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeftRight, ArrowRight, Camera, ClipboardCheck, Eye, Package, Plus, RefreshCw, Scale, Search, Settings2, SlidersHorizontal, Sparkles, Trash2, Truck } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtDateTime, inr, num, qty, titleCase } from '@/lib/format';
import { BillScanModal } from '@/components/bill-scan-modal';
import {
  AccessDenied, Badge, Button, Card, CardHeader, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader, Select, StatusBadge, Table, Tabs, Td, Textarea, Th,
} from '@/components/ui';

interface Uom { id: string; code: string; name: string; kind: string; factorToBase: number; isSystem?: boolean }
interface InvCategory { id: string; name: string; description?: string | null; _count?: { items: number } }
interface InvItem { id: string; sku: string; name: string; categoryId: string | null; baseUnitId: string; purchaseUnitId: string | null; reorderLevel: number; reorderQty: number | null; costPerBaseUnit: number; storageType: string | null; isActive: boolean; category?: { id: string; name: string } | null; baseUnit?: Uom; purchaseUnit?: Uom | null }
interface Location { id: string; outletId: string; name: string; code: string; type: string; isActive: boolean; outlet?: { id: string; name: string; code: string } }
interface StockRow { id: string; inventoryItemId: string; locationId: string; onHand: number; reserved: number; available: number; reorderLevel: number; lowStock: boolean; stockValue: number; location: { id: string; name: string; code: string; type: string }; inventoryItem: { id: string; sku: string; name: string; costPerBaseUnit: number; baseUnit: { code: string }; category?: { name: string } | null }; outletId: string }
interface Adjustment { id: string; outletId: string; locationName: string | null; inventoryItemId: string; itemName: string | null; unit: string | null; quantityDelta: number; reason: string; status: string; requestedByName: string | null; approvedByName: string | null; decidedAt: string | null; decisionNote: string | null; createdAt: string; estimatedValue: number }
interface Movement { id: string; createdAt: string; movementType: string; quantity: number; onHandAfter: number; unitCost: number; totalCost: number; itemName: string; itemSku: string; unit: string; locationName: string; sourceType: string; referenceNo: string | null; reason: string | null }
interface TransferLine { id: string; inventoryItemId: string; quantity: number; itemName: string; unit: string }
interface Transfer { id: string; transferNumber: string; fromOutletId: string; toOutletId: string; fromLocation: { name: string; code: string }; toLocation: { name: string; code: string }; fromOutlet?: { name: string; code: string }; toOutlet?: { name: string; code: string }; status: string; notes: string | null; createdAt: string; lines: TransferLine[] }
interface CountListRow { id: string; outletId: string; location: { name: string; code: string }; status: string; notes?: string | null; createdAt: string; _count?: { lines: number } }
interface CountLine { id: string; inventoryItemId: string; itemName: string; itemSku: string; unit: string; systemQty: number; countedQty: number | null; variance: number | null }
interface CountDetail { id: string; outletId: string; locationId: string; status: string; notes: string | null; createdAt: string; location: { name: string; code: string }; outlet?: { name: string; code: string }; lines: CountLine[] }
interface StockLevelLite { inventoryItemId: string; locationId: string; onHand: number; inventoryItem: { name: string; sku: string; baseUnit: { code: string } }; location: { name: string } }

type TabId = 'stock' | 'adjustments' | 'transfers' | 'counts' | 'movements' | 'setup';
const MOVEMENT_TYPES = ['OPENING', 'PURCHASE_RECEIPT', 'RESERVATION', 'RESERVATION_RELEASE', 'CONSUMPTION', 'WASTAGE', 'MANUAL_ISSUE', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER_OUT', 'TRANSFER_IN', 'REVERSAL'];
const LOCATION_TYPES = ['MAIN_STORE', 'KITCHEN', 'BAR', 'FRIDGE', 'FREEZER', 'OTHER'];

export default function InventoryPage() {
  const qc = useQueryClient();
  const { can, outletId, outlet, me } = useAuth();
  const canRead = can('inventory:read');
  const canManage = can('inventory:manage');
  const canAdjust = can('inventory:adjust');
  const canApprove = can('inventory:approve_adjustment');
  const canCount = can('inventory:count');
  const canBillScan = can('inventory:bill_scan') || (can('inventory:adjust') && can('recipes:manage'));
  const [scanOpen, setScanOpen] = useState(false);
  const [tab, setTab] = useState<TabId>('stock');
  const [focusItemId, setFocusItemId] = useState('');
  const [focusLocId, setFocusLocId] = useState('');
  const [search, setSearch] = useState('');
  const [locFilter, setLocFilter] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [mvType, setMvType] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const deepLinkDone = useRef(false);

  // Deep links from backend notifications/jobs: ?tab=<tab>&itemId=<inventoryItemId>&locationId=<locationId>&scanBill=1
  useEffect(() => {
    if (deepLinkDone.current) return;
    deepLinkDone.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get('scanBill') === '1' && canBillScan) setScanOpen(true);
    const nextTab = params.get('tab');
    const validTabs: TabId[] = ['stock', 'adjustments', 'transfers', 'counts', 'movements', 'setup'];
    if (nextTab && (validTabs as string[]).includes(nextTab)) setTab(nextTab as TabId);
    const itemId = params.get('itemId') ?? params.get('item');
    if (itemId) {
      setFocusItemId(itemId);
      setFocusLocId(params.get('locationId') ?? params.get('location') ?? '');
      setTab('stock');
      setLowOnly(false);
      setSearch('');
    }
  }, [canBillScan]);

  // Queries
  const stockQ = useQuery({ queryKey: ['inv-stock', outletId], queryFn: () => api.get<StockRow[]>(`/inventory/stock-levels${qs({ outletId })}`), enabled: canRead && !!outletId });
  const itemsQ = useQuery({ queryKey: ['inv-items'], queryFn: () => api.get<InvItem[]>('/inventory/items'), enabled: canRead });
  const locsQ = useQuery({ queryKey: ['inv-locations', outletId], queryFn: () => api.get<Location[]>(`/inventory/locations${qs({ outletId })}`), enabled: canRead && !!outletId });
  const uomsQ = useQuery({ queryKey: ['inv-uoms'], queryFn: () => api.get<Uom[]>('/inventory/uoms'), enabled: canRead });
  const catsQ = useQuery({ queryKey: ['inv-cats'], queryFn: () => api.get<InvCategory[]>('/inventory/categories'), enabled: canRead });
  const adjQ = useQuery({ queryKey: ['inv-adjustments', outletId], queryFn: () => api.get<Adjustment[]>(`/inventory/adjustments${qs({ outletId })}`), enabled: canRead && !!outletId && tab === 'adjustments' });
  const transfersQ = useQuery({ queryKey: ['inv-transfers', outletId], queryFn: () => api.get<Transfer[]>(`/inventory/transfers${qs({ outletId })}`), enabled: canRead && !!outletId && tab === 'transfers' });
  const countsQ = useQuery({ queryKey: ['inv-counts', outletId], queryFn: () => api.get<CountListRow[]>(`/inventory/counts${qs({ outletId })}`), enabled: canRead && !!outletId && tab === 'counts' });
  const movesQ = useQuery({ queryKey: ['inv-moves', outletId, mvType, tab], queryFn: () => api.page<Movement>(`/inventory/movements${qs({ outletId, pageSize: 100, movementType: mvType || undefined })}`), enabled: canRead && !!outletId && tab === 'movements' });

  const items = itemsQ.data ?? [];
  const locations = locsQ.data ?? [];
  const uoms = uomsQ.data ?? [];
  const cats = catsQ.data ?? [];
  const stock = stockQ.data ?? [];
  const baseLoc = locations[0];

  // Once stock rows arrive, scroll the focused item into view.
  useEffect(() => {
    if (!focusItemId || tab !== 'stock' || !stockQ.data) return;
    const el = document.querySelector('[data-inv-focus="true"]');
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focusItemId, tab, stockQ.data]);

  const [editingAdjId, setEditingAdjId] = useState<string | null>(null);

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['inv-stock'] }),
      qc.invalidateQueries({ queryKey: ['inv-adjustments'] }),
      qc.invalidateQueries({ queryKey: ['inv-moves'] }),
      qc.invalidateQueries({ queryKey: ['inv-transfers'] }),
      qc.invalidateQueries({ queryKey: ['inv-counts'] }),
      qc.invalidateQueries({ queryKey: ['inv-items'] }),
      qc.invalidateQueries({ queryKey: ['inv-locations'] }),
    ]);
  };

  const run = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(msg);
      await invalidate();
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  // ── Adjustment modal
  const [adjOpen, setAdjOpen] = useState(false);
  const [adjForm, setAdjForm] = useState({ locationId: '', inventoryItemId: '', direction: 'OUT', quantity: '', reason: '' });
  const [adjError, setAdjError] = useState<unknown>(null);
  const openAdj = (locId = '', itemId = '', direction = 'OUT') => {
    setAdjForm({ locationId: locId || baseLoc?.id || '', inventoryItemId: itemId, direction, quantity: '', reason: '' });
    setAdjError(null);
    setEditingAdjId(null);
    setAdjOpen(true);
  };
  const submitAdj = async () => {
    setAdjError(null);
    if (!outletId) return;
    if (!adjForm.locationId || !adjForm.inventoryItemId) { setAdjError(new Error('Choose a location and an item.')); return; }
    if (!(Number(adjForm.quantity) > 0)) { setAdjError(new Error('Quantity must be greater than zero.')); return; }
    if (adjForm.reason.trim().length < 3) { setAdjError(new Error('A reason of at least 3 characters is required.')); return; }
    setBusy('adj');
    try {
      await api.post('/inventory/adjustments', { outletId, locationId: adjForm.locationId, inventoryItemId: adjForm.inventoryItemId, direction: adjForm.direction, quantity: Number(adjForm.quantity), reason: adjForm.reason.trim() });
      toast.success('Stock adjustment recorded');
      setAdjOpen(false);
      await invalidate();
    } catch (e) { setAdjError(e); } finally { setBusy(null); }
  };

  // ── Manual movement modal (issue / wastage)
  const [manOpen, setManOpen] = useState(false);
  const [manForm, setManForm] = useState({ locationId: '', inventoryItemId: '', movementType: 'WASTAGE', quantity: '', reason: '', notes: '' });
  const [manError, setManError] = useState<unknown>(null);
  const openMan = (locId = '', itemId = '', movementType = 'WASTAGE') => {
    setManForm({ locationId: locId || baseLoc?.id || '', inventoryItemId: itemId, movementType, quantity: '', reason: '', notes: '' });
    setManError(null);
    setManOpen(true);
  };
  const submitMan = async () => {
    setManError(null);
    if (!outletId) return;
    if (!manForm.locationId || !manForm.inventoryItemId) { setManError(new Error('Choose a location and an item.')); return; }
    if (!(Number(manForm.quantity) > 0)) { setManError(new Error('Quantity must be greater than zero.')); return; }
    if (manForm.reason.trim().length < 3) { setManError(new Error('Reason is required (min 3 characters).')); return; }
    setBusy('man');
    try {
      await api.post('/inventory/manual-movements', { outletId, locationId: manForm.locationId, inventoryItemId: manForm.inventoryItemId, movementType: manForm.movementType, quantity: Number(manForm.quantity), reason: manForm.reason.trim(), notes: manForm.notes.trim() || null });
      toast.success(manForm.movementType === 'WASTAGE' ? 'Wastage recorded' : 'Manual issue recorded');
      setManOpen(false);
      await invalidate();
    } catch (e) { setManError(e); } finally { setBusy(null); }
  };

  // ── Item modal
  const [itemOpen, setItemOpen] = useState(false);
  const [editItemId, setEditItemId] = useState<string | null>(null);
  const [itemForm, setItemForm] = useState({ sku: '', name: '', categoryId: '', baseUnitId: '', purchaseUnitId: '', reorderLevel: '0', reorderQty: '', costPerBaseUnit: '0', storageType: '', isActive: true });
  const [itemError, setItemError] = useState<unknown>(null);
  const openItem = (it?: InvItem) => {
    if (it) {
      setEditItemId(it.id);
      setItemForm({ sku: it.sku, name: it.name, categoryId: it.categoryId ?? '', baseUnitId: it.baseUnitId, purchaseUnitId: it.purchaseUnitId ?? '', reorderLevel: String(it.reorderLevel), reorderQty: it.reorderQty !== null && it.reorderQty !== undefined ? String(it.reorderQty) : '', costPerBaseUnit: String(it.costPerBaseUnit), storageType: it.storageType ?? '', isActive: it.isActive });
    } else {
      setEditItemId(null);
      setItemForm({ sku: '', name: '', categoryId: cats[0]?.id ?? '', baseUnitId: uoms.find((u) => u.kind === 'WEIGHT' && u.factorToBase === 1)?.id ?? '', purchaseUnitId: '', reorderLevel: '0', reorderQty: '', costPerBaseUnit: '0', storageType: '', isActive: true });
    }
    setItemError(null);
    setItemOpen(true);
  };
  const submitItem = async () => {
    setItemError(null);
    if (!itemForm.sku.trim() || !itemForm.name.trim()) { setItemError(new Error('SKU and name are required.')); return; }
    if (!itemForm.baseUnitId) { setItemError(new Error('Choose a base unit.')); return; }
    setBusy('item');
    try {
      const payload = { sku: itemForm.sku.trim().toUpperCase(), name: itemForm.name.trim(), categoryId: itemForm.categoryId || null, baseUnitId: itemForm.baseUnitId, purchaseUnitId: itemForm.purchaseUnitId || null, reorderLevel: Number(itemForm.reorderLevel) || 0, reorderQty: itemForm.reorderQty === '' ? null : Number(itemForm.reorderQty), costPerBaseUnit: Number(itemForm.costPerBaseUnit) || 0, storageType: itemForm.storageType.trim() || null, isActive: itemForm.isActive };
      if (editItemId) await api.patch(`/inventory/items/${editItemId}`, payload);
      else await api.post('/inventory/items', payload);
      toast.success(editItemId ? 'Inventory item updated' : 'Inventory item created');
      setItemOpen(false);
      await invalidate();
    } catch (e) { setItemError(e); } finally { setBusy(null); }
  };

  // ── Location modal
  const [locOpen, setLocOpen] = useState(false);
  const [locForm, setLocForm] = useState({ name: '', code: '', type: 'MAIN_STORE', isActive: true });
  const [locError, setLocError] = useState<unknown>(null);
  const submitLoc = async () => {
    setLocError(null);
    if (!outletId) return;
    if (!locForm.name.trim() || locForm.code.trim().length < 2) { setLocError(new Error('Name and a 2+ character code are required.')); return; }
    setBusy('loc');
    try {
      await api.post('/inventory/locations', { outletId, name: locForm.name.trim(), code: locForm.code.trim().toUpperCase(), type: locForm.type, isActive: locForm.isActive });
      toast.success('Stock location added');
      setLocOpen(false);
      await invalidate();
    } catch (e) { setLocError(e); } finally { setBusy(null); }
  };

  // ── Transfer modal
  const [trOpen, setTrOpen] = useState(false);
  const [trForm, setTrForm] = useState({ fromLocationId: '', toOutletId: '', toLocationId: '', notes: '', lines: [{ inventoryItemId: '', quantity: '' }] });
  const [trError, setTrError] = useState<unknown>(null);
  const otherOutlets = (me?.outlets ?? []).filter((o) => o.id !== outletId);
  const toOutLocsQ = useQuery({ queryKey: ['inv-locations', 'all'], queryFn: () => api.get<Location[]>('/inventory/locations'), enabled: canRead && trOpen });
  const toLocs = (toOutLocsQ.data ?? []).filter((l) => l.outletId === trForm.toOutletId);
  const openTransfer = () => {
    setTrForm({ fromLocationId: baseLoc?.id ?? '', toOutletId: otherOutlets[0]?.id ?? '', toLocationId: '', notes: '', lines: [{ inventoryItemId: '', quantity: '' }] });
    setTrError(null);
    setTrOpen(true);
  };
  const submitTransfer = async () => {
    setTrError(null);
    if (!outletId) return;
    if (!trForm.fromLocationId || !trForm.toOutletId || !trForm.toLocationId) { setTrError(new Error('Choose source and destination locations.')); return; }
    const lines = trForm.lines.filter((l) => l.inventoryItemId && Number(l.quantity) > 0).map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: Number(l.quantity) }));
    if (lines.length === 0) { setTrError(new Error('Add at least one item with quantity.')); return; }
    setBusy('tr');
    try {
      await api.post('/inventory/transfers', { fromOutletId: outletId, fromLocationId: trForm.fromLocationId, toOutletId: trForm.toOutletId, toLocationId: trForm.toLocationId, notes: trForm.notes.trim() || null, items: lines });
      toast.success('Transfer created — ship it to move stock out');
      setTrOpen(false);
      await invalidate();
    } catch (e) { setTrError(e); } finally { setBusy(null); }
  };

  // ── Count flow
  const [countOpen, setCountOpen] = useState(false);
  const [countForm, setCountForm] = useState({ locationId: '', notes: '' });
  const [countError, setCountError] = useState<unknown>(null);
  const [countId, setCountId] = useState<string | null>(null);
  const countDetailQ = useQuery({ queryKey: ['inv-count', countId], queryFn: () => api.get<CountDetail>(`/inventory/counts/${countId}`), enabled: !!countId });
  const [counted, setCounted] = useState<Record<string, string>>({});
  const startCount = async () => {
    setCountError(null);
    if (!outletId || !countForm.locationId) { setCountError(new Error('Choose a location.')); return; }
    setBusy('count');
    try {
      const c = await api.post<CountDetail>('/inventory/counts', { outletId, locationId: countForm.locationId, notes: countForm.notes.trim() || null });
      toast.success('Stock count sheet created — enter counted quantities');
      setCountOpen(false);
      setCounted({});
      setCountId(c.id);
      await invalidate();
    } catch (e) { setCountError(e); } finally { setBusy(null); }
  };
  const submitCount = async () => {
    if (!countId || !countDetailQ.data) return;
    const cd = countDetailQ.data;
    const lines = cd.lines.filter((l) => counted[l.inventoryItemId] !== undefined && counted[l.inventoryItemId] !== '').map((l) => ({ inventoryItemId: l.inventoryItemId, countedQty: Number(counted[l.inventoryItemId]) }));
    if (lines.length === 0) { toast.error('Enter at least one counted quantity.'); return; }
    if (lines.some((l) => !(l.countedQty >= 0) || Number.isNaN(l.countedQty))) { toast.error('Counted quantities must be zero or more.'); return; }
    const ok = await run('count-submit', () => api.post(`/inventory/counts/${countId}/submit`, { lines }), 'Stock count submitted for approval');
    if (ok) await qc.invalidateQueries({ queryKey: ['inv-count', countId] });
  };
  const approveCount = async (id: string) => {
    if (!window.confirm('Approve this count? Variances will be posted to the stock ledger as adjustments.')) return;
    await run(`count-approve-${id}`, () => api.post(`/inventory/counts/${id}/approve`, {}), 'Stock count approved and variances posted');
    if (countId) await qc.invalidateQueries({ queryKey: ['inv-count', countId] });
  };

  const filteredStock = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stock
      .filter((s) => (locFilter ? s.locationId === locFilter : true))
      .filter((s) => (lowOnly ? s.lowStock : true))
      .filter((s) => (q ? s.inventoryItem.name.toLowerCase().includes(q) || s.inventoryItem.sku.toLowerCase().includes(q) : true));
  }, [stock, search, locFilter, lowOnly]);

  const kpis = useMemo(() => ({
    value: stock.reduce((a, s) => a + Number(s.stockValue ?? 0), 0),
    low: stock.filter((s) => s.lowStock).length,
    reserved: stock.reduce((a, s) => a + Number(s.reserved ?? 0), 0),
    pendingAdj: (adjQ.data ?? []).filter((a) => a.status === 'PENDING').length,
  }), [stock, adjQ.data]);

  if (!canRead) return <AccessDenied permission="inventory:read" />;

  const itemName = (id: string) => items.find((i) => i.id === id)?.name ?? 'Item';

  return (
    <div>
      <PageHeader
        title="Inventory"
        subtitle={outlet ? `${outlet.name} · Append-only stock ledger, adjustments, transfers and counts.` : 'Stock ledger'}
        actions={
          <>
            <Button variant="outline" onClick={() => { stockQ.refetch(); movesQ.refetch(); adjQ.refetch(); transfersQ.refetch(); countsQ.refetch(); }} loading={stockQ.isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canBillScan ? <Button variant="secondary" onClick={() => setScanOpen(true)}><Camera className="h-4 w-4" /> Scan Bill → Recipe</Button> : null}
            {canAdjust ? <Button variant="outline" onClick={() => openMan()}><Scale className="h-4 w-4" /> Wastage / issue</Button> : null}
            {canAdjust ? <Button onClick={() => openAdj()}><SlidersHorizontal className="h-4 w-4" /> Adjustment</Button> : null}
          </>
        }
      />

      {canBillScan ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-orange-200 bg-gradient-to-r from-orange-50 via-amber-50/70 to-white px-4 py-3 shadow-sm">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-600 text-white shadow-sm">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900">Add a recipe from a bill photo</div>
              <p className="text-xs text-slate-600">Snap a purchase or prep bill — AI extracts ingredients, links or creates inventory items, builds the recipe, and updates stock automatically.</p>
            </div>
          </div>
          <Button onClick={() => setScanOpen(true)}>
            <Camera className="h-4 w-4" /> Click / Upload Bill
          </Button>
        </div>
      ) : null}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Stock value" value={inr(kpis.value)} tone="text-slate-900" />
        <Kpi label="Low stock lines" value={String(kpis.low)} tone={kpis.low > 0 ? 'text-rose-600' : 'text-emerald-700'} icon={kpis.low > 0 ? AlertTriangle : undefined} />
        <Kpi label="Reserved for orders" value={qty(kpis.reserved)} tone="text-amber-700" />
        <Kpi label="Adjustments awaiting approval" value={String(kpis.pendingAdj)} tone={kpis.pendingAdj > 0 ? 'text-orange-700' : 'text-slate-900'} />
      </div>

      <Tabs
        value={tab}
        onChange={(v) => setTab(v as TabId)}
        className="mb-4"
        tabs={[
          { id: 'stock', label: 'Stock levels' },
          { id: 'adjustments', label: 'Adjustments' },
          { id: 'transfers', label: 'Transfers' },
          { id: 'counts', label: 'Stock counts' },
          { id: 'movements', label: 'Movements' },
          { id: 'setup', label: 'Items & locations' },
        ]}
      />

      {/* ───────────── STOCK ───────────── */}
      {tab === 'stock' ? (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item or SKU…" className="pl-9" />
            </div>
            <Select value={locFilter} onChange={(e) => setLocFilter(e.target.value)} className="w-auto min-w-[170px]">
              <option value="">All locations</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}
            </Select>
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-600">
              <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} className="h-3.5 w-3.5 accent-orange-600" /> Low stock only
            </label>
          </div>
          {focusItemId ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-orange-100 bg-orange-50/70 px-3 py-2 text-xs text-orange-800">
              <span>
                {filteredStock.some((s) => s.inventoryItemId === focusItemId && (!focusLocId || s.locationId === focusLocId))
                  ? 'Highlighted the item from your notification below.'
                  : 'The linked item has no stock line at this outlet.'}
              </span>
              <button type="button" className="font-semibold underline underline-offset-2 hover:text-orange-900" onClick={() => { setFocusItemId(''); setFocusLocId(''); }}>Clear highlight</button>
            </div>
          ) : null}
          {stockQ.isLoading ? <LoadingBlock label="Loading stock levels…" /> : stockQ.error ? <ErrorBlock error={stockQ.error} onRetry={() => stockQ.refetch()} /> : filteredStock.length === 0 ? (
            <EmptyState icon={Package} title="No stock found" hint={stock.length === 0 ? 'Receive purchases or post adjustments to build stock at this outlet.' : 'Try clearing filters.'} />
          ) : (
            <Table colSpan={8} head={<tr><Th>Item</Th><Th>Location</Th><Th className="text-right">On hand</Th><Th className="text-right">Reserved</Th><Th className="text-right">Available</Th><Th className="text-right">Reorder at</Th><Th className="text-right">Value</Th><Th className="text-right">Actions</Th></tr>}>
              {filteredStock.map((s) => {
                const focused = !!focusItemId && s.inventoryItemId === focusItemId && (!focusLocId || s.locationId === focusLocId);
                return (
                <tr key={s.id} data-inv-focus={focused ? 'true' : undefined} className={focused ? 'bg-orange-50 ring-1 ring-inset ring-orange-300' : s.lowStock ? 'bg-rose-50/40' : 'hover:bg-slate-50/60'}>
                  <Td>
                    <div className="flex items-center gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">{s.inventoryItem.name}</div>
                        <div className="text-[11px] text-slate-400">{s.inventoryItem.sku}{s.inventoryItem.category?.name ? ` · ${s.inventoryItem.category.name}` : ''}</div>
                      </div>
                      {s.lowStock ? <Badge tone="red">Low</Badge> : null}
                    </div>
                  </Td>
                  <Td className="text-xs text-slate-600">{s.location.name}<div className="text-[10px] text-slate-400">{titleCase(s.location.type)}</div></Td>
                  <Td className="text-right font-semibold tabular-nums">{qty(s.onHand)} <span className="text-[11px] font-normal text-slate-400">{s.inventoryItem.baseUnit.code}</span></Td>
                  <Td className={`text-right tabular-nums ${s.reserved > 0 ? 'font-semibold text-amber-700' : 'text-slate-400'}`}>{qty(s.reserved)}</Td>
                  <Td className="text-right font-semibold tabular-nums text-slate-800">{qty(s.available)}</Td>
                  <Td className="text-right tabular-nums text-slate-500">{qty(s.reorderLevel)}</Td>
                  <Td className="text-right font-semibold tabular-nums">{inr(s.stockValue)}</Td>
                  <Td className="text-right">
                    {canAdjust ? (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => openMan(s.locationId, s.inventoryItemId, 'WASTAGE')}>Wastage</Button>
                        <Button size="sm" variant="ghost" onClick={() => openAdj(s.locationId, s.inventoryItemId, 'OUT')}>Adjust</Button>
                      </div>
                    ) : <span className="text-xs text-slate-300">—</span>}
                  </Td>
                </tr>
                );
              })}
            </Table>
          )}
        </Card>
      ) : null}

      {/* ───────────── ADJUSTMENTS ───────────── */}
      {tab === 'adjustments' ? (
        <Card>
          <CardHeader title="Stock adjustments" subtitle="Manual increases/decreases with reason. Adjustments above the outlet approval threshold (default ₹5,000) wait for a second approver." actions={canAdjust ? <Button size="sm" onClick={() => openAdj()}><Plus className="h-3.5 w-3.5" /> New adjustment</Button> : undefined} />
          {adjQ.isLoading ? <LoadingBlock label="Loading adjustments…" /> : adjQ.error ? <ErrorBlock error={adjQ.error} onRetry={() => adjQ.refetch()} /> : (adjQ.data ?? []).length === 0 ? <EmptyState icon={SlidersHorizontal} title="No adjustments yet" hint="Adjustments record spoilage, count corrections, spillage or other stock corrections." /> : (
            <Table colSpan={7} head={<tr><Th>Date</Th><Th>Item</Th><Th>Location</Th><Th className="text-right">Change</Th><Th className="text-right">Est. value</Th><Th>Status</Th><Th className="text-right">Actions</Th></tr>}>
              {(adjQ.data ?? []).map((a) => (
                <tr key={a.id} className="hover:bg-slate-50/60">
                  <Td className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(a.createdAt)}<div className="text-[10px] text-slate-400">by {a.requestedByName ?? '—'}</div></Td>
                  <Td><div className="font-semibold text-slate-900">{a.itemName}</div><div className="text-[11px] text-slate-500">{a.reason}</div></Td>
                  <Td className="text-xs text-slate-600">{a.locationName}</Td>
                  <Td className={`text-right font-semibold tabular-nums ${a.quantityDelta >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{a.quantityDelta > 0 ? '+' : ''}{num(a.quantityDelta, 3)} <span className="text-[11px] font-normal text-slate-400">{a.unit}</span></Td>
                  <Td className="text-right tabular-nums">{inr(a.estimatedValue)}</Td>
                  <Td><StatusBadge status={a.status} />{a.approvedByName ? <div className="mt-0.5 text-[10px] text-slate-400">by {a.approvedByName}</div> : null}</Td>
                  <Td className="text-right">
                    {a.status === 'PENDING' && canApprove ? (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="success" loading={busy === `adj-a-${a.id}`} onClick={() => run(`adj-a-${a.id}`, () => api.post(`/inventory/adjustments/${a.id}/decision`, { decision: 'APPROVE', note: null }), 'Adjustment approved and posted to ledger')}>Approve</Button>
                        <Button size="sm" variant="danger" loading={busy === `adj-r-${a.id}`} onClick={() => run(`adj-r-${a.id}`, () => api.post(`/inventory/adjustments/${a.id}/decision`, { decision: 'REJECT', note: null }), 'Adjustment rejected')}>Reject</Button>
                      </div>
                    ) : <span className="text-xs text-slate-300">{a.status === 'PENDING' ? 'Awaiting approver' : '—'}</span>}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      ) : null}

      {/* ───────────── TRANSFERS ───────────── */}
      {tab === 'transfers' ? (
        <div className="space-y-4">
          <div className="flex justify-end">{canAdjust ? <Button onClick={openTransfer}><ArrowLeftRight className="h-4 w-4" /> New transfer</Button> : null}</div>
          {transfersQ.isLoading ? <LoadingBlock label="Loading transfers…" /> : transfersQ.error ? <ErrorBlock error={transfersQ.error} onRetry={() => transfersQ.refetch()} /> : (transfersQ.data ?? []).length === 0 ? <Card><EmptyState icon={Truck} title="No stock transfers" hint="Transfers move stock between outlets. Stock leaves the source when shipped and enters the destination when received." /></Card> : (
            <div className="space-y-3">
              {(transfersQ.data ?? []).map((t) => {
                const outbound = t.fromOutletId === outletId;
                return (
                  <Card key={t.id} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2"><span className="font-bold text-slate-900">{t.transferNumber}</span><StatusBadge status={t.status} /></div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                          <span>{t.fromOutlet?.name} · {t.fromLocation.name}</span><ArrowRight className="h-3.5 w-3.5 text-slate-400" /><span>{t.toOutlet?.name} · {t.toLocation.name}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">Created {fmtDateTime(t.createdAt)}{t.notes ? ` · ${t.notes}` : ''}</div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {t.status === 'DRAFT' && outbound && canAdjust ? <Button size="sm" loading={busy === `tr-ship-${t.id}`} onClick={() => run(`tr-ship-${t.id}`, () => api.post(`/inventory/transfers/${t.id}/ship`, {}), `${t.transferNumber} shipped`)}><Truck className="h-3.5 w-3.5" /> Ship</Button> : null}
                        {t.status === 'DRAFT' && canAdjust ? <Button size="sm" variant="ghost" loading={busy === `tr-cancel-${t.id}`} onClick={() => { if (window.confirm(`Cancel transfer ${t.transferNumber}?`)) void run(`tr-cancel-${t.id}`, () => api.post(`/inventory/transfers/${t.id}/cancel`, {}), 'Transfer cancelled'); }}><Trash2 className="h-3.5 w-3.5" /> Cancel</Button> : null}
                        {t.status === 'IN_TRANSIT' && !outbound && canAdjust ? <Button size="sm" variant="success" loading={busy === `tr-recv-${t.id}`} onClick={() => run(`tr-recv-${t.id}`, () => api.post(`/inventory/transfers/${t.id}/receive`, {}), `${t.transferNumber} received into stock`)}>Receive</Button> : null}
                        {t.status === 'IN_TRANSIT' && outbound ? <Badge tone="amber">In transit to {t.toOutlet?.code}</Badge> : null}
                      </div>
                    </div>
                    <ul className="mt-3 flex flex-wrap gap-1.5">
                      {t.lines.map((l) => <li key={l.id} className="rounded-lg bg-slate-50 px-2.5 py-1 text-xs text-slate-700 ring-1 ring-slate-200">{l.itemName} · <b>{qty(l.quantity)} {l.unit}</b></li>)}
                    </ul>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* ───────────── COUNTS ───────────── */}
      {tab === 'counts' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">Counts snapshot system quantities per location. Submitted variances are posted as ledger adjustments only after a second approver approves.</p>
            {canCount ? <Button onClick={() => { setCountForm({ locationId: baseLoc?.id ?? '', notes: '' }); setCountError(null); setCountOpen(true); }}><ClipboardCheck className="h-4 w-4" /> Start count</Button> : null}
          </div>
          <Card>
            {countsQ.isLoading ? <LoadingBlock label="Loading counts…" /> : countsQ.error ? <ErrorBlock error={countsQ.error} onRetry={() => countsQ.refetch()} /> : (countsQ.data ?? []).length === 0 ? <EmptyState icon={ClipboardCheck} title="No stock counts yet" hint="Start a count for a store location to reconcile physical stock against the ledger." /> : (
              <Table colSpan={6} head={<tr><Th>Started</Th><Th>Location</Th><Th className="text-right">Lines</Th><Th>Status</Th><Th>Notes</Th><Th className="text-right">Actions</Th></tr>}>
                {(countsQ.data ?? []).map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/60">
                    <Td className="text-xs text-slate-500">{fmtDateTime(c.createdAt)}</Td>
                    <Td className="font-medium text-slate-800">{c.location.name} <span className="text-xs text-slate-400">({c.location.code})</span></Td>
                    <Td className="text-right tabular-nums">{c._count?.lines ?? '—'}</Td>
                    <Td><StatusBadge status={c.status} /></Td>
                    <Td className="max-w-[220px] truncate text-xs text-slate-500">{c.notes ?? '—'}</Td>
                    <Td className="text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => { setCounted({}); setCountId(c.id); }}><Eye className="h-3.5 w-3.5" /> Open</Button>
                        {c.status === 'SUBMITTED' && canApprove ? <Button size="sm" variant="success" loading={busy === `count-approve-${c.id}`} onClick={() => approveCount(c.id)}>Approve</Button> : null}
                      </div>
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      ) : null}

      {/* ───────────── MOVEMENTS ───────────── */}
      {tab === 'movements' ? (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
            <Select value={mvType} onChange={(e) => setMvType(e.target.value)} className="w-auto min-w-[190px]">
              <option value="">All movement types</option>
              {MOVEMENT_TYPES.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}
            </Select>
            <span className="ml-auto text-[11px] text-slate-400">Ledger never overwrites history — corrections are posted as reversals. Showing latest 100.</span>
          </div>
          {movesQ.isLoading ? <LoadingBlock label="Loading stock ledger…" /> : movesQ.error ? <ErrorBlock error={movesQ.error} onRetry={() => movesQ.refetch()} /> : (movesQ.data?.data ?? []).length === 0 ? <EmptyState title="No stock movements" /> : (
            <Table colSpan={7} head={<tr><Th>When</Th><Th>Item</Th><Th>Location</Th><Th>Type</Th><Th className="text-right">Qty</Th><Th className="text-right">On hand after</Th><Th>Source / reason</Th></tr>}>
              {(movesQ.data?.data ?? []).map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/60">
                  <Td className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(m.createdAt)}</Td>
                  <Td><div className="font-medium text-slate-800">{m.itemName}</div><div className="text-[11px] text-slate-400">{m.itemSku}</div></Td>
                  <Td className="text-xs text-slate-600">{m.locationName}</Td>
                  <Td><StatusBadge status={m.movementType} /></Td>
                  <Td className={`text-right font-semibold tabular-nums ${m.quantity < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{m.quantity > 0 ? '+' : ''}{num(m.quantity, 3)} <span className="text-[11px] font-normal text-slate-400">{m.unit}</span></Td>
                  <Td className="text-right tabular-nums">{num(m.onHandAfter, 3)}</Td>
                  <Td className="max-w-[240px] text-xs text-slate-500"><div className="truncate">{m.referenceNo ?? titleCase(m.sourceType)}</div>{m.reason ? <div className="truncate text-[11px] text-slate-400">{m.reason}</div> : null}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      ) : null}

      {/* ───────────── SETUP ───────────── */}
      {tab === 'setup' ? (
        <div className="space-y-5">
          <Card>
            <CardHeader title={`Inventory items (${items.length})`} subtitle="Raw materials, ingredients and supplies used in recipes and stock." actions={canManage ? <Button size="sm" onClick={() => openItem()}><Plus className="h-3.5 w-3.5" /> Add item</Button> : undefined} />
            {itemsQ.isLoading ? <LoadingBlock label="Loading items…" /> : itemsQ.error ? <ErrorBlock error={itemsQ.error} onRetry={() => itemsQ.refetch()} /> : (
              <div className="max-h-[460px] overflow-y-auto">
                <Table colSpan={7} head={<tr><Th>Item</Th><Th>Category</Th><Th>Base unit</Th><Th className="text-right">Cost / base unit</Th><Th className="text-right">Reorder level</Th><Th>Status</Th><Th className="text-right">Actions</Th></tr>}>
                  {items.map((it) => (
                    <tr key={it.id} className="hover:bg-slate-50/60">
                      <Td><div className="font-semibold text-slate-900">{it.name}</div><div className="text-[11px] text-slate-400">{it.sku}</div></Td>
                      <Td className="text-xs text-slate-600">{it.category?.name ?? '—'}</Td>
                      <Td className="text-xs text-slate-600">{it.baseUnit?.name} <span className="text-slate-400">({it.baseUnit?.code})</span></Td>
                      <Td className="text-right tabular-nums">{inr(it.costPerBaseUnit)}</Td>
                      <Td className="text-right tabular-nums">{qty(it.reorderLevel)}</Td>
                      <Td><Badge tone={it.isActive ? 'green' : 'slate'}>{it.isActive ? 'Active' : 'Inactive'}</Badge></Td>
                      <Td className="text-right">{canManage ? <Button size="sm" variant="outline" onClick={() => openItem(it)}>Edit</Button> : null}</Td>
                    </tr>
                  ))}
                </Table>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title={`Stock locations · ${outlet?.name ?? ''}`} subtitle="Locations belong to the selected outlet and hold stock balances." actions={canManage ? <Button size="sm" onClick={() => { setLocForm({ name: '', code: '', type: 'MAIN_STORE', isActive: true }); setLocError(null); setLocOpen(true); }}><Plus className="h-3.5 w-3.5" /> Add location</Button> : undefined} />
            <Table colSpan={4} empty={locations.length === 0} head={<tr><Th>Name</Th><Th>Code</Th><Th>Type</Th><Th>Status</Th></tr>}>
              {locations.map((l) => <tr key={l.id}><Td className="font-semibold text-slate-900">{l.name}</Td><Td><code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">{l.code}</code></Td><Td className="text-xs text-slate-600">{titleCase(l.type)}</Td><Td><Badge tone={l.isActive ? 'green' : 'slate'}>{l.isActive ? 'Active' : 'Inactive'}</Badge></Td></tr>)}
            </Table>
          </Card>

          <Card>
            <CardHeader title="Units of measure" subtitle="Weights and volumes are converted to each item's base unit for recipes and deductions." />
            <div className="flex flex-wrap gap-2 p-4">
              {uoms.map((u) => <span key={u.id} className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 ring-1 ring-slate-200"><b>{u.code}</b> · {u.name} <span className="text-slate-400">({u.kind.toLowerCase()}, ×{u.factorToBase})</span></span>)}
            </div>
          </Card>
        </div>
      ) : null}

      {/* ═════════ Modals ═════════ */}

      <Modal open={adjOpen} onClose={() => setAdjOpen(false)} title="Stock adjustment" description="Use for corrections and spoilage not covered by wastage. Large-value adjustments route to an approver." footer={<><Button variant="outline" onClick={() => setAdjOpen(false)}>Cancel</Button><Button onClick={submitAdj} loading={busy === 'adj'}>Record adjustment</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={adjError} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Location" required><Select value={adjForm.locationId} onChange={(e) => setAdjForm({ ...adjForm, locationId: e.target.value })}><option value="">Select…</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}</Select></Field>
            <Field label="Direction" required><Select value={adjForm.direction} onChange={(e) => setAdjForm({ ...adjForm, direction: e.target.value })}><option value="OUT">Decrease stock (−)</option><option value="IN">Increase stock (+)</option></Select></Field>
          </div>
          <Field label="Item" required><Select value={adjForm.inventoryItemId} onChange={(e) => setAdjForm({ ...adjForm, inventoryItemId: e.target.value })}><option value="">Select item…</option>{items.filter((i) => i.isActive).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.baseUnit?.code})</option>)}</Select></Field>
          <div className="grid grid-cols-[140px_1fr] gap-3">
            <Field label="Quantity" required><Input type="number" min={0} step="0.001" value={adjForm.quantity} onChange={(e) => setAdjForm({ ...adjForm, quantity: e.target.value })} /></Field>
            <Field label="Reason" required><Input value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} placeholder="e.g. Physical count correction" /></Field>
          </div>
          <p className="text-[11px] text-slate-400">Adjustments at or above the outlet threshold ({inr(5000)} default) stay PENDING until a different user with adjustment approval rights decides them.</p>
        </div>
      </Modal>

      <Modal open={manOpen} onClose={() => setManOpen(false)} title="Record wastage / manual issue" description="Wastage and staff issues deduct stock immediately and always require a reason." footer={<><Button variant="outline" onClick={() => setManOpen(false)}>Cancel</Button><Button onClick={submitMan} loading={busy === 'man'}>Post movement</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={manError} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Location" required><Select value={manForm.locationId} onChange={(e) => setManForm({ ...manForm, locationId: e.target.value })}><option value="">Select…</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}</Select></Field>
            <Field label="Type" required><Select value={manForm.movementType} onChange={(e) => setManForm({ ...manForm, movementType: e.target.value })}><option value="WASTAGE">Wastage</option><option value="MANUAL_ISSUE">Manual issue</option></Select></Field>
          </div>
          <Field label="Item" required><Select value={manForm.inventoryItemId} onChange={(e) => setManForm({ ...manForm, inventoryItemId: e.target.value })}><option value="">Select item…</option>{items.filter((i) => i.isActive).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.baseUnit?.code})</option>)}</Select></Field>
          <div className="grid grid-cols-[140px_1fr] gap-3">
            <Field label="Quantity" required><Input type="number" min={0} step="0.001" value={manForm.quantity} onChange={(e) => setManForm({ ...manForm, quantity: e.target.value })} /></Field>
            <Field label="Reason" required><Input value={manForm.reason} onChange={(e) => setManForm({ ...manForm, reason: e.target.value })} placeholder="e.g. Spoiled in walk-in fridge" /></Field>
          </div>
          <Field label="Notes"><Textarea rows={2} value={manForm.notes} onChange={(e) => setManForm({ ...manForm, notes: e.target.value })} /></Field>
        </div>
      </Modal>

      <Modal open={trOpen} onClose={() => setTrOpen(false)} title="New stock transfer" description="Stock leaves the source location when shipped and enters the destination upon receipt." wide footer={<><Button variant="outline" onClick={() => setTrOpen(false)}>Cancel</Button><Button onClick={submitTransfer} loading={busy === 'tr'}>Create transfer</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={trError} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="From location" required><Select value={trForm.fromLocationId} onChange={(e) => setTrForm({ ...trForm, fromLocationId: e.target.value })}><option value="">Select…</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}</Select></Field>
            <Field label="To outlet" required><Select value={trForm.toOutletId} onChange={(e) => setTrForm({ ...trForm, toOutletId: e.target.value, toLocationId: '' })}><option value="">Select…</option>{otherOutlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
            <Field label="To location" required><Select value={trForm.toLocationId} onChange={(e) => setTrForm({ ...trForm, toLocationId: e.target.value })}><option value="">{toLocs.length === 0 ? 'No locations at destination' : 'Select…'}</option>{toLocs.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}</Select></Field>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between"><span className="text-xs font-medium text-slate-600">Items</span><Button size="sm" variant="outline" onClick={() => setTrForm((f) => ({ ...f, lines: [...f.lines, { inventoryItemId: '', quantity: '' }] }))}><Plus className="h-3.5 w-3.5" /> Add line</Button></div>
            <div className="space-y-2">
              {trForm.lines.map((ln, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_130px_36px] gap-2">
                  <Select value={ln.inventoryItemId} onChange={(e) => setTrForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, inventoryItemId: e.target.value } : x)) }))}><option value="">Select item…</option>{items.filter((i) => i.isActive).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.baseUnit?.code})</option>)}</Select>
                  <Input type="number" min={0} step="0.001" placeholder="Qty" value={ln.quantity} onChange={(e) => setTrForm((f) => ({ ...f, lines: f.lines.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)) }))} />
                  <Button variant="ghost" size="icon" className="text-rose-500 hover:bg-rose-50" disabled={trForm.lines.length <= 1} onClick={() => setTrForm((f) => ({ ...f, lines: f.lines.filter((_, i) => i !== idx) }))} aria-label="Remove line"><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
            </div>
          </div>
          <Field label="Notes"><Input value={trForm.notes} onChange={(e) => setTrForm({ ...trForm, notes: e.target.value })} placeholder="Optional" /></Field>
        </div>
      </Modal>

      <Modal open={locOpen} onClose={() => setLocOpen(false)} title="Add stock location" description={outlet ? `Location for ${outlet.name}` : undefined} footer={<><Button variant="outline" onClick={() => setLocOpen(false)}>Cancel</Button><Button onClick={submitLoc} loading={busy === 'loc'}>Add location</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={locError} />
          <div className="grid grid-cols-[1fr_140px] gap-3">
            <Field label="Name" required><Input value={locForm.name} onChange={(e) => setLocForm({ ...locForm, name: e.target.value })} placeholder="e.g. Bar Store" /></Field>
            <Field label="Code" required><Input value={locForm.code} onChange={(e) => setLocForm({ ...locForm, code: e.target.value.toUpperCase() })} placeholder="BAR" /></Field>
          </div>
          <Field label="Type"><Select value={locForm.type} onChange={(e) => setLocForm({ ...locForm, type: e.target.value })}>{LOCATION_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
        </div>
      </Modal>

      <Modal open={itemOpen} onClose={() => setItemOpen(false)} title={editItemId ? 'Edit inventory item' : 'Add inventory item'} wide footer={<><Button variant="outline" onClick={() => setItemOpen(false)}>Cancel</Button><Button onClick={submitItem} loading={busy === 'item'}>{editItemId ? 'Save changes' : 'Create item'}</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={itemError} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Name" required><Input value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} placeholder="e.g. Basmati Rice" /></Field>
            <Field label="SKU" required><Input value={itemForm.sku} onChange={(e) => setItemForm({ ...itemForm, sku: e.target.value.toUpperCase() })} placeholder="ING-030" /></Field>
            <Field label="Category"><Select value={itemForm.categoryId} onChange={(e) => setItemForm({ ...itemForm, categoryId: e.target.value })}><option value="">Uncategorised</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Base unit (stock & recipes)" required><Select value={itemForm.baseUnitId} onChange={(e) => setItemForm({ ...itemForm, baseUnitId: e.target.value })}><option value="">Select…</option>{uoms.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.code})</option>)}</Select></Field>
            <Field label="Purchase unit"><Select value={itemForm.purchaseUnitId} onChange={(e) => setItemForm({ ...itemForm, purchaseUnitId: e.target.value })}><option value="">Same as base unit</option>{uoms.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.code})</option>)}</Select></Field>
            <Field label="Cost per base unit (₹)" required><Input type="number" min={0} step="0.0001" value={itemForm.costPerBaseUnit} onChange={(e) => setItemForm({ ...itemForm, costPerBaseUnit: e.target.value })} /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Reorder level"><Input type="number" min={0} step="0.01" value={itemForm.reorderLevel} onChange={(e) => setItemForm({ ...itemForm, reorderLevel: e.target.value })} /></Field>
            <Field label="Reorder qty"><Input type="number" min={0} step="0.01" value={itemForm.reorderQty} onChange={(e) => setItemForm({ ...itemForm, reorderQty: e.target.value })} /></Field>
            <Field label="Storage type"><Input value={itemForm.storageType} onChange={(e) => setItemForm({ ...itemForm, storageType: e.target.value })} placeholder="Dry / Chiller" /></Field>
            <label className="flex cursor-pointer items-center gap-2 self-end pb-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={itemForm.isActive} onChange={(e) => setItemForm({ ...itemForm, isActive: e.target.checked })} className="h-4 w-4 accent-orange-600" /> Active</label>
          </div>
        </div>
      </Modal>

      <Modal open={countOpen} onClose={() => setCountOpen(false)} title="Start stock count" description="A count sheet is generated with the current system quantity for every stocked item at the chosen location." footer={<><Button variant="outline" onClick={() => setCountOpen(false)}>Cancel</Button><Button onClick={startCount} loading={busy === 'count'}>Create count sheet</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={countError} />
          <Field label="Location" required><Select value={countForm.locationId} onChange={(e) => setCountForm({ ...countForm, locationId: e.target.value })}><option value="">Select…</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}</Select></Field>
          <Field label="Notes"><Input value={countForm.notes} onChange={(e) => setCountForm({ ...countForm, notes: e.target.value })} placeholder="e.g. Month-end count" /></Field>
        </div>
      </Modal>

      <Modal open={!!countId} onClose={() => setCountId(null)} title={countDetailQ.data ? `Stock count · ${countDetailQ.data.location.name}` : 'Stock count'} description="Enter counted quantities in base units. Leave blank to skip an item." wide footer={
        countDetailQ.data?.status === 'DRAFT' && canCount ? (
          <><Button variant="outline" onClick={() => setCountId(null)}>Close</Button><Button onClick={submitCount} loading={busy === 'count-submit'}>Submit for approval</Button></>
        ) : countDetailQ.data?.status === 'SUBMITTED' && canApprove ? (
          <><Button variant="outline" onClick={() => setCountId(null)}>Close</Button><Button variant="success" onClick={() => approveCount(countId!)} loading={busy === `count-approve-${countId}`}>Approve & post variances</Button></>
        ) : <Button variant="outline" onClick={() => setCountId(null)}>Close</Button>
      }>
        {countDetailQ.isLoading || !countDetailQ.data ? <LoadingBlock label="Loading count sheet…" /> : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500"><StatusBadge status={countDetailQ.data.status} /><span>Started {fmtDateTime(countDetailQ.data.createdAt)}</span>{countDetailQ.data.notes ? <span>· {countDetailQ.data.notes}</span> : null}</div>
            <div className="max-h-[420px] overflow-y-auto rounded-lg border border-slate-200">
              <Table colSpan={5} head={<tr><Th>Item</Th><Th className="text-right">System</Th><Th className="text-right">Counted</Th><Th className="text-right">Variance</Th><Th>Unit</Th></tr>}>
                {countDetailQ.data.lines.map((l) => {
                  const isDraft = countDetailQ.data!.status === 'DRAFT';
                  const raw = counted[l.inventoryItemId];
                  const live = raw !== undefined && raw !== '' ? Number(raw) - l.systemQty : l.variance;
                  return (
                    <tr key={l.id}>
                      <Td><div className="font-medium text-slate-800">{l.itemName}</div><div className="text-[11px] text-slate-400">{l.itemSku}</div></Td>
                      <Td className="text-right tabular-nums">{qty(l.systemQty)}</Td>
                      <Td className="text-right">
                        {isDraft && canCount ? <Input type="number" min={0} step="0.001" value={raw ?? ''} onChange={(e) => setCounted((p) => ({ ...p, [l.inventoryItemId]: e.target.value }))} className="ml-auto h-8 w-28 text-right" placeholder={l.countedQty !== null ? String(l.countedQty) : '—'} /> : <span className="tabular-nums">{l.countedQty !== null ? qty(l.countedQty) : '—'}</span>}
                      </Td>
                      <Td className={`text-right font-semibold tabular-nums ${live === null || live === undefined || live === 0 ? 'text-slate-400' : live > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{live === null || live === undefined ? '—' : `${live > 0 ? '+' : ''}${num(live, 3)}`}</Td>
                      <Td className="text-xs text-slate-500">{l.unit}</Td>
                    </tr>
                  );
                })}
              </Table>
            </div>
            <p className="text-[11px] text-slate-400">Variance = counted − system. Approval posts ADJUSTMENT_IN / ADJUSTMENT_OUT movements for non-zero variances. The submitter cannot approve their own count.</p>
          </div>
        )}
      </Modal>
      <BillScanModal open={scanOpen} onClose={() => setScanOpen(false)} onSuccess={() => { void invalidate(); }} />
    </div>
  );
}

function Kpi({ label, value, tone, icon: Icon }: { label: string; value: string; tone: string; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <Card className="px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-500">{Icon ? <Icon className="h-3.5 w-3.5" /> : null}{label}</div>
      <div className={`mt-0.5 text-xl font-bold tabular-nums ${tone}`}>{value}</div>
    </Card>
  );
}
