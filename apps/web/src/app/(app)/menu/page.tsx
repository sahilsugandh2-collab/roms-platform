'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ChefHat, Flame, Pencil, Plus, RefreshCw, Search, Settings2, Trash2, UtensilsCrossed } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, inr, titleCase } from '@/lib/format';
import {
  AccessDenied, Badge, Button, Card, CardHeader, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader, Select, Table, Tabs, Td, Textarea, Th,
} from '@/components/ui';

interface Category { id: string; name: string; description?: string | null; sortOrder: number; isActive: boolean; _count?: { items: number } }
interface ModifierOption { id?: string; name: string; priceDelta: number; isActive: boolean; sortOrder?: number }
interface ModifierGroup { id: string; name: string; minSelect: number; maxSelect: number; isRequired: boolean; sortOrder: number; options: ModifierOption[]; _count?: { menuItems: number } }
interface OutletSetting { outletId: string; price: number | null; taxRate: number | null; isAvailable: boolean; isQrEnabled: boolean }
interface MenuItem {
  id: string; categoryId: string; name: string; description?: string | null; sku?: string | null; basePrice: number; taxRate: number; isVeg: boolean; isActive: boolean; prepMinutes: number;
  category?: { id: string; name: string }; modifierGroups?: ModifierGroup[]; modifierGroupIds?: string[]; outletSettings?: OutletSetting[];
}
interface Station { id: string; outletId: string; name: string; code: string; description?: string | null; isActive: boolean; sortOrder: number; outlet?: { id: string; name: string; code: string }; _count?: { routes: number; employees: number } }

type TabId = 'items' | 'categories' | 'modifiers' | 'stations';

const emptyItem = { categoryId: '', name: '', description: '', sku: '', basePrice: '', taxRate: '5', prepMinutes: '10', isVeg: true, isActive: true, modifierGroupIds: [] as string[] };

