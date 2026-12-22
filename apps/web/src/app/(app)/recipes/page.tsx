'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BookOpen, Camera, ChefHat, Eye, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtDateTime, inr, num, qty, titleCase } from '@/lib/format';
import { BillScanModal } from '@/components/bill-scan-modal';
import {
  AccessDenied, Badge, Button, Card, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader, Select, StatusBadge, Table, Td, Textarea, Th,
} from '@/components/ui';

interface MenuItemLite { id: string; name: string; basePrice: number; isActive: boolean; category?: { id: string; name: string } | null; recipe?: { id: string } | null; _count?: { id?: number } }
interface InvItem { id: string; name: string; sku: string; costPerBaseUnit: number; isActive: boolean; baseUnit?: { code: string } | null }
interface Uom { id: string; code: string; name: string; factorToBase: number }
interface RecipeListRow { id: string; menuItemId: string; name: string; description?: string | null; isActive: boolean; menuItem: { id: string; name: string; basePrice: number; category?: { name: string } | null }; currentVersion?: { id: string; version: number; totalCost: number; costPerServing: number; yieldQty: number; _count?: { ingredients: number } } | null; _count?: { versions: number } }
interface Ingredient { id: string; inventoryItemId: string; quantityBase: number; enteredQuantity: number; wastagePercent: number; notes?: string | null; inventoryItem: { id: string; name: string; sku: string; costPerBaseUnit: number; baseUnit: { code: string } }; unit: { id: string; code: string; name: string; factorToBase: number } }
interface Version { id: string; version: number; status: string; yieldQty: number; yieldUnit?: string | null; portionSize?: string | null; instructions?: string | null; totalCost: number; costPerServing: number; effectiveFrom: string; ingredients?: Ingredient[]; _count?: { ingredients: number } }
interface RecipeDetail { id: string; menuItemId: string; name: string; description?: string | null; isActive: boolean; menuItem: { id: string; name: string; basePrice: number; category?: { name: string } | null }; currentVersion?: Version | null; versions: Version[]; computed?: { totalCost: number; costPerServing: number; requirements?: { inventoryItemId: string; quantity: number }[]; details?: { inventoryItemId: string; name: string; unit: string; quantity: number; cost: number }[] } | null }

