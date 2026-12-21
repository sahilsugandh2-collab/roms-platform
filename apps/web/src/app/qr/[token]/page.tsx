'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { toast } from 'sonner';
import {
  ArrowLeft, CheckCircle2, ChefHat, Clock, MapPin, Minus, Plus, QrCode, ReceiptText, Search, ShoppingBag, StickyNote, UtensilsCrossed,
} from 'lucide-react';
import { api, uid } from '@/lib/api';
import { errMsg, fmtTime, inr, titleCase } from '@/lib/format';
import { Badge, Button, ErrorNote, Field, Input, Modal, Select, StatusBadge, Textarea } from '@/components/ui';

interface ModifierOption { id: string; name: string; priceDelta: number; isActive: boolean }
interface ModifierGroup { id: string; name: string; minSelect: number; maxSelect: number; isRequired: boolean; options: ModifierOption[] }
interface PublicItem { id: string; name: string; description?: string | null; imageUrl?: string | null; price: number; taxRate: number; isVeg: boolean; modifierGroups: ModifierGroup[] }
interface PublicCategory { id: string; name: string; description?: string | null; items: PublicItem[] }
interface Session {
  outlet: { name: string; address: string; phone: string | null; timezone: string; currency: string; orderingEnabled: boolean; onlinePaymentEnabled: boolean; paymentNote: string };
  table: { name: string; section?: string | null; seats: number };
  menu: PublicCategory[];
  taxNote: string;
}
interface PublicOrder {
  id: string; orderNumber: string; status: string; paymentStatus: string; channel: string; createdAt: string;
  subtotal: number; discountTotal: number; taxTotal: number; roundOff: number; grandTotal: number; paidTotal: number;
  orderNote?: string | null; tableName?: string | null;
  items: { id: string; name: string; quantity: number; unitPrice: number; lineTotal: number; status: string; instructions?: string | null; modifiers: string[] }[];
}
interface CartLine {
  key: string; item: PublicItem; optionIds: string[]; optionLabels: string[]; delta: number; quantity: number; instructions: string;
}