export default function MenuPage() {
  const qc = useQueryClient();
  const { can, outletId, outlet, me } = useAuth();
  const canRead = can('menu:read');
  const canManage = can('menu:manage');
  const [tab, setTab] = useState<TabId>('items');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  // Item modal
  const [itemModal, setItemModal] = useState<'create' | 'edit' | null>(null);
  const [editItemId, setEditItemId] = useState<string | null>(null);
  const [itemForm, setItemForm] = useState(emptyItem);
  const [itemError, setItemError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  // Outlet setting modal
  const [outletItem, setOutletItem] = useState<MenuItem | null>(null);
  const [osForm, setOsForm] = useState({ price: '', taxRate: '', isAvailable: true, isQrEnabled: true });
  const [osError, setOsError] = useState<unknown>(null);
  // Category modal
  const [catModal, setCatModal] = useState<'create' | 'edit' | null>(null);
  const [catForm, setCatForm] = useState({ id: '', name: '', description: '', sortOrder: '0', isActive: true });
  const [catError, setCatError] = useState<unknown>(null);
  // Modifier modal
  const [modModal, setModModal] = useState<'create' | 'edit' | null>(null);
  const [modForm, setModForm] = useState({ id: '', name: '', minSelect: '0', maxSelect: '1', isRequired: false, sortOrder: '0', options: [{ name: '', priceDelta: '0' }] });
  const [modError, setModError] = useState<unknown>(null);
  // Station modal
  const [stModal, setStModal] = useState<'create' | 'edit' | null>(null);
  const [stForm, setStForm] = useState({ id: '', name: '', code: '', description: '', isActive: true, sortOrder: '0' });
  const [stError, setStError] = useState<unknown>(null);

  const { data: categories = [] } = useQuery({ queryKey: ['menu-categories'], queryFn: () => api.get<Category[]>('/menu/categories'), enabled: canRead });
  const { data: items = [], isLoading: itemsLoading, error: itemsError, refetch: refetchItems, isFetching } = useQuery({ queryKey: ['menu-items'], queryFn: () => api.get<MenuItem[]>('/menu/items'), enabled: canRead });
  const { data: modifierGroups = [] } = useQuery({ queryKey: ['menu-modifiers'], queryFn: () => api.get<ModifierGroup[]>('/menu/modifier-groups'), enabled: canRead && (tab === 'modifiers' || itemModal !== null) });
  const { data: stations = [], refetch: refetchStations } = useQuery({
    queryKey: ['menu-stations', outletId],
    queryFn: () => api.get<Station[]>(`/menu/stations${qs({ outletId: outletId ?? undefined, includeInactive: 'true' })}`),
    enabled: canRead && !!outletId && tab === 'stations',
  });
  const { data: routes = {}, refetch: refetchRoutes } = useQuery({
    queryKey: ['menu-routes', outletId],
    queryFn: () => api.get<Record<string, string[]>>(`/menu/station-routes${qs({ outletId })}`),
    enabled: canRead && !!outletId && tab === 'stations',
  });

  useEffect(() => {
    if (itemModal) {
      void qc.prefetchQuery({ queryKey: ['menu-modifiers'], queryFn: () => api.get<ModifierGroup[]>('/menu/modifier-groups') });
    }
  }, [itemModal, qc]);

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['menu-categories'] }),
      qc.invalidateQueries({ queryKey: ['menu-items'] }),
      qc.invalidateQueries({ queryKey: ['menu-modifiers'] }),
      qc.invalidateQueries({ queryKey: ['menu-stations'] }),
      qc.invalidateQueries({ queryKey: ['menu-routes'] }),
      qc.invalidateQueries({ queryKey: ['pos-items'] }),
      qc.invalidateQueries({ queryKey: ['pos-categories'] }),
    ]);
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((i) => (catFilter ? i.categoryId === catFilter : true))
      .filter((i) => (q ? i.name.toLowerCase().includes(q) || (i.sku ?? '').toLowerCase().includes(q) : true));
  }, [items, search, catFilter]);

  const sortedCats = useMemo(() => [...categories].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)), [categories]);

  if (!canRead) return <AccessDenied permission="menu:read" />;

  const outletItems = items.filter((i) => i.outletSettings?.some((s) => s.outletId === outletId));
  const outletName = (id: string) => me?.outlets.find((o) => o.id === id)?.name ?? 'Other outlet';

  /* ───────── item handlers ───────── */
  const openCreateItem = () => {
    setItemForm({ ...emptyItem, categoryId: sortedCats[0]?.id ?? '' });
    setItemError(null);
    setEditItemId(null);
    setItemModal('create');
  };
  const openEditItem = (it: MenuItem) => {
    setItemForm({
      categoryId: it.categoryId, name: it.name, description: it.description ?? '', sku: it.sku ?? '', basePrice: String(it.basePrice), taxRate: String(it.taxRate),
      prepMinutes: String(it.prepMinutes ?? 10), isVeg: it.isVeg, isActive: it.isActive, modifierGroupIds: it.modifierGroupIds ?? (it.modifierGroups ?? []).map((g) => g.id),
    });
    setItemError(null);
    setEditItemId(it.id);
    setItemModal('edit');
  };
  const submitItem = async () => {
    setItemError(null);
    if (!itemForm.name.trim()) { setItemError(new Error('Item name is required.')); return; }
    if (!itemForm.categoryId) { setItemError(new Error('Choose a category.')); return; }
    if (itemForm.basePrice === '' || Number(itemForm.basePrice) < 0) { setItemError(new Error('Enter a valid base price.')); return; }
    setSaving(true);
    try {
      const payload = {
        categoryId: itemForm.categoryId, name: itemForm.name.trim(), description: itemForm.description.trim() || null, sku: itemForm.sku.trim() || null,
        basePrice: Number(itemForm.basePrice), taxRate: Number(itemForm.taxRate || 0), prepMinutes: Number(itemForm.prepMinutes || 10),
        isVeg: itemForm.isVeg, isActive: itemForm.isActive, modifierGroupIds: itemForm.modifierGroupIds,
      };
      if (itemModal === 'edit' && editItemId) {
        await api.patch(`/menu/items/${editItemId}`, payload);
        toast.success('Menu item updated');
      } else {
        await api.post('/menu/items', payload);
        toast.success('Menu item created');
      }
      setItemModal(null);
      await invalidate();
    } catch (e) {
      setItemError(e);
    } finally {
      setSaving(false);
    }
  };
  const deleteItem = async (it: MenuItem) => {
    if (!window.confirm(`Delete “${it.name}”? Items used in past orders cannot be deleted — deactivate them instead.`)) return;
    setBusy(`del-item-${it.id}`);
    try {
      await api.del(`/menu/items/${it.id}`);
      toast.success('Menu item deleted');
      await invalidate();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const openOutletSetting = (it: MenuItem) => {
    const os = it.outletSettings?.find((s) => s.outletId === outletId);
    setOsForm({
      price: os?.price !== null && os?.price !== undefined ? String(os.price) : '',
      taxRate: os?.taxRate !== null && os?.taxRate !== undefined ? String(os.taxRate) : '',
      isAvailable: os?.isAvailable ?? true,
      isQrEnabled: os?.isQrEnabled ?? true,
    });
    setOsError(null);
    setOutletItem(it);
  };
  const submitOutletSetting = async () => {
    if (!outletItem || !outletId) return;
    setOsError(null);
    setSaving(true);
    try {
      await api.post(`/menu/items/${outletItem.id}/outlet-settings`, {
        outletId,
        price: osForm.price === '' ? null : Number(osForm.price),
        taxRate: osForm.taxRate === '' ? null : Number(osForm.taxRate),
        isAvailable: osForm.isAvailable,
        isQrEnabled: osForm.isQrEnabled,
      });
      toast.success('Outlet availability updated');
      setOutletItem(null);
      await invalidate();
    } catch (e) {
      setOsError(e);
    } finally {
      setSaving(false);
    }
  };

  /* ───────── category handlers ───────── */
  const openCreateCat = () => { setCatForm({ id: '', name: '', description: '', sortOrder: String(categories.length), isActive: true }); setCatError(null); setCatModal('create'); };
  const openEditCat = (c: Category) => { setCatForm({ id: c.id, name: c.name, description: c.description ?? '', sortOrder: String(c.sortOrder), isActive: c.isActive }); setCatError(null); setCatModal('edit'); };
  const submitCat = async () => {
    setCatError(null);
    if (!catForm.name.trim()) { setCatError(new Error('Category name is required.')); return; }
    setSaving(true);
    try {
      const payload = { name: catForm.name.trim(), description: catForm.description.trim() || null, sortOrder: Number(catForm.sortOrder) || 0, isActive: catForm.isActive };
      if (catModal === 'edit') await api.patch(`/menu/categories/${catForm.id}`, payload);
      else await api.post('/menu/categories', payload);
      toast.success(catModal === 'edit' ? 'Category updated' : 'Category created');
      setCatModal(null);
      await invalidate();
    } catch (e) {
      setCatError(e);
    } finally {
      setSaving(false);
    }
  };
  const deleteCat = async (c: Category) => {
    if (!window.confirm(`Delete category “${c.name}”?`)) return;
    setBusy(`del-cat-${c.id}`);
    try {
      await api.del(`/menu/categories/${c.id}`);
      toast.success('Category deleted');
      await invalidate();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ───────── modifier handlers ───────── */
  const openCreateMod = () => { setModForm({ id: '', name: '', minSelect: '0', maxSelect: '1', isRequired: false, sortOrder: '0', options: [{ name: '', priceDelta: '0' }] }); setModError(null); setModModal('create'); };
  const openEditMod = (g: ModifierGroup) => {
    setModForm({ id: g.id, name: g.name, minSelect: String(g.minSelect), maxSelect: String(g.maxSelect), isRequired: g.isRequired, sortOrder: String(g.sortOrder), options: g.options.map((o) => ({ name: o.name, priceDelta: String(o.priceDelta) })) });
    setModError(null);
    setModModal('edit');
  };
  const submitMod = async () => {
    setModError(null);
    if (!modForm.name.trim()) { setModError(new Error('Group name is required.')); return; }
    const opts = modForm.options.filter((o) => o.name.trim()).map((o, idx) => ({ name: o.name.trim(), priceDelta: Number(o.priceDelta) || 0, isActive: true, sortOrder: idx }));
    if (opts.length === 0) { setModError(new Error('Add at least one option.')); return; }
    if (Number(modForm.maxSelect) < Number(modForm.minSelect)) { setModError(new Error('Max selections must be at least min selections.')); return; }
    setSaving(true);
    try {
      const payload = { name: modForm.name.trim(), minSelect: Number(modForm.minSelect) || 0, maxSelect: Number(modForm.maxSelect) || 1, isRequired: modForm.isRequired, sortOrder: Number(modForm.sortOrder) || 0, options: opts };
      if (modModal === 'edit') await api.patch(`/menu/modifier-groups/${modForm.id}`, payload);
      else await api.post('/menu/modifier-groups', payload);
      toast.success(modModal === 'edit' ? 'Modifier group updated' : 'Modifier group created');
      setModModal(null);
      await invalidate();
    } catch (e) {
      setModError(e);
    } finally {
      setSaving(false);
    }
  };
  const deleteMod = async (g: ModifierGroup) => {
    if (!window.confirm(`Delete modifier group “${g.name}”?`)) return;
    setBusy(`del-mod-${g.id}`);
    try {
      await api.del(`/menu/modifier-groups/${g.id}`);
      toast.success('Modifier group deleted');
      await invalidate();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ───────── station handlers ───────── */
  const openCreateStation = () => { setStForm({ id: '', name: '', code: '', description: '', isActive: true, sortOrder: '0' }); setStError(null); setStModal('create'); };
  const openEditStation = (s: Station) => { setStForm({ id: s.id, name: s.name, code: s.code, description: s.description ?? '', isActive: s.isActive, sortOrder: String(s.sortOrder) }); setStError(null); setStModal('edit'); };
  const submitStation = async () => {
    setStError(null);
    if (!outletId) { setStError(new Error('Select an outlet first.')); return; }
    if (!stForm.name.trim() || !stForm.code.trim()) { setStError(new Error('Name and code are required.')); return; }
    setSaving(true);
    try {
      const payload = { name: stForm.name.trim(), code: stForm.code.trim(), description: stForm.description.trim() || null, isActive: stForm.isActive, sortOrder: Number(stForm.sortOrder) || 0 };
      if (stModal === 'edit') await api.patch(`/menu/stations/${stForm.id}`, payload);
      else await api.post('/menu/stations', { ...payload, outletId });
      toast.success(stModal === 'edit' ? 'Station updated' : 'Station created');
      setStModal(null);
      await invalidate();
    } catch (e) {
      setStError(e);
    } finally {
      setSaving(false);
    }
  };
  const deleteStation = async (s: Station) => {
    if (!window.confirm(`Delete station “${s.name}”?`)) return;
    setBusy(`del-st-${s.id}`);
    try {
      await api.del(`/menu/stations/${s.id}`);
      toast.success('Station deleted');
      await invalidate();
      await refetchStations();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const toggleRoute = async (item: MenuItem, stationId: string) => {
    if (!outletId) return;
    const current = routes[item.id] ?? [];
    const next = current.includes(stationId) ? current.filter((s) => s !== stationId) : [...current, stationId];
    setBusy(`route-${item.id}-${stationId}`);
    try {
      if (next.length === 0) {
        toast.error('Each routed item needs at least one station. Use the item editor to clear routing instead.');
        return;
      }
      await api.post('/menu/station-routes', { outletId, menuItemId: item.id, stationIds: next });
      await refetchRoutes();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const activeStations = stations.filter((s) => s.isActive);

  return (
    <div>
      <PageHeader
        title="Menu Management"
        subtitle={outlet ? `${outlet.name} · catalogue, pricing, modifiers and kitchen routing` : 'Catalogue and pricing'}
        actions={
          <>
            <Button variant="outline" onClick={() => { refetchItems(); refetchStations(); refetchRoutes(); }} loading={isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canManage && tab === 'items' ? <Button onClick={openCreateItem}><Plus className="h-4 w-4" /> Add item</Button> : null}
            {canManage && tab === 'categories' ? <Button onClick={openCreateCat}><Plus className="h-4 w-4" /> Add category</Button> : null}
            {canManage && tab === 'modifiers' ? <Button onClick={openCreateMod}><Plus className="h-4 w-4" /> Add modifier group</Button> : null}
            {canManage && tab === 'stations' ? <Button onClick={openCreateStation}><Plus className="h-4 w-4" /> Add station</Button> : null}
          </>
        }
      />

      {!canManage ? (
        <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">You have read-only access to the menu. Ask a manager with “menu:manage” to make changes.</div>
      ) : null}

      <div className="mb-4">
        <Tabs
          value={tab}
          onChange={(v) => setTab(v as TabId)}
          tabs={[
            { id: 'items', label: `Items (${items.length})` },
            { id: 'categories', label: `Categories (${categories.length})` },
            { id: 'modifiers', label: 'Modifier groups' },
            { id: 'stations', label: 'Stations & routing' },
          ]}
        />
      </div>

      {/* ───────────── ITEMS ───────────── */}
      {tab === 'items' ? (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search items by name or SKU…" className="pl-9" />
            </div>
            <Select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="w-auto min-w-[160px]">
              <option value="">All categories</option>
              {sortedCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </div>
          {itemsLoading ? <LoadingBlock label="Loading menu items…" /> : itemsError ? <ErrorBlock error={itemsError} onRetry={() => refetchItems()} /> : filteredItems.length === 0 ? (
            <EmptyState icon={UtensilsCrossed} title="No menu items" hint={canManage ? 'Add your first dish to start taking orders.' : 'No items match this filter.'} action={canManage ? <Button onClick={openCreateItem}><Plus className="h-4 w-4" /> Add item</Button> : undefined} />
          ) : (
            <Table
              colSpan={8}
              head={
                <tr>
                  <Th>Item</Th>
                  <Th>Category</Th>
                  <Th className="text-right">Base price</Th>
                  <Th className="text-right">Tax %</Th>
                  <Th>Modifiers</Th>
                  <Th>This outlet</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Actions</Th>
                </tr>
              }
            >
              {filteredItems.map((it) => {
                const os = it.outletSettings?.find((s) => s.outletId === outletId);
                const effPrice = os?.price !== null && os?.price !== undefined ? Number(os.price) : it.basePrice;
                return (
                  <tr key={it.id} className="hover:bg-slate-50/60">
                    <Td>
                      <div className="flex items-start gap-2">
                        <span className={`mt-1 inline-block h-3 w-3 shrink-0 rounded-sm ring-1 ${it.isVeg ? 'bg-emerald-500 ring-emerald-600' : 'bg-rose-500 ring-rose-600'}`} />
                        <div>
                          <div className="font-semibold text-slate-900">{it.name}</div>
                          <div className="text-[11px] text-slate-400">{it.sku ?? '—'} · {it.prepMinutes} min prep</div>
                        </div>
                      </div>
                    </Td>
                    <Td className="text-xs">{it.category?.name ?? sortedCats.find((c) => c.id === it.categoryId)?.name ?? '—'}</Td>
                    <Td className="text-right tabular-nums">{inr(it.basePrice)}</Td>
                    <Td className="text-right tabular-nums">{Number(it.taxRate)}%</Td>
                    <Td className="text-xs text-slate-500">{(it.modifierGroups ?? []).map((g) => g.name).join(', ') || '—'}</Td>
                    <Td>
                      {os ? (
                        <div className="flex flex-col gap-0.5">
                          <span className="text-xs font-semibold text-slate-800">{inr(effPrice)}{os.price === null ? <span className="ml-1 font-normal text-slate-400">(base)</span> : null}</span>
                          <div className="flex flex-wrap gap-1">
                            {os.isAvailable ? <Badge tone="green">Available</Badge> : <Badge tone="red">Unavailable</Badge>}
                            {os.isQrEnabled ? <Badge tone="blue">QR on</Badge> : <Badge tone="slate">QR off</Badge>}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">No outlet override</span>
                      )}
                    </Td>
                    <Td><Badge tone={it.isActive ? 'green' : 'slate'}>{it.isActive ? 'Active' : 'Inactive'}</Badge></Td>
                    <Td className="text-right">
                      {canManage ? (
                        <div className="flex justify-end gap-0.5">
                          <Button size="sm" variant="outline" onClick={() => openOutletSetting(it)} title="Outlet price & availability"><Settings2 className="h-3.5 w-3.5" /> {outlet?.code ?? 'Outlet'}</Button>
                          <Button size="icon" variant="ghost" onClick={() => openEditItem(it)} title="Edit item"><Pencil className="h-3.5 w-3.5" /></Button>
                          <Button size="icon" variant="ghost" className="text-rose-500 hover:bg-rose-50" loading={busy === `del-item-${it.id}`} onClick={() => deleteItem(it)} title="Delete item"><Trash2 className="h-3.5 w-3.5" /></Button>
                        </div>
                      ) : <span className="text-xs text-slate-300">—</span>}
                    </Td>
                  </tr>
                );
              })}
            </Table>
          )}
          <div className="border-t border-slate-100 px-4 py-2.5 text-[11px] text-slate-400">
            Showing {filteredItems.length} of {items.length} items · {outletItems.length} have outlet settings for {outlet?.name ?? 'the selected outlet'}.
          </div>
        </Card>
      ) : null}

      {/* ───────────── CATEGORIES ───────────── */}
      {tab === 'categories' ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {sortedCats.length === 0 ? <Card className="sm:col-span-2 xl:col-span-3"><EmptyState title="No categories yet" hint={canManage ? 'Create a category such as Starters, Mains or Beverages.' : undefined} /></Card> : sortedCats.map((c) => (
            <Card key={c.id} className="flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-slate-900">{c.name}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">Sort #{c.sortOrder} · {c._count?.items ?? 0} items</div>
                </div>
                <Badge tone={c.isActive ? 'green' : 'slate'}>{c.isActive ? 'Active' : 'Inactive'}</Badge>
              </div>
              {c.description ? <p className="mt-2 text-xs leading-relaxed text-slate-500">{c.description}</p> : null}
              {canManage ? (
                <div className="mt-3 flex justify-end gap-1 border-t border-slate-100 pt-3">
                  <Button size="sm" variant="outline" onClick={() => openEditCat(c)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                  <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" loading={busy === `del-cat-${c.id}`} onClick={() => deleteCat(c)}><Trash2 className="h-3.5 w-3.5" /> Delete</Button>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      ) : null}

      {/* ───────────── MODIFIERS ───────────── */}
      {tab === 'modifiers' ? (
        modifierGroups.length === 0 ? <Card><EmptyState title="No modifier groups" hint="Modifier groups let guests customise dishes — e.g. spice level or add-ons." action={canManage ? <Button onClick={openCreateMod}><Plus className="h-4 w-4" /> Add modifier group</Button> : undefined} /></Card> : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {modifierGroups.map((g) => (
              <Card key={g.id} className="flex flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">{g.name}</div>
                    <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                      <span>{g.isRequired ? 'Required' : 'Optional'}</span><span>·</span><span>min {g.minSelect}, max {g.maxSelect}</span><span>·</span><span>used on {g._count?.menuItems ?? 0} items</span>
                    </div>
                  </div>
                  <Badge tone={g.isRequired ? 'amber' : 'slate'}>{g.isRequired ? 'Required' : 'Optional'}</Badge>
                </div>
                <ul className="mt-3 space-y-1.5">
                  {g.options.map((o) => (
                    <li key={o.id ?? o.name} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                      <span className="text-slate-700">{o.name}</span>
                      <span className="font-medium tabular-nums text-slate-500">{Number(o.priceDelta) === 0 ? 'Free' : `${Number(o.priceDelta) > 0 ? '+' : '−'}${inr(Math.abs(Number(o.priceDelta)))}`}</span>
                    </li>
                  ))}
                </ul>
                {canManage ? (
                  <div className="mt-3 flex justify-end gap-1 border-t border-slate-100 pt-3">
                    <Button size="sm" variant="outline" onClick={() => openEditMod(g)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                    <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" loading={busy === `del-mod-${g.id}`} onClick={() => deleteMod(g)}><Trash2 className="h-3.5 w-3.5" /> Delete</Button>
                  </div>
                ) : null}
              </Card>
            ))}
          </div>
        )
      ) : null}

      {/* ───────────── STATIONS & ROUTING ───────────── */}
      {tab === 'stations' ? (
        <div className="space-y-5">
          <Card>
            <CardHeader title={`Kitchen stations · ${outlet?.name ?? 'Selected outlet'}`} subtitle="Stations receive kitchen tickets when orders are confirmed. Routing decides which station prepares each dish." />
            {stations.length === 0 ? <EmptyState icon={ChefHat} title="No stations for this outlet" hint={canManage ? 'Add a station like Tandoor, Main Kitchen or Beverage.' : undefined} /> : (
              <Table colSpan={5} head={<tr><Th>Station</Th><Th>Code</Th><Th>Description</Th><Th>Usage</Th><Th className="text-right">Actions</Th></tr>}>
                {stations.map((s) => (
                  <tr key={s.id}>
                    <Td><span className="font-semibold text-slate-900">{s.name}</span> {!s.isActive ? <Badge tone="slate" className="ml-1">Inactive</Badge> : null}</Td>
                    <Td><code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">{s.code}</code></Td>
                    <Td className="text-xs text-slate-500">{s.description || '—'}</Td>
                    <Td className="text-xs text-slate-500">{s._count?.routes ?? 0} routed items · {s._count?.employees ?? 0} staff</Td>
                    <Td className="text-right">
                      {canManage ? (
                        <div className="flex justify-end gap-0.5">
                          <Button size="icon" variant="ghost" onClick={() => openEditStation(s)}><Pencil className="h-3.5 w-3.5" /></Button>
                          <Button size="icon" variant="ghost" className="text-rose-500 hover:bg-rose-50" loading={busy === `del-st-${s.id}`} onClick={() => deleteStation(s)}><Trash2 className="h-3.5 w-3.5" /></Button>
                        </div>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card>
            <CardHeader title="Station routing matrix" subtitle={`Tick the stations that prepare each item at ${outlet?.name ?? 'this outlet'}. Unticked items are routed to all stations when confirmed.`} />
            {activeStations.length === 0 ? <EmptyState title="Add an active station first" /> : items.length === 0 ? <EmptyState title="No menu items" /> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <Th>Menu item</Th>
                      {activeStations.map((s) => <Th key={s.id} className="text-center">{s.name}</Th>)}
                      <Th className="text-center">Routed</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.filter((i) => i.isActive).map((it) => {
                      const cur = routes[it.id] ?? [];
                      const routed = cur.length > 0;
                      return (
                        <tr key={it.id} className={routed ? '' : 'opacity-70'}>
                          <Td>
                            <div className="flex items-center gap-2">
                              <span className={`inline-block h-2.5 w-2.5 rounded-sm ring-1 ${it.isVeg ? 'bg-emerald-500 ring-emerald-600' : 'bg-rose-500 ring-rose-600'}`} />
                              <span className="font-medium text-slate-800">{it.name}</span>
                            </div>
                          </Td>
                          {activeStations.map((s) => {
                            const checked = cur.includes(s.id);
                            return (
                              <Td key={s.id} className="text-center">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!canManage || busy === `route-${it.id}-${s.id}`}
                                  onChange={() => toggleRoute(it, s.id)}
                                  className="h-4 w-4 accent-orange-600 disabled:opacity-50"
                                  aria-label={`${it.name} at ${s.name}`}
                                />
                              </Td>
                            );
                          })}
                          <Td className="text-center text-[11px] font-medium">
                            {routed ? <span className="text-emerald-700">{cur.length} station{cur.length > 1 ? 's' : ''}</span> : <span className="text-slate-400">default: all</span>}
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* ═════════════ Modals ═════════════ */}

      {/* Item create/edit */}
      <Modal
        open={itemModal !== null}
        onClose={() => setItemModal(null)}
        title={itemModal === 'edit' ? 'Edit menu item' : 'Add menu item'}
        description="Base price and tax apply unless an outlet-specific override is set."
        wide
        footer={<><Button variant="outline" onClick={() => setItemModal(null)}>Cancel</Button><Button onClick={submitItem} loading={saving}>{itemModal === 'edit' ? 'Save changes' : 'Create item'}</Button></>}
      >
        <div className="space-y-3">
          <ErrorNote error={itemError} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required><Input value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} placeholder="e.g. Hyderabadi Chicken Biryani" /></Field>
            <Field label="Category" required>
              <Select value={itemForm.categoryId} onChange={(e) => setItemForm({ ...itemForm, categoryId: e.target.value })}>
                <option value="">Select category…</option>
                {sortedCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Description"><Textarea rows={2} value={itemForm.description} onChange={(e) => setItemForm({ ...itemForm, description: e.target.value })} maxLength={500} /></Field>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="SKU"><Input value={itemForm.sku} onChange={(e) => setItemForm({ ...itemForm, sku: e.target.value })} placeholder="MI-030" /></Field>
            <Field label="Base price (₹)" required><Input type="number" min={0} step="0.01" value={itemForm.basePrice} onChange={(e) => setItemForm({ ...itemForm, basePrice: e.target.value })} /></Field>
            <Field label="Tax rate %" required><Input type="number" min={0} max={100} step="0.01" value={itemForm.taxRate} onChange={(e) => setItemForm({ ...itemForm, taxRate: e.target.value })} /></Field>
            <Field label="Prep minutes"><Input type="number" min={0} max={240} value={itemForm.prepMinutes} onChange={(e) => setItemForm({ ...itemForm, prepMinutes: e.target.value })} /></Field>
          </div>
          <div className="flex flex-wrap gap-5">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={itemForm.isVeg} onChange={(e) => setItemForm({ ...itemForm, isVeg: e.target.checked })} className="h-4 w-4 accent-emerald-600" /> Vegetarian</label>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={itemForm.isActive} onChange={(e) => setItemForm({ ...itemForm, isActive: e.target.checked })} className="h-4 w-4 accent-orange-600" /> Active on menu</label>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-600">Modifier groups</div>
            {modifierGroups.length === 0 ? (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">No modifier groups defined yet. Create them in the “Modifier groups” tab, or use the existing ones listed here if any.</p>
            ) : (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {modifierGroups.map((g) => {
                  const on = itemForm.modifierGroupIds.includes(g.id);
                  return (
                    <label key={g.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs ${on ? 'border-orange-400 bg-orange-50 text-orange-900' : 'border-slate-200 bg-white text-slate-700'}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => setItemForm((f) => ({ ...f, modifierGroupIds: e.target.checked ? [...f.modifierGroupIds, g.id] : f.modifierGroupIds.filter((x) => x !== g.id) }))}
                        className="h-3.5 w-3.5 accent-orange-600"
                      />
                      <span className="font-medium">{g.name}</span>
                      <span className="ml-auto text-[10px] text-slate-400">{g.isRequired ? 'Required' : 'Optional'} · max {g.maxSelect}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* Outlet setting */}
      <Modal
        open={!!outletItem}
        onClose={() => setOutletItem(null)}
        title={outletItem ? `${outletItem.name} · ${outlet?.name ?? 'Outlet'}` : 'Outlet settings'}
        description="Override price/tax for this outlet and control whether the item is orderable here and shown on table QR menus."
        footer={<><Button variant="outline" onClick={() => setOutletItem(null)}>Cancel</Button><Button onClick={submitOutletSetting} loading={saving}>Save outlet settings</Button></>}
      >
        <div className="space-y-3">
          <ErrorNote error={osError} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Outlet price (₹)" hint={outletItem ? `Leave blank to use base price ${inr(outletItem.basePrice)}.` : undefined}><Input type="number" min={0} step="0.01" value={osForm.price} onChange={(e) => setOsForm({ ...osForm, price: e.target.value })} placeholder={outletItem ? String(outletItem.basePrice) : ''} /></Field>
            <Field label="Outlet tax rate %" hint={outletItem ? `Leave blank to use base rate ${outletItem.taxRate}%.` : undefined}><Input type="number" min={0} max={100} step="0.01" value={osForm.taxRate} onChange={(e) => setOsForm({ ...osForm, taxRate: e.target.value })} placeholder={outletItem ? String(outletItem.taxRate) : ''} /></Field>
          </div>
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-700"><span>Available for ordering at this outlet</span><input type="checkbox" checked={osForm.isAvailable} onChange={(e) => setOsForm({ ...osForm, isAvailable: e.target.checked })} className="h-4 w-4 accent-orange-600" /></label>
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-700"><span>Visible on table QR menu</span><input type="checkbox" checked={osForm.isQrEnabled} onChange={(e) => setOsForm({ ...osForm, isQrEnabled: e.target.checked })} className="h-4 w-4 accent-orange-600" /></label>
        </div>
      </Modal>

      {/* Category modal */}
      <Modal open={catModal !== null} onClose={() => setCatModal(null)} title={catModal === 'edit' ? 'Edit category' : 'Add category'} footer={<><Button variant="outline" onClick={() => setCatModal(null)}>Cancel</Button><Button onClick={submitCat} loading={saving}>{catModal === 'edit' ? 'Save changes' : 'Create category'}</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={catError} />
          <Field label="Name" required><Input value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} placeholder="e.g. Desserts" /></Field>
          <Field label="Description"><Textarea rows={2} value={catForm.description} onChange={(e) => setCatForm({ ...catForm, description: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Sort order"><Input type="number" min={0} value={catForm.sortOrder} onChange={(e) => setCatForm({ ...catForm, sortOrder: e.target.value })} /></Field>
            <label className="flex cursor-pointer items-center gap-2 self-end pb-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={catForm.isActive} onChange={(e) => setCatForm({ ...catForm, isActive: e.target.checked })} className="h-4 w-4 accent-orange-600" /> Active</label>
          </div>
        </div>
      </Modal>

      {/* Modifier modal */}
      <Modal open={modModal !== null} onClose={() => setModModal(null)} title={modModal === 'edit' ? 'Edit modifier group' : 'Add modifier group'} description="Options can adjust the price. Required groups must be chosen before an item can be added to an order." wide footer={<><Button variant="outline" onClick={() => setModModal(null)}>Cancel</Button><Button onClick={submitMod} loading={saving}>{modModal === 'edit' ? 'Save changes' : 'Create group'}</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={modError} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Group name" required><Input value={modForm.name} onChange={(e) => setModForm({ ...modForm, name: e.target.value })} placeholder="e.g. Spice Level" /></Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Min"><Input type="number" min={0} max={20} value={modForm.minSelect} onChange={(e) => setModForm({ ...modForm, minSelect: e.target.value })} /></Field>
              <Field label="Max"><Input type="number" min={1} max={20} value={modForm.maxSelect} onChange={(e) => setModForm({ ...modForm, maxSelect: e.target.value })} /></Field>
              <Field label="Sort"><Input type="number" min={0} value={modForm.sortOrder} onChange={(e) => setModForm({ ...modForm, sortOrder: e.target.value })} /></Field>
            </div>
          </div>
          <label className="flex w-fit cursor-pointer items-center gap-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={modForm.isRequired} onChange={(e) => setModForm({ ...modForm, isRequired: e.target.checked, minSelect: e.target.checked && Number(modForm.minSelect) < 1 ? '1' : modForm.minSelect })} className="h-4 w-4 accent-orange-600" /> Required selection</label>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">Options</span>
              <Button size="sm" variant="outline" onClick={() => setModForm((f) => ({ ...f, options: [...f.options, { name: '', priceDelta: '0' }] }))}><Plus className="h-3.5 w-3.5" /> Add option</Button>
            </div>
            <div className="space-y-2">
              {modForm.options.map((o, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_130px_36px] gap-2">
                  <Input placeholder={`Option ${idx + 1} name`} value={o.name} onChange={(e) => setModForm((f) => ({ ...f, options: f.options.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)) }))} />
                  <Input type="number" step="0.01" placeholder="Price Δ ₹" value={o.priceDelta} onChange={(e) => setModForm((f) => ({ ...f, options: f.options.map((x, i) => (i === idx ? { ...x, priceDelta: e.target.value } : x)) }))} />
                  <Button variant="ghost" size="icon" className="text-rose-500 hover:bg-rose-50" disabled={modForm.options.length <= 1} onClick={() => setModForm((f) => ({ ...f, options: f.options.filter((_, i) => i !== idx) }))} aria-label="Remove option"><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* Station modal */}
      <Modal open={stModal !== null} onClose={() => setStModal(null)} title={stModal === 'edit' ? 'Edit station' : `Add station · ${outlet?.name ?? ''}`} description="Stations are scoped to the currently selected outlet." footer={<><Button variant="outline" onClick={() => setStModal(null)}>Cancel</Button><Button onClick={submitStation} loading={saving}>{stModal === 'edit' ? 'Save changes' : 'Create station'}</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={stError} />
          <div className="grid grid-cols-[1fr_140px] gap-3">
            <Field label="Name" required><Input value={stForm.name} onChange={(e) => setStForm({ ...stForm, name: e.target.value })} placeholder="e.g. Tandoor" /></Field>
            <Field label="Code" required><Input value={stForm.code} onChange={(e) => setStForm({ ...stForm, code: e.target.value.toUpperCase() })} placeholder="TANDOOR" /></Field>
          </div>
          <Field label="Description"><Input value={stForm.description} onChange={(e) => setStForm({ ...stForm, description: e.target.value })} placeholder="What this station prepares" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Sort order"><Input type="number" min={0} value={stForm.sortOrder} onChange={(e) => setStForm({ ...stForm, sortOrder: e.target.value })} /></Field>
            <label className="flex cursor-pointer items-center gap-2 self-end pb-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={stForm.isActive} onChange={(e) => setStForm({ ...stForm, isActive: e.target.checked })} className="h-4 w-4 accent-orange-600" /> Active</label>
          </div>
        </div>
      </Modal>
    </div>
  );
}
