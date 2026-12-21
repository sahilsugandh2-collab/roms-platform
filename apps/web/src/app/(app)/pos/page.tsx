'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BadgePercent, Minus, Plus, Search, ShoppingCart, StickyNote, Trash2, UtensilsCrossed } from 'lucide-react';
import { api, qs, uid } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { inr, errMsg } from '@/lib/format';
import { AccessDenied, Button, Card, EmptyState, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader, Select, Textarea } from '@/components/ui';

interface ModifierOption { id: string; name: string; priceDelta: number; isActive: boolean; sortOrder?: number }
interface ModifierGroup { id: string; name: string; minSelect: number; maxSelect: number; isRequired: boolean; options: ModifierOption[] }
interface OutletSetting { outletId: string; price: number | null; taxRate: number | null; isAvailable: boolean; isQrEnabled: boolean }
interface MenuItem {
  id: string; name: string; description?: string | null; categoryId: string; basePrice: number; taxRate: number; isVeg: boolean; isActive: boolean; prepMinutes?: number;
  category?: { id: string; name: string };
  modifierGroups?: ModifierGroup[];
  outletSettings?: OutletSetting[];
}
interface MenuCategory { id: string; name: string; sortOrder: number; isActive: boolean }
interface TableRow { id: string; name: string; section?: string | null; seats: number; status: string }

interface CartLine {
  key: string;
  menuItemId: string;
  name: string;
  isVeg: boolean;
  basePrice: number;
  modifierOptionIds: string[];
  modifierLabels: string[];
  modifiersDelta: number;
  quantity: number;
  instructions: string;
  taxRate: number;
}