const STEPS = ['NEW', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED', 'COMPLETED'];

export default function QrOrderingPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token as string;

  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('all');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [pickItem, setPickItem] = useState<PublicItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [guestCount, setGuestCount] = useState('');
  const [orderNote, setOrderNote] = useState('');
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState<unknown>(null);
  const [placed, setPlaced] = useState<PublicOrder | null>(null);
  const [trackOpen, setTrackOpen] = useState(false);
  const [trackPhone, setTrackPhone] = useState('');
  const [trackError, setTrackError] = useState<unknown>(null);
  const [trackBusy, setTrackBusy] = useState(false);
  const idemRef = useRef<string | null>(null);

  const storageKey = `roms_qr_order_${token}`;

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    api.get<Session>(`/public/qr/${encodeURIComponent(token)}`, { noOutlet: true, silent401: true })
      .then((res) => {
        if (cancelled) return;
        setSession(res);
        try {
          const saved = window.localStorage.getItem(storageKey);
          if (saved) {
            const parsed = JSON.parse(saved) as { orderId: string; phone: string; orderNumber?: string };
            if (parsed?.orderId && parsed?.phone) {
              setTrackPhone(parsed.phone);
              api.get<PublicOrder>(`/public/qr/${encodeURIComponent(token)}/orders/${parsed.orderId}?phone=${encodeURIComponent(parsed.phone)}`, { noOutlet: true, silent401: true })
                .then((o) => { if (!cancelled) setPlaced(o); })
                .catch(() => { /* order may no longer be trackable */ });
            }
          }
        } catch { /* ignore storage errors */ }
      })
      .catch((e) => { if (!cancelled) setLoadError(e); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Poll the active order while it is in progress
  useEffect(() => {
    if (!placed || !placed.id || !trackPhone || ['COMPLETED', 'CANCELLED'].includes(placed.status)) return;
    const timer = setInterval(() => {
      api.get<PublicOrder>(`/public/qr/${encodeURIComponent(token)}/orders/${placed.id}?phone=${encodeURIComponent(trackPhone)}`, { noOutlet: true, silent401: true })
        .then((o) => setPlaced((prev) => (prev && prev.id === o.id ? o : prev)))
        .catch(() => { /* ignore polling hiccup */ });
    }, 12_000);
    return () => clearInterval(timer);
  }, [placed, trackPhone, token]);

  const categories = (session?.menu ?? []).filter((c) => c.items.length > 0);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories
      .filter((c) => categoryId === 'all' || c.id === categoryId)
      .map((c) => ({ ...c, items: c.items.filter((i) => (q ? i.name.toLowerCase().includes(q) || (i.description ?? '').toLowerCase().includes(q) : true)) }))
      .filter((c) => c.items.length > 0);
  }, [categories, categoryId, search]);
  const itemCount = cart.reduce((a, l) => a + l.quantity, 0);
  const subtotal = cart.reduce((a, l) => a + (l.item.price + l.delta) * l.quantity, 0);
  const estTax = cart.reduce((a, l) => a + (l.item.price + l.delta) * l.quantity * (l.item.taxRate / 100), 0);
  const orderingAllowed = session?.outlet.orderingEnabled !== false;

  const addToCart = (item: PublicItem, qty: number, opts: ModifierOption[], instructions: string) => {
    const ids = opts.map((o) => o.id).sort();
    const key = `${item.id}|${ids.join(',')}|${instructions.trim().toLowerCase()}`;
    const delta = opts.reduce((a, o) => a + Number(o.priceDelta ?? 0), 0);
    setCart((prev) => {
      const ex = prev.find((l) => l.key === key);
      if (ex) return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + qty } : l));
      return [...prev, { key, item, optionIds: ids, optionLabels: opts.map((o) => o.name), delta, quantity: qty, instructions: instructions.trim() }];
    });
    idemRef.current = null;
    setPickItem(null);
    toast.success(`${item.name} added`);
  };
  const changeQty = (key: string, delta: number) => {
    idemRef.current = null;
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + delta } : l)).filter((l) => l.quantity > 0));
  };
  const removeLine = (key: string) => { idemRef.current = null; setCart((prev) => prev.filter((l) => l.key !== key)); };

  const placeOrder = async () => {
    setPlaceError(null);
    if (cart.length === 0) { setPlaceError(new Error('Add at least one item to your order.')); return; }
    if (customerName.trim().length < 2) { setPlaceError(new Error('Please enter your name.')); return; }
    if (!/^[0-9+\-\s]{8,15}$/.test(customerPhone.trim())) { setPlaceError(new Error('Enter a valid phone number (8–15 digits).')); return; }
    if (!idemRef.current) idemRef.current = `qr-${uid()}`;
    setPlacing(true);
    try {
      const order = await api.post<PublicOrder>(
        `/public/qr/${encodeURIComponent(token)}/orders`,
        {
          items: cart.map((l) => ({ menuItemId: l.item.id, quantity: l.quantity, modifierOptionIds: l.optionIds, instructions: l.instructions || null })),
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          guestCount: guestCount ? Number(guestCount) : null,
          orderNote: orderNote.trim() || null,
          idempotencyKey: idemRef.current,
        },
        { noOutlet: true, silent401: true },
      );
      setPlaced(order);
      setCart([]);
      setCartOpen(false);
      setOrderNote('');
      idemRef.current = null;
      setTrackPhone(customerPhone.trim());
      try { window.localStorage.setItem(storageKey, JSON.stringify({ orderId: order.id, phone: customerPhone.trim(), orderNumber: order.orderNumber })); } catch { /* ignore */ }
      toast.success('Order sent to the kitchen!');
    } catch (e) {
      setPlaceError(e);
    } finally {
      setPlacing(false);
    }
  };

  const trackOrder = async () => {
    setTrackError(null);
    if (!trackPhone.trim()) { setTrackError(new Error('Enter the phone number used for the order.')); return; }
    try {
      const saved = window.localStorage.getItem(storageKey);
      const orderId = saved ? (JSON.parse(saved) as { orderId?: string }).orderId : undefined;
      if (!orderId) { setTrackError(new Error('No order was placed from this device yet. Place an order first, or ask our staff.')); return; }
      setTrackBusy(true);
      const o = await api.get<PublicOrder>(`/public/qr/${encodeURIComponent(token)}/orders/${orderId}?phone=${encodeURIComponent(trackPhone.trim())}`, { noOutlet: true, silent401: true });
      setPlaced(o);
      setTrackOpen(false);
      toast.success(`Found order ${o.orderNumber}`);
    } catch (e) {
      setTrackError(e);
    } finally {
      setTrackBusy(false);
    }
  };

  const newOrder = () => {
    setPlaced(null);
    setTrackPhone('');
    try { window.localStorage.removeItem(storageKey); } catch { /* ignore */ }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-2 text-sm text-slate-500">
          <UtensilsCrossed className="h-6 w-6 animate-pulse text-orange-600" /> Loading menu…
        </div>
      </div>
    );
  }

  if (loadError || !session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-500"><QrCode className="h-6 w-6" /></div>
          <h1 className="mt-3 text-base font-bold text-slate-900">This QR code can’t be used</h1>
          <p className="mt-1.5 text-sm text-slate-500">{errMsg(loadError) || 'This QR code is not active. Please ask our staff for assistance.'}</p>
          <p className="mt-3 text-xs text-slate-400">Please scan the code on your table again or call a server.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-28">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-600 text-white"><ChefHat className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold text-slate-900">{session.outlet.name}</div>
            <div className="flex items-center gap-1 truncate text-[11px] text-slate-500"><MapPin className="h-3 w-3 shrink-0" /> {session.table.name}{session.table.section ? ` · ${session.table.section}` : ''} · {session.table.seats} seats</div>
          </div>
          {placed ? (
            <Button variant="outline" size="sm" onClick={newOrder}><Plus className="h-3.5 w-3.5" /> New order</Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => { setTrackOpen(true); setTrackError(null); }}><Search className="h-3.5 w-3.5" /> Track</Button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-4">
        {placed ? (
          /* ───────── Order confirmation / tracker ───────── */
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm">
              <div className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full ${placed.status === 'CANCELLED' ? 'bg-rose-50 text-rose-500' : 'bg-emerald-50 text-emerald-600'}`}>
                {placed.status === 'CANCELLED' ? <Clock className="h-6 w-6" /> : <CheckCircle2 className="h-6 w-6" />}
              </div>
              <h1 className="mt-2 text-lg font-bold text-slate-900">{placed.status === 'CANCELLED' ? 'Order cancelled' : placed.status === 'COMPLETED' ? 'Order completed — enjoy!' : 'Order placed!'}</h1>
              <p className="mt-1 text-sm text-slate-500">Order <b className="text-slate-800">{placed.orderNumber}</b> · Table {placed.tableName ?? session.table.name}</p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <StatusBadge status={placed.status} />
                <StatusBadge status={placed.paymentStatus} label={placed.paymentStatus === 'PAID' ? 'Paid' : 'Payment due at counter'} />
              </div>
              <p className="mt-2 text-[11px] text-slate-400">Placed at {fmtTime(placed.createdAt)} · This page updates automatically.</p>
            </div>

            {placed.status !== 'CANCELLED' ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  {STEPS.map((s, idx) => {
                    const curIdx = STEPS.indexOf(placed.status);
                    const done = idx <= curIdx;
                    const active = idx === curIdx;
                    return (
                      <div key={s} className="flex flex-1 flex-col items-center">
                        <div className="flex w-full items-center">
                          <span className={`h-0.5 flex-1 ${idx === 0 ? 'bg-transparent' : done ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold ${active ? 'bg-orange-600 text-white ring-4 ring-orange-100' : done ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-500'}`}>{done && !active ? '✓' : idx + 1}</span>
                          <span className={`h-0.5 flex-1 ${idx === STEPS.length - 1 ? 'bg-transparent' : idx < curIdx ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                        </div>
                        <span className={`mt-1.5 text-center text-[9px] font-semibold uppercase leading-tight ${active ? 'text-orange-700' : done ? 'text-emerald-700' : 'text-slate-400'}`}>{titleCase(s)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-900"><ReceiptText className="h-4 w-4 text-orange-600" /> Your order</div>
              <ul className="divide-y divide-slate-100">
                {placed.items.map((it) => (
                  <li key={it.id} className={`flex items-start justify-between gap-3 px-4 py-3 ${it.status === 'CANCELLED' ? 'opacity-50' : ''}`}>
                    <div className="min-w-0">
                      <div className={`text-sm font-semibold ${it.status === 'CANCELLED' ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{it.quantity} × {it.name}</div>
                      {it.modifiers.length > 0 ? <div className="text-[11px] text-slate-500">{it.modifiers.join(' · ')}</div> : null}
                      {it.instructions ? <div className="text-[11px] italic text-amber-700">“{it.instructions}”</div> : null}
                      <div className="mt-1"><StatusBadge status={it.status} /></div>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-800">{inr(it.lineTotal)}</span>
                  </li>
                ))}
              </ul>
              <div className="space-y-1 border-t border-slate-100 px-4 py-3 text-sm">
                <div className="flex justify-between text-slate-500"><span>Subtotal</span><span className="tabular-nums">{inr(placed.subtotal)}</span></div>
                {Number(placed.discountTotal) > 0 ? <div className="flex justify-between text-emerald-700"><span>Discount</span><span className="tabular-nums">− {inr(placed.discountTotal)}</span></div> : null}
                <div className="flex justify-between text-slate-500"><span>Taxes</span><span className="tabular-nums">{inr(placed.taxTotal)}</span></div>
                {Number(placed.roundOff) !== 0 ? <div className="flex justify-between text-slate-500"><span>Round off</span><span className="tabular-nums">{inr(placed.roundOff)}</span></div> : null}
                <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-bold text-slate-900"><span>Total</span><span className="tabular-nums">{inr(placed.grandTotal)}</span></div>
                <div className="flex justify-between text-xs text-slate-500"><span>Paid</span><span className="tabular-nums">{inr(placed.paidTotal)}</span></div>
              </div>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
              <b>Payment:</b> {session.outlet.paymentNote} Online payment is not collected in this app; your server will assist with the bill.
            </div>
            {placed.status === 'CANCELLED' || placed.status === 'COMPLETED' ? (
              <Button className="w-full" size="lg" onClick={newOrder}><ShoppingBag className="h-4 w-4" /> Place a new order</Button>
            ) : null}
          </div>
        ) : (
          /* ───────── Menu & ordering ───────── */
          <>
            {!orderingAllowed ? (
              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                Online table ordering is currently switched off. Please call a server to place your order — you can still browse the menu below.
              </div>
            ) : null}

            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the menu…" className="h-11 pl-9" />
            </div>
            <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1">
              <button type="button" onClick={() => setCategoryId('all')} className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold ${categoryId === 'all' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>All</button>
              {categories.map((c) => (
                <button key={c.id} type="button" onClick={() => setCategoryId(c.id)} className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold ${categoryId === c.id ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{c.name}</button>
              ))}
            </div>

            {filtered.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
                <UtensilsCrossed className="mx-auto h-6 w-6 text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-700">Nothing matches your search</p>
                <p className="text-xs text-slate-400">Try a different dish or clear the search.</p>
              </div>
            ) : (
              <div className="space-y-6">
                {filtered.map((c) => (
                  <section key={c.id}>
                    <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">{c.name}</h2>
                    <div className="space-y-2.5">
                      {c.items.map((it) => (
                        <div key={it.id} className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm ring-1 ${it.isVeg ? 'bg-emerald-500 ring-emerald-600' : 'bg-rose-500 ring-rose-600'}`} />
                              <span className="text-sm font-semibold text-slate-900">{it.name}</span>
                            </div>
                            {it.description ? <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-slate-500">{it.description}</p> : null}
                            <div className="mt-2 flex items-center justify-between gap-2">
                              <span className="text-sm font-bold tabular-nums text-slate-900">{inr(it.price)}</span>
                              {orderingAllowed ? (
                                <Button size="sm" onClick={() => setPickItem(it)}><Plus className="h-3.5 w-3.5" /> Add{it.modifierGroups.some((g) => g.isRequired) ? ' · customise' : ''}</Button>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
            <p className="mt-6 text-center text-[11px] leading-relaxed text-slate-400">{session.taxNote} Taxes are calculated on the final bill.</p>
          </>
        )}
      </main>

      {/* Sticky cart bar */}
      {!placed && orderingAllowed && itemCount > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 p-3 backdrop-blur">
          <div className="mx-auto max-w-2xl">
            <Button size="lg" className="w-full" onClick={() => { setPlaceError(null); setCartOpen(true); }}>
              <ShoppingBag className="h-4 w-4" /> View order · {itemCount} item{itemCount === 1 ? '' : 's'} · {inr(subtotal + estTax)}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Item picker */}
      {pickItem ? <QrItemModal item={pickItem} onClose={() => setPickItem(null)} onAdd={(q, opts, ins) => addToCart(pickItem, q, opts, ins)} /> : null}

      {/* Cart modal */}
      <Modal
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        title="Your order"
        description={`Table ${session.table.name} · ${session.outlet.name}`}
        wide
        footer={
          <>
            <Button variant="outline" onClick={() => setCartOpen(false)}><ArrowLeft className="h-4 w-4" /> Add more</Button>
            <Button loading={placing} onClick={placeOrder} disabled={cart.length === 0}>Place order · {inr(subtotal + estTax)}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {cart.map((l) => (
              <li key={l.key} className="flex items-start justify-between gap-3 p-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-sm ring-1 ${l.item.isVeg ? 'bg-emerald-500 ring-emerald-600' : 'bg-rose-500 ring-rose-600'}`} />
                    <span className="text-sm font-semibold text-slate-900">{l.item.name}</span>
                  </div>
                  {l.optionLabels.length > 0 ? <div className="pl-4 text-[11px] text-slate-500">{l.optionLabels.join(' · ')}</div> : null}
                  {l.instructions ? <div className="flex items-start gap-1 pl-4 text-[11px] italic text-amber-700"><StickyNote className="mt-0.5 h-2.5 w-2.5 shrink-0" />{l.instructions}</div> : null}
                  <div className="mt-1 pl-4 text-[11px] text-slate-400">{inr(l.item.price + l.delta)} each</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <div className="flex items-center gap-1 rounded-lg border border-slate-200">
                    <button type="button" onClick={() => changeQty(l.key, -1)} className="flex h-7 w-7 items-center justify-center text-slate-500 hover:bg-slate-100" aria-label="Decrease quantity"><Minus className="h-3.5 w-3.5" /></button>
                    <span className="w-5 text-center text-xs font-bold text-slate-800">{l.quantity}</span>
                    <button type="button" onClick={() => changeQty(l.key, 1)} className="flex h-7 w-7 items-center justify-center text-slate-500 hover:bg-slate-100" aria-label="Increase quantity"><Plus className="h-3.5 w-3.5" /></button>
                  </div>
                  <button type="button" onClick={() => removeLine(l.key)} className="text-[11px] text-slate-400 hover:text-rose-600">Remove</button>
                </div>
              </li>
            ))}
          </ul>

          <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs">
            <div className="flex justify-between text-slate-600"><span>Subtotal</span><span className="tabular-nums">{inr(subtotal)}</span></div>
            <div className="flex justify-between text-slate-600"><span>Taxes (est.)</span><span className="tabular-nums">{inr(estTax)}</span></div>
            <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900"><span>Estimated total</span><span className="tabular-nums">{inr(subtotal + estTax)}</span></div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <Field label="Your name" required><Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="e.g. Ananya" autoComplete="name" /></Field>
            <Field label="Phone number" required><Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="10-digit mobile" inputMode="tel" autoComplete="tel" /></Field>
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-2.5">
            <Field label="Guests"><Input type="number" min={1} max={50} value={guestCount} onChange={(e) => setGuestCount(e.target.value)} placeholder="Optional" /></Field>
            <Field label="Note for the kitchen"><Input value={orderNote} onChange={(e) => setOrderNote(e.target.value)} placeholder="Allergies, timing, serving preferences…" /></Field>
          </div>
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
            {session.outlet.paymentNote} Your order goes to the kitchen after our staff confirm it. Keep your phone handy to track progress.
          </p>
          <ErrorNote error={placeError} />
        </div>
      </Modal>

      {/* Track order modal */}
      <Modal
        open={trackOpen}
        onClose={() => setTrackOpen(false)}
        title="Track your order"
        description="Enter the phone number you used while ordering. Only orders placed from this device are shown."
        footer={<><Button variant="outline" onClick={() => setTrackOpen(false)}>Cancel</Button><Button loading={trackBusy} onClick={trackOrder}>Find my order</Button></>}
      >
        <div className="space-y-3">
          <ErrorNote error={trackError} />
          <Field label="Phone number" required><Input value={trackPhone} onChange={(e) => setTrackPhone(e.target.value)} inputMode="tel" placeholder="Phone used for the order" /></Field>
        </div>
      </Modal>
    </div>
  );
}

function QrItemModal({ item, onClose, onAdd }: { item: PublicItem; onClose: () => void; onAdd: (qty: number, opts: ModifierOption[], instructions: string) => void }) {
  const groups = item.modifierGroups.filter((g) => g.options.length > 0);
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
      if (cur.length >= g.maxSelect) return prev;
      return { ...prev, [g.id]: [...cur, optionId] };
    });
  };

  const opts: ModifierOption[] = [];
  for (const g of groups) for (const o of g.options) if ((selected[g.id] ?? []).includes(o.id)) opts.push(o);
  const unit = item.price + opts.reduce((a, o) => a + Number(o.priceDelta ?? 0), 0);

  const submit = () => {
    for (const g of groups) {
      const min = g.isRequired ? Math.max(1, g.minSelect ?? 0) : (g.minSelect ?? 0);
      if ((selected[g.id] ?? []).length < min) {
        setError(`Please choose ${min > 1 ? `at least ${min}` : 'an option'} for ${g.name}.`);
        return;
      }
    }
    onAdd(qty, opts, instructions);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={item.name}
      description={item.description ?? undefined}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={submit}>Add {qty} · {inr(unit * qty)}</Button></>}
    >
      <div className="space-y-4">
        {groups.length === 0 ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">No customisation needed for this dish.</p>
        ) : (
          groups.map((g) => {
            const cur = selected[g.id] ?? [];
            return (
              <div key={g.id}>
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-700">{g.name}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">{g.isRequired ? 'Required' : 'Optional'} · {g.maxSelect === 1 ? 'choose 1' : `up to ${g.maxSelect}`}</span>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {g.options.map((o) => {
                    const active = cur.includes(o.id);
                    return (
                      <button key={o.id} type="button" onClick={() => toggle(g, o.id)} className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs ${active ? 'border-orange-500 bg-orange-50 text-orange-800' : 'border-slate-200 bg-white text-slate-700'}`}>
                        <span className="flex items-center gap-2">
                          <span className={`flex h-4 w-4 items-center justify-center border ${g.maxSelect === 1 ? 'rounded-full' : 'rounded'} ${active ? 'border-orange-600 bg-orange-600 text-white' : 'border-slate-300'}`}>{active ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}</span>
                          {o.name}
                        </span>
                        {Number(o.priceDelta) !== 0 ? <span className="text-[11px] font-medium text-slate-500">{Number(o.priceDelta) > 0 ? '+' : '−'}{inr(Math.abs(Number(o.priceDelta)))}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
        <div className="grid grid-cols-[140px_1fr] gap-3">
          <Field label="Quantity">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease quantity"><Minus className="h-4 w-4" /></Button>
              <span className="flex-1 text-center text-sm font-bold text-slate-900">{qty}</span>
              <Button variant="outline" size="icon" onClick={() => setQty((q) => Math.min(20, q + 1))} aria-label="Increase quantity"><Plus className="h-4 w-4" /></Button>
            </div>
          </Field>
          <Field label="Special request (optional)"><Textarea rows={2} className="min-h-9" maxLength={300} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. less spicy, no onion" /></Field>
        </div>
        <ErrorNote error={error ? new Error(error) : null} />
      </div>
    </Modal>
  );
}