export default function RecipesPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const canRead = can('recipes:read');
  const canManage = can('recipes:manage');
  const canBillScan = can('inventory:bill_scan') || (can('inventory:adjust') && can('recipes:manage'));
  const [scanOpen, setScanOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const { data: recipes = [], isLoading, error, refetch, isFetching } = useQuery({ queryKey: ['recipes'], queryFn: () => api.get<RecipeListRow[]>('/recipes'), enabled: canRead });
  const { data: menuItems = [] } = useQuery({ queryKey: ['menu-items'], queryFn: () => api.get<MenuItemLite[]>('/menu/items'), enabled: canRead });
  const { data: invItems = [] } = useQuery({ queryKey: ['inv-items'], queryFn: () => api.get<InvItem[]>('/inventory/items'), enabled: canRead });
  const { data: uoms = [] } = useQuery({ queryKey: ['inv-uoms'], queryFn: () => api.get<Uom[]>('/inventory/uoms'), enabled: canRead });
  const { data: detail, isLoading: detailLoading } = useQuery({ queryKey: ['recipe', detailId], queryFn: () => api.get<RecipeDetail>(`/recipes/${detailId}`), enabled: !!detailId });

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ['recipes'] });
    await qc.invalidateQueries({ queryKey: ['recipe'] });
    await qc.invalidateQueries({ queryKey: ['menu-items'] });
  };

  const [modalMode, setModalMode] = useState<'create' | 'version' | null>(null);
  const [target, setTarget] = useState<RecipeDetail | null>(null);
  const [form, setForm] = useState({ menuItemId: '', name: '', yieldQty: '1', yieldUnit: 'portion', portionSize: '', instructions: '', ingredients: [{ inventoryItemId: '', quantity: '', unitId: '', wastagePercent: '0', notes: '' }] });
  const [formError, setFormError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const recipeItemIds = useMemo(() => new Set(recipes.map((r) => r.menuItemId)), [recipes]);
  const unassignedItems = useMemo(() => menuItems.filter((m) => !recipeItemIds.has(m.id) && m.isActive), [menuItems, recipeItemIds]);

  const openCreate = () => {
    setTarget(null);
    setForm({ menuItemId: '', name: '', yieldQty: '1', yieldUnit: 'portion', portionSize: '', instructions: '', ingredients: [{ inventoryItemId: '', quantity: '', unitId: '', wastagePercent: '0', notes: '' }] });
    setFormError(null);
    setModalMode('create');
  };

  useEffect(() => {
    if (!modalMode) return;
    const active = uoms.filter((u) => Number(u.factorToBase) > 0 || u.code === 'g' || u.code === 'ml' || u.code === 'pc');
    if (active.length === 0) return;
    setForm((f) => ({ ...f, ingredients: f.ingredients.map((ing) => (ing.unitId ? ing : { ...ing, unitId: active[0].id })) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalMode, uoms.length]);

  const openVersion = (r: RecipeDetail) => {
    const v = r.currentVersion;
    setTarget(r);
    const ingRows = (v?.ingredients ?? []).map((i) => ({ inventoryItemId: i.inventoryItemId, quantity: String(i.enteredQuantity), unitId: i.unit.id, wastagePercent: String(i.wastagePercent ?? 0), notes: i.notes ?? '' }));
    setForm({
      menuItemId: r.menuItemId,
      name: r.name,
      yieldQty: String(v?.yieldQty ?? 1),
      yieldUnit: v?.yieldUnit ?? 'portion',
      portionSize: v?.portionSize ?? '',
      instructions: v?.instructions ?? '',
      ingredients: ingRows.length > 0 ? ingRows : [{ inventoryItemId: '', quantity: '', unitId: uoms.find((u) => u.code === 'g')?.id ?? uoms[0]?.id ?? '', wastagePercent: '0', notes: '' }],
    });
    setFormError(null);
    setModalMode('version');
  };

  const submit = async () => {
    setFormError(null);
    if (modalMode === 'create' && !form.menuItemId) { setFormError(new Error('Choose the menu item this recipe produces.')); return; }
    if (!form.name.trim()) { setFormError(new Error('Recipe name is required.')); return; }
    if (!(Number(form.yieldQty) > 0)) { setFormError(new Error('Yield quantity must be greater than zero.')); return; }
    const ingredients = form.ingredients.filter((i) => i.inventoryItemId && Number(i.quantity) > 0).map((i) => ({ inventoryItemId: i.inventoryItemId, subRecipeId: null, quantity: Number(i.quantity), unitId: i.unitId, wastagePercent: Number(i.wastagePercent) || 0, notes: i.notes.trim() || null }));
    if (ingredients.length === 0) { setFormError(new Error('Add at least one ingredient with a quantity.')); return; }
    if (ingredients.some((i) => !i.unitId)) { setFormError(new Error('Choose a unit for every ingredient.')); return; }
    setSaving(true);
    try {
      const payload = { menuItemId: form.menuItemId, name: form.name.trim(), yieldQty: Number(form.yieldQty), yieldUnit: form.yieldUnit.trim() || null, portionSize: form.portionSize.trim() || null, instructions: form.instructions.trim() || null, ingredients };
      const saved = modalMode === 'create'
        ? await api.post<RecipeDetail>('/recipes', payload)
        : await api.post<RecipeDetail>(`/recipes/${target!.id}/versions`, payload);
      toast.success(modalMode === 'create' ? 'Recipe created' : `Version ${saved?.currentVersion?.version ?? ''} saved — previous version retained`);
      setModalMode(null);
      await invalidate();
      if (saved?.id) setDetailId(saved.id);
    } catch (e) {
      setFormError(e);
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return recipes;
    return recipes.filter((r) => r.name.toLowerCase().includes(q) || r.menuItem?.name.toLowerCase().includes(q));
  }, [recipes, search]);

  if (!canRead) return <AccessDenied permission="recipes:read" />;

  return (
    <div>
      <PageHeader
        title="Recipes & Food Cost"
        subtitle="Bill of materials per dish. Confirmed orders reserve ingredients from these quantities and deduct them when items are marked ready."
        actions={
          <>
            <Button variant="outline" onClick={() => refetch()} loading={isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            {canBillScan ? <Button variant="secondary" onClick={() => setScanOpen(true)}><Camera className="h-4 w-4" /> Scan bill photo</Button> : null}
            {canManage ? <Button onClick={openCreate}><Plus className="h-4 w-4" /> New recipe</Button> : null}
          </>
        }
      />

      {!canManage ? <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">Read-only access. Changing recipes requires “recipes:manage” — new versions never overwrite history.</div> : null}

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search recipes or dishes…" className="pl-9" />
          </div>
          <span className="text-[11px] text-slate-400">{recipes.length} recipes · {unassignedItems.length} active dishes without a recipe</span>
        </div>
        {isLoading ? <LoadingBlock label="Loading recipes…" /> : error ? <ErrorBlock error={error} onRetry={() => refetch()} /> : filtered.length === 0 ? (
          <EmptyState icon={BookOpen} title="No recipes found" hint={canManage ? 'Create a recipe to link a dish to its ingredients and track food cost.' : 'No recipes match this search.'} action={canManage ? <Button onClick={openCreate}><Plus className="h-4 w-4" /> New recipe</Button> : undefined} />
        ) : (
          <Table colSpan={7} head={<tr><Th>Recipe</Th><Th>Menu item</Th><Th className="text-right">Version</Th><Th className="text-right">Ingredients</Th><Th className="text-right">Batch cost</Th><Th className="text-right">Cost / serving</Th><Th className="text-right">Actions</Th></tr>}>
            {filtered.map((r) => {
              const price = Number(r.menuItem?.basePrice ?? 0);
              const cost = Number(r.currentVersion?.costPerServing ?? 0);
              const margin = price > 0 ? ((price - cost) / price) * 100 : null;
              return (
                <tr key={r.id} className="cursor-pointer hover:bg-orange-50/40" onClick={() => setDetailId(r.id)}>
                  <Td>
                    <div className="flex items-center gap-2"><ChefHat className="h-4 w-4 shrink-0 text-orange-600" /><div><div className="font-semibold text-slate-900">{r.name}</div><div className="text-[11px] text-slate-400">{r._count?.versions ?? 1} version{(r._count?.versions ?? 1) === 1 ? '' : 's'}</div></div></div>
                  </Td>
                  <Td className="text-xs"><div className="font-medium text-slate-700">{r.menuItem?.name}</div><div className="text-slate-400">{r.menuItem?.category?.name ?? '—'} · {inr(price)}</div></Td>
                  <Td className="text-right"><Badge tone="slate">v{r.currentVersion?.version ?? '—'}</Badge></Td>
                  <Td className="text-right tabular-nums">{r.currentVersion?._count?.ingredients ?? '—'}</Td>
                  <Td className="text-right tabular-nums">{inr(r.currentVersion?.totalCost ?? 0)}</Td>
                  <Td className="text-right">
                    <div className="font-semibold tabular-nums text-slate-900">{inr(cost)}</div>
                    {margin !== null ? <div className={`text-[11px] font-medium ${margin >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{num(margin, 1)}% gross margin</div> : null}
                  </Td>
                  <Td className="text-right" onClick={(e) => e.stopPropagation()}>
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => setDetailId(r.id)}><Eye className="h-3.5 w-3.5" /> View</Button>
                      {canManage ? <Button size="sm" variant="ghost" onClick={async () => { const d = await api.get<RecipeDetail>(`/recipes/${r.id}`); setDetailId(r.id); openVersion(d); }}><Pencil className="h-3.5 w-3.5" /> New version</Button> : null}
                    </div>
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      {/* Recipe detail */}
      <Modal open={!!detailId} onClose={() => setDetailId(null)} title={detail ? detail.name : 'Recipe'} description={detail ? `${detail.menuItem?.name} · ${detail.menuItem?.category?.name ?? 'Uncategorised'} · menu price ${inr(detail.menuItem?.basePrice ?? 0)}` : undefined} wide footer={
        <>
          <Button variant="outline" onClick={() => setDetailId(null)}>Close</Button>
          {canManage && detail ? <Button onClick={() => openVersion(detail)}><Pencil className="h-4 w-4" /> New version</Button> : null}
        </>
      }>
        {detailLoading || !detail ? <LoadingBlock label="Loading recipe…" /> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Box label="Version" value={`v${detail.currentVersion?.version ?? '—'} (active)`} />
              <Box label="Batch cost" value={inr(detail.currentVersion?.totalCost ?? 0)} />
              <Box label="Cost / serving" value={inr(detail.currentVersion?.costPerServing ?? 0)} tone="text-orange-700" />
              <Box label="Food cost %" value={detail.menuItem?.basePrice ? `${num(((detail.currentVersion?.costPerServing ?? 0) / detail.menuItem.basePrice) * 100, 1)}%` : '—'} />
            </div>
            <div>
              <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Ingredients · yield {qty(detail.currentVersion?.yieldQty ?? 1)} {detail.currentVersion?.yieldUnit ?? 'portion'}</div>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <Table colSpan={5} head={<tr><Th>Ingredient</Th><Th className="text-right">Entered qty</Th><Th className="text-right">Base quantity</Th><Th className="text-right">Wastage %</Th><Th className="text-right">Cost</Th></tr>}>
                  {(detail.currentVersion?.ingredients ?? []).map((ing) => (
                    <tr key={ing.id}>
                      <Td><div className="font-medium text-slate-800">{ing.inventoryItem?.name}</div><div className="text-[11px] text-slate-400">{ing.inventoryItem?.sku} · {inr(ing.inventoryItem?.costPerBaseUnit ?? 0)}/{ing.inventoryItem?.baseUnit?.code}</div></Td>
                      <Td className="text-right tabular-nums">{num(ing.enteredQuantity, 3)} {ing.unit?.code}</Td>
                      <Td className="text-right tabular-nums">{num(ing.quantityBase, 3)} {ing.inventoryItem?.baseUnit?.code}</Td>
                      <Td className="text-right tabular-nums">{num(ing.wastagePercent, 1)}%</Td>
                      <Td className="text-right tabular-nums">{inr(Number(ing.quantityBase) * Number(ing.inventoryItem?.costPerBaseUnit ?? 0))}</Td>
                    </tr>
                  ))}
                </Table>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-400">Costs are calculated from each ingredient’s current cost per base unit. Base quantity already includes conversion from the entered unit.</p>
            </div>
            {detail.currentVersion?.instructions ? (
              <div><div className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">Method</div><p className="whitespace-pre-line rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">{detail.currentVersion.instructions}</p></div>
            ) : null}
            <div>
              <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Version history</div>
              <ul className="space-y-1.5">
                {detail.versions.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                    <span className="font-semibold text-slate-800">v{v.version} <StatusBadge status={v.status} /></span>
                    <span className="text-slate-500">{v._count?.ingredients ?? v.ingredients?.length ?? 0} ingredients · {inr(v.totalCost)} batch · {inr(v.costPerServing)}/serving</span>
                    <span className="text-[11px] text-slate-400">effective {fmtDateTime(v.effectiveFrom)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Modal>

      {/* Create / new version */}
      <Modal open={modalMode !== null} onClose={() => setModalMode(null)} title={modalMode === 'create' ? 'New recipe' : `New version · ${target?.menuItem?.name ?? ''}`} description={modalMode === 'create' ? 'Link a dish to the ingredients it consumes. Orders reserve these quantities when confirmed.' : 'Saving creates a new version; existing versions stay intact for historical orders and costing.'} wide footer={<><Button variant="outline" onClick={() => setModalMode(null)}>Cancel</Button><Button onClick={submit} loading={saving}>{modalMode === 'create' ? 'Create recipe' : 'Save new version'}</Button></>}>
        <div className="space-y-3">
          <ErrorNote error={formError} />
          {modalMode === 'create' ? (
            <Field label="Menu item" required hint={unassignedItems.length === 0 ? 'Every active menu item already has a recipe.' : 'Dishes that already have a recipe are hidden — add a new version instead.'}>
              <Select value={form.menuItemId} onChange={(e) => { const m = menuItems.find((x) => x.id === e.target.value); setForm((f) => ({ ...f, menuItemId: e.target.value, name: f.name || (m ? `${m.name} — Standard Recipe` : '') })); }}>
                <option value="">Select dish…</option>
                {unassignedItems.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.category?.name ?? 'Uncategorised'} ({inr(m.basePrice)})</option>)}
              </Select>
            </Field>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Recipe name" required><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Yield qty" required><Input type="number" min={0} step="0.01" value={form.yieldQty} onChange={(e) => setForm({ ...form, yieldQty: e.target.value })} /></Field>
              <Field label="Yield unit"><Input value={form.yieldUnit} onChange={(e) => setForm({ ...form, yieldUnit: e.target.value })} placeholder="portion" /></Field>
            </div>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">Ingredients</span>
              <Button size="sm" variant="outline" onClick={() => setForm((f) => ({ ...f, ingredients: [...f.ingredients, { inventoryItemId: '', quantity: '', unitId: uoms.find((u) => u.code === 'g')?.id ?? uoms[0]?.id ?? '', wastagePercent: '0', notes: '' }] }))}><Plus className="h-3.5 w-3.5" /> Add ingredient</Button>
            </div>
            <div className="space-y-2">
              {form.ingredients.map((ing, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <div className="col-span-5"><Select value={ing.inventoryItemId} onChange={(e) => setForm((f) => ({ ...f, ingredients: f.ingredients.map((x, i) => (i === idx ? { ...x, inventoryItemId: e.target.value } : x)) }))} aria-label="Ingredient"><option value="">Select ingredient…</option>{invItems.filter((i) => i.isActive).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}</Select></div>
                  <div className="col-span-2"><Input type="number" min={0} step="0.001" placeholder="Qty" value={ing.quantity} onChange={(e) => setForm((f) => ({ ...f, ingredients: f.ingredients.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)) }))} aria-label="Quantity" /></div>
                  <div className="col-span-2"><Select value={ing.unitId} onChange={(e) => setForm((f) => ({ ...f, ingredients: f.ingredients.map((x, i) => (i === idx ? { ...x, unitId: e.target.value } : x)) }))} aria-label="Unit">{uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}</Select></div>
                  <div className="col-span-2"><Input type="number" min={0} max={100} step="0.1" placeholder="Waste %" value={ing.wastagePercent} onChange={(e) => setForm((f) => ({ ...f, ingredients: f.ingredients.map((x, i) => (i === idx ? { ...x, wastagePercent: e.target.value } : x)) }))} aria-label="Wastage percent" title="Wastage %" /></div>
                  <div className="col-span-1"><Button variant="ghost" size="icon" className="text-rose-500 hover:bg-rose-50" disabled={form.ingredients.length <= 1} onClick={() => setForm((f) => ({ ...f, ingredients: f.ingredients.filter((_, i) => i !== idx) }))} aria-label="Remove ingredient"><Trash2 className="h-4 w-4" /></Button></div>
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">Quantities are entered in the chosen unit (e.g. 220 g or 0.22 kg) and converted to the ingredient’s base unit. Wastage % adds trim/spoilage to the deduction.</p>
          </div>
          <Field label="Method / instructions"><Textarea rows={3} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} placeholder="Optional preparation steps" /></Field>
        </div>
      </Modal>
      <BillScanModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onSuccess={(res) => {
          void invalidate();
          if (res.recipe?.id) setDetailId(res.recipe.id);
        }}
      />
    </div>
  );
}

function Box({ label, value, tone = 'text-slate-900' }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-0.5 text-sm font-bold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}