export default function PosPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { outletId, outlet, can, me } = useAuth();
  const canPos = can('pos:operate');
  const canMenu = can('menu:read');
  const canTables = can('tables:read');
  const canDiscount = can('orders:discount');

  const [categoryId, setCategoryId] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [pickItem, setPickItem] = useState<MenuItem | null>(null);
  const [channel, setChannel] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
  const [tableId, setTableId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [guestCount, setGuestCount] = useState('');
  const [orderNote, setOrderNote] = useState('');
  const [useDiscount, setUseDiscount] = useState(false);
  const [discType, setDiscType] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [discValue, setDiscValue] = useState('');
  const [discReason, setDiscReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const idemRef = useRef<string | null>(null);

  const { data: categories = [] } = useQuery({
    queryKey: ['pos-categories', outletId],
    queryFn: () => api.get<MenuCategory[]>('/menu/categories'),
    enabled: canPos && canMenu,
  });
  const { data: items = [], isLoading: itemsLoading, error: itemsError, refetch } = useQuery({
    queryKey: ['pos-items', outletId],
    queryFn: () => api.get<MenuItem[]>('/menu/items'),
    enabled: canPos && canMenu,
  });
  const { data: tables = [] } = useQuery({
    queryKey: ['pos-tables', outletId],
    queryFn: () => api.get<TableRow[]>(`/tables${qs({ outletId })}`),
    enabled: canPos && canTables && !!outletId,
  });

  const activeCategories = useMemo(() => categories.filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder), [categories]);

  const available = useMemo(() => {
    return items
      .filter((i) => {
        if (!i.isActive) return false;
        const os = i.outletSettings?.find((s) => s.outletId === outletId);
        if (os && os.isAvailable === false) return false;
        return true;
      })
      .map((i) => {
        const os = i.outletSettings?.find((s) => s.outletId === outletId);
        return {
          ...i,
          price: os?.price !== null && os?.price !== undefined ? Number(os.price) : Number(i.basePrice),
          effTaxRate: os?.taxRate !== null && os?.taxRate !== undefined ? Number(os.taxRate) : Number(i.taxRate),
        };
      });
  }, [items, outletId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return available
      .filter((i) => (categoryId === 'all' ? true : i.categoryId === categoryId))
      .filter((i) => (q ? i.name.toLowerCase().includes(q) || (i.description ?? '').toLowerCase().includes(q) : true));
  }, [available, categoryId, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    for (const i of filtered) {
      const key = i.categoryId;
      const arr = map.get(key) ?? [];
      arr.push(i);
      map.set(key, arr);
    }
    const order = new Map(activeCategories.map((c, idx) => [c.id, idx]));
    return [...map.entries()]
      .map(([cid, list]) => ({ id: cid, name: list[0]?.category?.name ?? categories.find((c) => c.id === cid)?.name ?? 'Menu', list }))
      .sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
  }, [filtered, activeCategories, categories]);

  if (!canPos) return <AccessDenied permission="pos:operate" />;

  const addToCart = (item: MenuItem & { price?: number; effTaxRate?: number }, quantity: number, selectedOptions: ModifierOption[], groupNames: Map<string, string>, instructions: string) => {
    const optionIds = selectedOptions.map((o) => o.id).sort();
    const modifiersDelta = selectedOptions.reduce((a, o) => a + Number(o.priceDelta ?? 0), 0);
    const modifierLabels = selectedOptions.map((o) => o.name);
    const key = `${item.id}|${optionIds.join(',')}|${instructions.trim().toLowerCase()}`;
    const basePrice = Number(item.price ?? item.basePrice);
    const effTaxRate = Number(item.effTaxRate ?? item.taxRate);
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + quantity } : l));
      return [...prev, { key, menuItemId: item.id, name: item.name, isVeg: item.isVeg, basePrice, modifierOptionIds: optionIds, modifierLabels, modifiersDelta, quantity, instructions: instructions.trim(), taxRate: effTaxRate }];
    });
    idemRef.current = null;
    toast.success(`${item.name} added`, { duration: 1200 });
  };

  const updateQty = (key: string, delta: number) => {
    idemRef.current = null;
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + delta } : l)).filter((l) => l.quantity > 0));
  };
  const removeLine = (key: string) => {
    idemRef.current = null;
    setCart((prev) => prev.filter((l) => l.key !== key));
  };
  const clearCart = () => {
    idemRef.current = null;
    setCart([]);
    setUseDiscount(false);
    setDiscValue('');
    setDiscReason('');
  };

  const subtotal = cart.reduce((a, l) => a + (l.basePrice + l.modifiersDelta) * l.quantity, 0);
  const estTax = cart.reduce((a, l) => a + (l.basePrice + l.modifiersDelta) * l.quantity * (l.taxRate / 100), 0);
  const itemCount = cart.reduce((a, l) => a + l.quantity, 0);
  const discNum = Number(discValue);
  let estDiscount = 0;
  if (useDiscount && discNum > 0) estDiscount = discType === 'PERCENT' ? (subtotal * Math.min(discNum, 100)) / 100 : Math.min(discNum, subtotal);
  const estTotal = Math.max(0, subtotal - estDiscount + estTax);

  const submitOrder = async () => {
    setSubmitError(null);
    if (!outletId) return;
    if (cart.length === 0) {
      setSubmitError(new Error('Add at least one item to the order.'));
      return;
    }
    if (channel === 'DINE_IN' && !tableId) {
      setSubmitError(new Error('Select a table for dine-in orders, or switch to takeaway.'));
      return;
    }
    let discount: { type: 'PERCENT' | 'AMOUNT'; value: number; reason: string } | undefined;
    if (useDiscount) {
      if (!(discNum > 0)) {
        setSubmitError(new Error('Enter a discount value greater than zero.'));
        return;
      }
      if (discType === 'PERCENT' && discNum > 100) {
        setSubmitError(new Error('Percentage discount cannot exceed 100%.'));
        return;
      }
      if (discReason.trim().length < 2) {
        setSubmitError(new Error('A discount reason is required.'));
        return;
      }
      discount = { type: discType, value: discNum, reason: discReason.trim() };
    }
    if (!idemRef.current) idemRef.current = `pos-${uid()}`;
    setSubmitting(true);
    try {
      const order = await api.post<{ id: string; orderNumber: string; grandTotal: number }>('/orders', {
        outletId,
        channel,
        tableId: channel === 'DINE_IN' && tableId ? tableId : null,
        customerName: customerName.trim() || null,
        customerPhone: customerPhone.trim() || null,
        guestCount: guestCount ? Number(guestCount) : null,
        waiterId: null,
        orderNote: orderNote.trim() || null,
        items: cart.map((l) => ({ menuItemId: l.menuItemId, quantity: l.quantity, modifierOptionIds: l.modifierOptionIds, instructions: l.instructions || null })),
        discount: discount ?? null,
        idempotencyKey: idemRef.current,
        autoConfirm: true,
      });
      toast.success(`Order ${order.orderNumber ?? ''} sent to kitchen`);
      idemRef.current = null;
      setCart([]);
      setOrderNote('');
      setUseDiscount(false);
      setDiscValue('');
      setDiscReason('');
      setMobileCartOpen(false);
      await qc.invalidateQueries({ queryKey: ['orders'] });
      await qc.invalidateQueries({ queryKey: ['kds'] });
      router.push(`/orders/${order.id}`);
    } catch (e) {
      setSubmitError(e);
    } finally {
      setSubmitting(false);
    }
  };

  const cartPanel = (
    <div className="flex flex-col">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <ShoppingCart className="h-4 w-4 text-orange-600" />
          <h3 className="text-sm font-semibold text-slate-900">Current order</h3>
          {itemCount > 0 ? <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-700">{itemCount} items</span> : null}
        </div>
        {cart.length > 0 ? (
          <button type="button" onClick={clearCart} className="text-[11px] font-medium text-slate-400 hover:text-rose-600">
            Clear
          </button>
        ) : null}
      </div>

      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setChannel('DINE_IN')}
            className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${channel === 'DINE_IN' ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
          >
            Dine-in
          </button>
          <button
            type="button"
            onClick={() => { setChannel('TAKEAWAY'); setTableId(''); }}
            className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${channel === 'TAKEAWAY' ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
          >
            Takeaway
          </button>
        </div>

        {channel === 'DINE_IN' ? (
          <Field label="Table" required>
            <Select value={tableId} onChange={(e) => setTableId(e.target.value)}>
              <option value="">Select table…</option>
              {tables.filter((t) => t.status !== 'INACTIVE').map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {t.section ?? 'Floor'} · {t.seats} seats{t.status !== 'AVAILABLE' ? ` (${t.status.toLowerCase()})` : ''}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <Field label="Customer name">
            <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Optional" />
          </Field>
          <Field label="Phone">
            <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Optional" />
          </Field>
        </div>
        {channel === 'DINE_IN' ? (
          <Field label="Guests">
            <Input type="number" min={1} max={100} value={guestCount} onChange={(e) => setGuestCount(e.target.value)} placeholder="Optional" />
          </Field>
        ) : null}
        <Field label="Kitchen note">
          <Input value={orderNote} onChange={(e) => setOrderNote(e.target.value)} placeholder="e.g. Serve starters first" />
        </Field>

        {/* Cart lines */}
        <div className="rounded-xl border border-slate-200">
          {cart.length === 0 ? (
            <div className="flex flex-col items-center gap-1 px-3 py-6 text-center">
              <ShoppingCart className="h-5 w-5 text-slate-300" />
              <p className="text-xs text-slate-400">Tap menu items to build the order.</p>
            </div>
          ) : (
            <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto">
              {cart.map((l) => (
                <li key={l.key} className="p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-sm ring-1 ${l.isVeg ? 'bg-emerald-500 ring-emerald-600' : 'bg-rose-500 ring-rose-600'}`} />
                        <span className="truncate text-xs font-semibold text-slate-800">{l.name}</span>
                      </div>
                      {l.modifierLabels.length > 0 ? <div className="mt-0.5 pl-4 text-[11px] text-slate-500">{l.modifierLabels.join(' · ')}</div> : null}
                      {l.instructions ? <div className="mt-0.5 flex items-start gap-1 pl-4 text-[11px] italic text-amber-700"><StickyNote className="mt-0.5 h-2.5 w-2.5 shrink-0" />{l.instructions}</div> : null}
                      <div className="mt-1 pl-4 text-[11px] text-slate-400">
                        {inr(l.basePrice + l.modifiersDelta)} each
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <div className="flex items-center gap-1 rounded-lg border border-slate-200">
                        <button type="button" onClick={() => updateQty(l.key, -1)} className="flex h-6 w-6 items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label="Decrease quantity">
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-5 text-center text-xs font-bold text-slate-800">{l.quantity}</span>
                        <button type="button" onClick={() => updateQty(l.key, 1)} className="flex h-6 w-6 items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label="Increase quantity">
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold tabular-nums text-slate-800">{inr((l.basePrice + l.modifiersDelta) * l.quantity)}</span>
                        <button type="button" onClick={() => removeLine(l.key)} className="text-slate-300 hover:text-rose-600" aria-label="Remove line">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Discount */}
        {canDiscount && cart.length > 0 ? (
          <div className="rounded-xl border border-slate-200 p-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
              <input type="checkbox" checked={useDiscount} onChange={(e) => setUseDiscount(e.target.checked)} className="h-3.5 w-3.5 accent-orange-600" />
              <BadgePercent className="h-3.5 w-3.5 text-orange-600" /> Apply discount
            </label>
            {useDiscount ? (
              <div className="mt-2.5 space-y-2">
                <div className="grid grid-cols-[110px_1fr] gap-2">
                  <Select value={discType} onChange={(e) => setDiscType(e.target.value as 'PERCENT' | 'AMOUNT')}>
                    <option value="PERCENT">Percent %</option>
                    <option value="AMOUNT">Amount ₹</option>
                  </Select>
                  <Input type="number" min={0} step="0.01" value={discValue} onChange={(e) => setDiscValue(e.target.value)} placeholder={discType === 'PERCENT' ? 'e.g. 10' : 'e.g. 100'} />
                </div>
                <Input value={discReason} onChange={(e) => setDiscReason(e.target.value)} placeholder="Reason (required for audit)" />
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Totals */}
        <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs">
          <div className="flex justify-between text-slate-600"><span>Subtotal</span><span className="tabular-nums">{inr(subtotal)}</span></div>
          {estDiscount > 0 ? <div className="flex justify-between text-emerald-700"><span>Discount</span><span className="tabular-nums">− {inr(estDiscount)}</span></div> : null}
          <div className="flex justify-between text-slate-600"><span>Tax (est.)</span><span className="tabular-nums">{inr(estTax)}</span></div>
          <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900"><span>Est. total</span><span className="tabular-nums">{inr(estTotal)}</span></div>
          <p className="text-[10px] leading-snug text-slate-400">Final tax and rounding are calculated by the server from outlet settings and menu tax rates.</p>
        </div>

        <ErrorNote error={submitError} />

        <Button size="lg" className="w-full" onClick={submitOrder} loading={submitting} disabled={cart.length === 0}>
          <UtensilsCrossed className="h-4 w-4" /> Send to kitchen · {inr(estTotal)}
        </Button>
        <p className="text-center text-[10px] text-slate-400">Signed in as {me?.user.fullName} · {outlet?.name}</p>
      </div>
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Point of Sale"
        subtitle={outlet ? `${outlet.name} · Tap items, customise modifiers and send confirmed orders to the kitchen.` : 'Create orders'}
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_370px]">
        {/* Menu side */}
        <div className="min-w-0">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the menu…" className="pl-9" />
            </div>
          </div>
          <div className="mb-4 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryId('all')}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${categoryId === 'all' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}
            >
              All items ({available.length})
            </button>
            {activeCategories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategoryId(c.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${categoryId === c.id ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}
              >
                {c.name}
              </button>
            ))}
          </div>

          {itemsLoading ? (
            <LoadingBlock label="Loading menu…" />
          ) : itemsError ? (
            <ErrorNote error={itemsError} />
          ) : filtered.length === 0 ? (
            <Card><EmptyState icon={UtensilsCrossed} title="No items match" hint={search ? 'Try a different search or category.' : 'No menu items are enabled for this outlet.'} /></Card>
          ) : (
            <div className="space-y-6">
              {grouped.map((g) => (
                <section key={g.id}>
                  <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">{g.name} <span className="ml-1 font-normal normal-case text-slate-400">({g.list.length})</span></h2>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
                    {g.list.map((it) => {
                      const req = (it.modifierGroups ?? []).filter((mg) => mg.isRequired);
                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => setPickItem(it)}
                          className="group flex flex-col rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-orange-300 hover:shadow-md"
                        >
                          <div className="flex items-start justify-between gap-1">
                            <span className={`mt-0.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm ring-1 ${it.isVeg ? 'bg-emerald-500 ring-emerald-600' : 'bg-rose-500 ring-rose-600'}`} title={it.isVeg ? 'Vegetarian' : 'Non-vegetarian'} />
                            {req.length > 0 ? <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700">Customise</span> : null}
                          </div>
                          <div className="mt-1.5 line-clamp-2 text-sm font-semibold leading-snug text-slate-800 group-hover:text-orange-800">{it.name}</div>
                          {it.description ? <div className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-400">{it.description}</div> : null}
                          <div className="mt-2.5 flex items-center justify-between">
                            <span className="text-sm font-bold tabular-nums text-slate-900">{inr(it.price)}</span>
                            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-orange-50 text-orange-600 transition-colors group-hover:bg-orange-600 group-hover:text-white">
                              <Plus className="h-3.5 w-3.5" />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        {/* Cart side (desktop) */}
        <aside className="hidden lg:block">
          <Card className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto">{cartPanel}</Card>
        </aside>
      </div>

      {/* Mobile cart bar */}
      {cart.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white p-3 shadow-[0_-4px_20px_rgba(15,23,42,0.08)] lg:hidden">
          <Button className="w-full" size="lg" onClick={() => setMobileCartOpen(true)}>
            <ShoppingCart className="h-4 w-4" /> View order · {itemCount} items · {inr(estTotal)}
          </Button>
        </div>
      ) : null}
      <Modal open={mobileCartOpen} onClose={() => setMobileCartOpen(false)} title="Current order" wide>
        {cartPanel}
      </Modal>

      {pickItem ? (
        <ItemPickerModal
          item={pickItem}
          onClose={() => setPickItem(null)}
          onAdd={(qty, options, groupNames, instructions) => {
            addToCart(pickItem, qty, options, groupNames, instructions);
            setPickItem(null);
          }}
        />
      ) : null}
    </div>
  );
}

function ItemPickerModal({
  item,
  onClose,
  onAdd,
}: {
  item: MenuItem;
  onClose: () => void;
  onAdd: (qty: number, options: ModifierOption[], groupNames: Map<string, string>, instructions: string) => void;
}) {
  const groups = (item.modifierGroups ?? []).filter((g) => g.options?.some((o) => o.isActive));
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [qty, setQty] = useState(1);
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState<string | null>(null);

  const toggle = (g: ModifierGroup, optionId: string) => {
    setError(null);
    setSelected((prev) => {
      const cur = prev[g.id] ?? [];
      if (g.maxSelect === 1) return { ...prev, [g.id]: cur[0] === optionId ? [] : [optionId] };
      if (cur.includes(optionId)) return { ...prev, [g.id]: cur.filter((x) => x !== optionId) };
      if (cur.length >= g.maxSelect) {
        setError(`Choose up to ${g.maxSelect} options for ${g.name}.`);
        return prev;
      }
      return { ...prev, [g.id]: [...cur, optionId] };
    });
  };

  const selectedOptions: ModifierOption[] = [];
  const groupNames = new Map<string, string>();
  for (const g of groups) {
    groupNames.set(g.id, g.name);
    for (const o of g.options) {
      if ((selected[g.id] ?? []).includes(o.id)) selectedOptions.push(o);
    }
  }
  const delta = selectedOptions.reduce((a, o) => a + Number(o.priceDelta ?? 0), 0);
  const unit = Number(item.basePrice) + delta;

  const submit = () => {
    for (const g of groups) {
      const min = g.isRequired ? Math.max(1, g.minSelect ?? 0) : (g.minSelect ?? 0);
      const picked = (selected[g.id] ?? []).length;
      if (picked < min) {
        setError(`Please select ${min > 1 ? `at least ${min}` : 'an option'} for ${g.name}.`);
        return;
      }
    }
    onAdd(qty, selectedOptions, groupNames, instructions);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={item.name}
      description={item.description ?? undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit}>
            <Plus className="h-4 w-4" /> Add {qty} · {inr(unit * qty)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {groups.length === 0 ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">No customisation needed for this item.</p>
        ) : (
          groups.map((g) => {
            const min = g.isRequired ? Math.max(1, g.minSelect ?? 0) : (g.minSelect ?? 0);
            const cur = selected[g.id] ?? [];
            return (
              <div key={g.id}>
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-700">{g.name}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                    {g.isRequired ? 'Required' : 'Optional'} · {g.maxSelect === 1 ? 'choose 1' : `choose up to ${g.maxSelect}`}
                    {min > 1 ? ` · min ${min}` : ''}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {g.options.filter((o) => o.isActive).map((o) => {
                    const active = cur.includes(o.id);
                    return (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => toggle(g, o.id)}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${active ? 'border-orange-500 bg-orange-50 text-orange-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
                      >
                        <span className="flex items-center gap-2">
                          <span className={`flex h-4 w-4 items-center justify-center border ${g.maxSelect === 1 ? 'rounded-full' : 'rounded'} ${active ? 'border-orange-600 bg-orange-600 text-white' : 'border-slate-300'}`}>
                            {active ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
                          </span>
                          {o.name}
                        </span>
                        {Number(o.priceDelta) !== 0 ? (
                          <span className="shrink-0 text-[11px] font-medium text-slate-500">{Number(o.priceDelta) > 0 ? '+' : '−'}{inr(Math.abs(Number(o.priceDelta)))}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}

        <div className="grid grid-cols-[130px_1fr] gap-3">
          <Field label="Quantity">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease quantity"><Minus className="h-4 w-4" /></Button>
              <span className="flex-1 text-center text-sm font-bold text-slate-900">{qty}</span>
              <Button variant="outline" size="icon" onClick={() => setQty((q) => Math.min(99, q + 1))} aria-label="Increase quantity"><Plus className="h-4 w-4" /></Button>
            </div>
          </Field>
          <Field label="Item instructions" hint="e.g. less spicy, no onions">
            <Textarea rows={2} className="min-h-9" value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={300} placeholder="Optional note for the kitchen" />
          </Field>
        </div>

        <ErrorNote error={error ? new Error(error) : null} />
      </div>
    </Modal>
  );
}
