'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowLeft, Ban, BadgePercent, CheckCircle2, ChefHat, CircleDollarSign, Clock, CreditCard, History, MapPin, Play, RefreshCw, RotateCcw, Send, StickyNote, Undo2, User, Utensils,
} from 'lucide-react';
import { api, uid } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtDateTime, fmtTime, inr, statusTone, titleCase } from '@/lib/format';
import {
  AccessDenied, Button, Card, CardHeader, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader, Select, StatusBadge, Textarea,
} from '@/components/ui';

interface Modifier { id: string; groupName: string; optionName: string; priceDelta: number }
interface OrderItem {
  id: string; itemName: string; itemSku?: string | null; isVeg: boolean; unitPrice: number; quantity: number;
  modifiersAmount: number; grossAmount: number; discountAmount: number; netAmount: number; taxRate: number; taxAmount: number; lineTotal: number;
  instructions?: string | null; status: string; inventoryState: string; cancelReason?: string | null; createdAt: string; readyAt?: string | null;
  modifiers: Modifier[];
}
interface StatusEvent { id: string; fromStatus?: string | null; toStatus: string; reason?: string | null; createdAt: string; changedByUserId?: string | null; orderItemId?: string | null }
interface Payment { id: string; amount: number; refundedAmount: number; method: string; status: string; referenceNo?: string | null; notes?: string | null; createdAt: string }
interface Refund { id: string; refundNumber: string; orderId: string; paymentId?: string | null; amount: number; reason: string; method: string; status: string; decisionNote?: string | null; createdAt: string; decidedAt?: string | null; requestedByUserId?: string | null; approvedByUserId?: string | null }
interface TicketItem { id: string; status: string; orderItem?: { id: string; itemName: string; quantity: number; instructions?: string | null; modifiers?: { id: string; groupName: string; optionName: string }[] } }
interface Ticket { id: string; ticketNumber: string; status: string; station?: { id: string; name: string; code: string }; items: TicketItem[]; createdAt: string; acceptedAt?: string | null; startedAt?: string | null; readyAt?: string | null }
interface Order {
  id: string; orderNumber: string; outletId: string; channel: string; status: string; paymentStatus: string;
  tableId?: string | null; tableName?: string | null; customerName?: string | null; customerPhone?: string | null; guestCount?: number | null;
  orderNote?: string | null; subtotal: number; discountTotal: number; discountType?: string | null; discountValue?: number | null; discountReason?: string | null;
  taxTotal: number; roundOff: number; grandTotal: number; paidTotal: number; refundTotal: number; estimatedCost?: number;
  placedAt: string; confirmedAt?: string | null; readyAt?: string | null; servedAt?: string | null; completedAt?: string | null; cancelledAt?: string | null; cancelReason?: string | null;
  outlet?: { id: string; name: string; code: string };
  table?: { id: string; name: string; section?: string | null } | null;
  items: OrderItem[]; statusEvents: StatusEvent[]; payments: Payment[]; refunds: Refund[]; kitchenTickets: Ticket[];
}

const NEXT_STATUS: Record<string, { status: string; label: string; icon: 'play' | 'check' }[]> = {
  NEW: [],
  CONFIRMED: [{ status: 'IN_PROGRESS', label: 'Start preparing', icon: 'play' }],
  IN_PROGRESS: [{ status: 'READY', label: 'Mark ready', icon: 'check' }],
  READY: [{ status: 'SERVED', label: 'Mark served', icon: 'check' }, { status: 'COMPLETED', label: 'Complete order', icon: 'check' }],
  SERVED: [{ status: 'COMPLETED', label: 'Complete order', icon: 'check' }],
};

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id as string;
  const router = useRouter();
  const qc = useQueryClient();
  const { can } = useAuth();

  const { data: order, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.get<Order>(`/orders/${id}`),
    enabled: !!id,
    refetchInterval: 20_000,
  });

  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  // Cancel order modal
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  // Cancel item modal
  const [cancelItem, setCancelItem] = useState<OrderItem | null>(null);
  const [cancelItemReason, setCancelItemReason] = useState('');
  // Discount modal
  const [discOpen, setDiscOpen] = useState(false);
  const [discType, setDiscType] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [discValue, setDiscValue] = useState('');
  const [discReason, setDiscReason] = useState('');
  // Payment form
  const [payRows, setPayRows] = useState<{ method: string; amount: string; referenceNo: string }[]>([{ method: 'CASH', amount: '', referenceNo: '' }]);
  const payIdem = useRef<{ sig: string; key: string } | null>(null);
  // Refund modal
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundMethod, setRefundMethod] = useState('CASH');
  const [refundPaymentId, setRefundPaymentId] = useState('');
  // Refund decision
  const [decisionRefund, setDecisionRefund] = useState<Refund | null>(null);
  const [decisionType, setDecisionType] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [decisionNote, setDecisionNote] = useState('');

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ['order', id] });
    await qc.invalidateQueries({ queryKey: ['orders'] });
    await qc.invalidateQueries({ queryKey: ['kds'] });
    await qc.invalidateQueries({ queryKey: ['refunds'] });
  };

  const run = async (key: string, fn: () => Promise<unknown>, successMsg?: string) => {
    setBusy(key);
    setActionError(null);
    try {
      await fn();
      await invalidate();
      await refetch();
      if (successMsg) toast.success(successMsg);
      return true;
    } catch (e) {
      setActionError(e);
      toast.error(errMsg(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const balance = useMemo(() => (order ? Math.max(0, Number(order.grandTotal) - Number(order.paidTotal)) : 0), [order]);
  const refundable = useMemo(() => (order ? Math.max(0, Number(order.paidTotal) - Number(order.refundTotal)) : 0), [order]);

  if (isLoading) return <LoadingBlock label="Loading order…" />;
  if (error || !order) return <div className="space-y-3"><ErrorBlock error={error ?? new Error('Order not found')} onRetry={() => refetch()} /><Link href="/orders" className="inline-block text-sm text-orange-700 hover:underline">← Back to orders</Link></div>;

  const outletScoped = order.outletId;
  const canManage = can('orders:manage', outletScoped);
  const canCancel = can('orders:cancel', outletScoped);
  const canDiscount = can('orders:discount', outletScoped);
  const canPay = can('payments:create', outletScoped);
  const canRequestRefund = can('payments:refund_request', outletScoped);
  const canApproveRefund = can('payments:refund_approve', outletScoped);
  const canKitchen = can('kitchen:update', outletScoped);

  const isTerminal = order.status === 'COMPLETED' || order.status === 'CANCELLED';
  const activeItems = order.items.filter((i) => i.status !== 'CANCELLED');
  const cancellable = (s: string) => ['PENDING', 'ACCEPTED', 'IN_PROGRESS'].includes(s);
  const canCancelItems = canCancel && !isTerminal && Number(order.paidTotal) <= 0;
  const nextSteps = NEXT_STATUS[order.status] ?? [];
  const hasBalance = balance > 0.02 && !isTerminal;
  const canApplyDiscount = canDiscount && !isTerminal && Number(order.paidTotal) <= 0 && activeItems.length > 0 && order.status !== 'COMPLETED';
  const canAddPayment = canPay && hasBalance && order.status !== 'COMPLETED';

  const submitCancel = async () => {
    if (cancelReason.trim().length < 3) { toast.error('Provide a cancellation reason (min 3 characters).'); return; }
    const ok = await run('cancel', () => api.post(`/orders/${id}/cancel`, { reason: cancelReason.trim() }), 'Order cancelled');
    if (ok) { setCancelOpen(false); setCancelReason(''); }
  };

  const submitCancelItem = async () => {
    if (!cancelItem) return;
    if (cancelItemReason.trim().length < 3) { toast.error('Provide a reason (min 3 characters).'); return; }
    const ok = await run(`item-${cancelItem.id}`, () => api.post(`/orders/${id}/items/${cancelItem.id}/cancel`, { reason: cancelItemReason.trim() }), 'Item cancelled');
    if (ok) { setCancelItem(null); setCancelItemReason(''); }
  };

  const submitDiscount = async () => {
    const val = Number(discValue);
    if (!(val > 0)) { toast.error('Enter a discount value greater than zero.'); return; }
    if (discType === 'PERCENT' && val > 100) { toast.error('Percentage cannot exceed 100%.'); return; }
    if (discReason.trim().length < 2) { toast.error('A reason is required.'); return; }
    const ok = await run('discount', () => api.post(`/orders/${id}/discount`, { type: discType, value: val, reason: discReason.trim() }), 'Discount applied');
    if (ok) { setDiscOpen(false); setDiscValue(''); setDiscReason(''); }
  };

  const submitPayment = async () => {
    const entries = payRows.map((r) => ({ method: r.method, amount: Number(r.amount), referenceNo: r.referenceNo.trim() || null })).filter((r) => r.amount > 0);
    if (entries.length === 0) { toast.error('Enter a payment amount.'); return; }
    const total = entries.reduce((a, e) => a + e.amount, 0);
    if (total > balance + 0.005) { toast.error(`Payment total exceeds the balance due (${inr(balance)}).`); return; }
    const sig = JSON.stringify(entries);
    if (!payIdem.current || payIdem.current.sig !== sig) payIdem.current = { sig, key: `pay-${uid()}` };
    const ok = await run('pay', () => api.post(`/orders/${id}/payments`, { payments: entries, idempotencyKey: payIdem.current!.key }), 'Payment recorded');
    if (ok) { setPayRows([{ method: 'CASH', amount: '', referenceNo: '' }]); payIdem.current = null; }
  };

  const submitRefund = async () => {
    const amt = Number(refundAmount);
    if (!(amt > 0)) { toast.error('Enter a refund amount.'); return; }
    if (amt > refundable + 0.005) { toast.error(`Refund cannot exceed the refundable balance (${inr(refundable)}).`); return; }
    if (refundReason.trim().length < 3) { toast.error('Provide a refund reason.'); return; }
    const ok = await run('refund', () => api.post('/refunds', { orderId: id, paymentId: refundPaymentId || null, amount: amt, reason: refundReason.trim(), method: refundMethod }), 'Refund request submitted for approval');
    if (ok) { setRefundOpen(false); setRefundAmount(''); setRefundReason(''); setRefundPaymentId(''); }
  };

  const submitDecision = async () => {
    if (!decisionRefund) return;
    const ok = await run(`decide-${decisionRefund.id}`, () => api.post(`/refunds/${decisionRefund.id}/decision`, { decision: decisionType, note: decisionNote.trim() || null }), decisionType === 'APPROVE' ? 'Refund approved and processed' : 'Refund rejected');
    if (ok) { setDecisionRefund(null); setDecisionNote(''); }
  };

  const ticketAction = async (ticket: Ticket, action: 'accept' | 'start' | 'ready') => {
    await run(`ticket-${ticket.id}-${action}`, () => api.post(`/kitchen/tickets/${ticket.id}/${action}`), `Ticket ${ticket.ticketNumber} ${action === 'ready' ? 'marked ready' : action === 'accept' ? 'accepted' : 'started'}`);
  };

  return (
    <div>
      <div className="mb-3">
        <Link href="/orders" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-orange-700">
          <ArrowLeft className="h-3.5 w-3.5" /> All orders
        </Link>
      </div>

      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2.5">
            {order.orderNumber}
            <StatusBadge status={order.status} />
            <StatusBadge status={order.paymentStatus} />
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span>{order.outlet?.name} ({order.outlet?.code})</span>
            <span>· {titleCase(order.channel)}</span>
            {order.tableName || order.table?.name ? <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{order.tableName ?? order.table?.name}{order.table?.section ? ` · ${order.table.section}` : ''}</span> : null}
            <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{fmtDateTime(order.placedAt)}</span>
            {order.customerName ? <span className="inline-flex items-center gap-1"><User className="h-3 w-3" />{order.customerName}{order.customerPhone ? ` · ${order.customerPhone}` : ''}</span> : null}
            {order.guestCount ? <span>{order.guestCount} guests</span> : null}
          </span>
        }
        actions={
          <Button variant="outline" onClick={() => refetch()} loading={isFetching}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      {order.status === 'CANCELLED' ? (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <b>Order cancelled</b>{order.cancelReason ? ` — ${order.cancelReason}` : ''} {order.cancelledAt ? <span className="text-xs text-rose-600">({fmtDateTime(order.cancelledAt)})</span> : null}
        </div>
      ) : null}
      {order.orderNote ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <StickyNote className="mt-0.5 h-4 w-4 shrink-0" /> <span><b>Order note:</b> {order.orderNote}</span>
        </div>
      ) : null}

      <ErrorNote error={actionError} className="mb-4" />

      <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
        {/* Left: items, tickets, timeline */}
        <div className="space-y-5">
          <Card>
            <CardHeader title={`Items (${activeItems.length})`} subtitle={activeItems.length !== order.items.length ? `${order.items.length - activeItems.length} cancelled` : undefined} />
            <div className="divide-y divide-slate-100">
              {order.items.map((it) => {
                const cancelled = it.status === 'CANCELLED';
                return (
                  <div key={it.id} className={`flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between ${cancelled ? 'bg-slate-50/70' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`inline-block h-3 w-3 shrink-0 rounded-sm ring-1 ${it.isVeg ? 'bg-emerald-500 ring-emerald-600' : 'bg-rose-500 ring-rose-600'}`} />
                        <span className={`text-sm font-semibold ${cancelled ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{it.itemName}</span>
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-600">× {it.quantity}</span>
                        <StatusBadge status={it.status} />
                      </div>
                      {it.modifiers?.length > 0 ? (
                        <div className="mt-1 pl-5 text-xs text-slate-500">
                          {it.modifiers.map((m) => (
                            <span key={m.id} className="mr-2 inline-block">
                              {m.groupName}: <span className="text-slate-700">{m.optionName}</span>{Number(m.priceDelta) !== 0 ? ` (+${inr(m.priceDelta)})` : ''}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {it.instructions ? <div className="mt-1 flex items-start gap-1 pl-5 text-xs italic text-amber-700"><StickyNote className="mt-0.5 h-3 w-3 shrink-0" />{it.instructions}</div> : null}
                      {cancelled && it.cancelReason ? <div className="mt-1 pl-5 text-xs text-rose-600">Cancelled: {it.cancelReason}</div> : null}
                      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 pl-5 text-[11px] text-slate-400">
                        <span>{it.quantity} × {inr(it.unitPrice)}{Number(it.modifiersAmount) !== 0 ? ` + mods ${inr(it.modifiersAmount)}` : ''}</span>
                        <span>Tax {Number(it.taxRate)}% = {inr(it.taxAmount)}</span>
                        {Number(it.discountAmount) > 0 ? <span className="text-emerald-600">Discount −{inr(it.discountAmount)}</span> : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-row items-center gap-3 pl-5 sm:flex-col sm:items-end sm:pl-0">
                      <span className={`text-sm font-bold tabular-nums ${cancelled ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{inr(it.lineTotal)}</span>
                      {canCancelItems && cancellable(it.status) ? (
                        <Button variant="ghost" size="sm" className="text-rose-600 hover:bg-rose-50 hover:text-rose-700" onClick={() => { setCancelItem(it); setCancelItemReason(''); }}>
                          <Ban className="h-3.5 w-3.5" /> Cancel item
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Kitchen tickets */}
          {order.kitchenTickets?.length > 0 ? (
            <Card>
              <CardHeader title="Kitchen tickets" subtitle="Station routing and preparation progress" />
              <div className="grid gap-3 p-4 sm:grid-cols-2">
                {order.kitchenTickets.map((t) => (
                  <div key={t.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900"><ChefHat className="h-4 w-4 text-orange-600" />{t.ticketNumber}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">{t.station?.name} · {t.station?.code}</div>
                      </div>
                      <StatusBadge status={t.status} />
                    </div>
                    <ul className="mt-2.5 space-y-1.5">
                      {t.items.map((ti) => (
                        <li key={ti.id} className={`flex items-center justify-between gap-2 text-xs ${ti.status === 'CANCELLED' ? 'text-slate-400 line-through' : 'text-slate-700'}`}>
                          <span className="truncate">{ti.orderItem?.itemName ?? 'Item'} × {ti.orderItem?.quantity ?? 1}</span>
                          <StatusBadge status={ti.status} />
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px] text-slate-400">
                      {t.acceptedAt ? <span>Accepted {fmtTime(t.acceptedAt)}</span> : null}
                      {t.startedAt ? <span>· Started {fmtTime(t.startedAt)}</span> : null}
                      {t.readyAt ? <span>· Ready {fmtTime(t.readyAt)}</span> : null}
                    </div>
                    {canKitchen && !['READY', 'CANCELLED'].includes(t.status) ? (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {t.status === 'PENDING' ? <Button size="sm" variant="outline" loading={busy === `ticket-${t.id}-accept`} onClick={() => ticketAction(t, 'accept')}>Accept</Button> : null}
                        {(t.status === 'PENDING' || t.status === 'IN_PROGRESS' || t.status === 'PARTIALLY_READY') ? (
                          <Button size="sm" variant="outline" loading={busy === `ticket-${t.id}-start`} disabled={t.items.every((ti) => ti.status !== 'ACCEPTED')} onClick={() => ticketAction(t, 'start')}>Start</Button>
                        ) : null}
                        <Button size="sm" loading={busy === `ticket-${t.id}-ready`} disabled={t.items.some((ti) => ti.status === 'PENDING')} onClick={() => ticketAction(t, 'ready')}>Mark ready</Button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          {/* Timeline */}
          <Card>
            <CardHeader title={<span className="inline-flex items-center gap-1.5"><History className="h-4 w-4 text-slate-400" />Status history</span>} subtitle="Append-only audit of order status changes" />
            <ol className="space-y-0 p-4">
              {order.statusEvents.map((ev, idx) => (
                <li key={ev.id} className="relative flex gap-3 pb-4 last:pb-0">
                  {idx < order.statusEvents.length - 1 ? <span className="absolute left-[7px] top-4 h-full w-px bg-slate-200" /> : null}
                  <span className="relative mt-1 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border-2 border-white bg-orange-500 ring-1 ring-orange-200" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {ev.fromStatus ? <><StatusBadge status={ev.fromStatus} /><span className="text-slate-400">→</span></> : null}
                      <StatusBadge status={ev.toStatus} />
                      <span className="ml-1 text-slate-400">{fmtDateTime(ev.createdAt)}</span>
                    </div>
                    {ev.reason ? <div className="mt-0.5 text-xs text-slate-600">{ev.reason}</div> : null}
                  </div>
                </li>
              ))}
              {order.statusEvents.length === 0 ? <li className="text-xs text-slate-400">No status events recorded.</li> : null}
            </ol>
          </Card>
        </div>

        {/* Right: actions, summary, payments, refunds */}
        <div className="space-y-5">
          {/* Actions */}
          <Card>
            <CardHeader title="Actions" />
            <div className="space-y-2 p-4">
              {order.status === 'NEW' && canManage ? (
                <Button className="w-full" loading={busy === 'confirm'} onClick={() => run('confirm', () => api.post(`/orders/${id}/confirm`, {}), 'Order confirmed and sent to kitchen')}>
                  <Send className="h-4 w-4" /> Confirm order
                </Button>
              ) : null}
              {nextSteps.map((s) => {
                const disabled = s.status === 'READY' && activeItems.some((i) => i.status !== 'READY' && i.status !== 'SERVED');
                const disabled2 = s.status === 'COMPLETED' && Number(order.paidTotal) + 0.02 < Number(order.grandTotal);
                return (
                  <Button
                    key={s.status}
                    className="w-full"
                    variant={s.status === 'COMPLETED' ? 'success' : 'primary'}
                    disabled={(!canManage && !canCancel) || disabled || disabled2}
                    loading={busy === `status-${s.status}`}
                    onClick={() => run(`status-${s.status}`, () => api.patch(`/orders/${id}/status`, { status: s.status }), `Order marked ${titleCase(s.status)}`)}
                    title={disabled ? 'All active items must be ready first' : disabled2 ? 'Collect full payment before completing' : undefined}
                  >
                    {s.icon === 'play' ? <Play className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />} {s.label}
                  </Button>
                );
              })}
              {nextSteps.some((s) => s.status === 'READY') && activeItems.some((i) => i.status !== 'READY' && i.status !== 'SERVED') ? (
                <p className="text-[11px] text-amber-700">“Mark ready” unlocks when every active item is READY (update from KDS or kitchen tickets).</p>
              ) : null}
              {nextSteps.some((s) => s.status === 'COMPLETED') && Number(order.paidTotal) + 0.02 < Number(order.grandTotal) ? (
                <p className="text-[11px] text-amber-700">Collect {inr(balance)} before completing this order.</p>
              ) : null}
              {order.status === 'NEW' && !canManage ? (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">This order is awaiting confirmation by a manager or floor staff.</p>
              ) : null}
              {canApplyDiscount ? (
                <Button variant="outline" className="w-full" onClick={() => { setDiscOpen(true); setDiscType((order.discountType as 'PERCENT' | 'AMOUNT') ?? 'PERCENT'); setDiscValue(order.discountValue ? String(order.discountValue) : ''); setDiscReason(order.discountReason ?? ''); }}>
                  <BadgePercent className="h-4 w-4" /> {order.discountTotal > 0 ? 'Change discount' : 'Apply discount'}
                </Button>
              ) : null}
              {canCancel && !isTerminal ? (
                <Button variant="danger" className="w-full" onClick={() => { setCancelOpen(true); setCancelReason(''); }}>
                  <Ban className="h-4 w-4" /> Cancel order
                </Button>
              ) : null}
              {isTerminal ? <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">This order is {order.status.toLowerCase()} and locked for edits.</p> : null}
            </div>
          </Card>

          {/* Bill summary */}
          <Card>
            <CardHeader title="Bill summary" />
            <div className="space-y-1.5 p-4 text-sm">
              <Row label="Subtotal" value={inr(order.subtotal)} />
              {Number(order.discountTotal) > 0 ? (
                <Row label={<span>Discount{order.discountReason ? <span className="block text-[11px] text-slate-400">{titleCase(order.discountType ?? '')} {order.discountValue ?? ''} · {order.discountReason}</span> : null}</span>} value={<span className="text-emerald-700">− {inr(order.discountTotal)}</span>} />
              ) : null}
              <Row label="Tax" value={inr(order.taxTotal)} />
              {Number(order.roundOff) !== 0 ? <Row label="Round off" value={inr(order.roundOff)} /> : null}
              <div className="mt-1 flex items-center justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
                <span>Grand total</span><span className="tabular-nums">{inr(order.grandTotal)}</span>
              </div>
              <Row label="Paid" value={<span className="font-semibold text-emerald-700">{inr(order.paidTotal)}</span>} />
              {Number(order.refundTotal) > 0 ? <Row label="Refunded" value={<span className="font-semibold text-rose-600">{inr(order.refundTotal)}</span>} /> : null}
              {!isTerminal || hasBalance ? (
                <div className={`mt-1 flex items-center justify-between rounded-lg px-3 py-2 text-sm font-bold ${hasBalance ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>
                  <span>{hasBalance ? 'Balance due' : 'Fully paid'}</span><span className="tabular-nums">{inr(balance)}</span>
                </div>
              ) : null}
            </div>
          </Card>

          {/* Payments */}
          <Card>
            <CardHeader title={<span className="inline-flex items-center gap-1.5"><CreditCard className="h-4 w-4 text-slate-400" />Payments</span>} subtitle={`${order.payments.length} recorded`} />
            <div className="p-4">
              {order.payments.length === 0 ? (
                <p className="mb-3 text-xs text-slate-400">No payments collected yet.</p>
              ) : (
                <ul className="mb-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {order.payments.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div>
                        <span className="font-semibold text-slate-800">{p.method}</span>
                        {p.referenceNo ? <span className="ml-1.5 text-slate-400">#{p.referenceNo}</span> : null}
                        <div className="text-[10px] text-slate-400">{fmtTime(p.createdAt)}{Number(p.refundedAmount) > 0 ? ` · refunded ${inr(p.refundedAmount)}` : ''}</div>
                      </div>
                      <span className="font-semibold tabular-nums text-slate-800">{inr(p.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}

              {canAddPayment ? (
                <div className="space-y-2.5 rounded-lg bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-700">Collect payment <span className="font-normal text-slate-400">· balance {inr(balance)}</span></p>
                  {payRows.map((row, idx) => (
                    <div key={idx} className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2">
                      <div className="grid grid-cols-[1fr_1fr] gap-1.5">
                        <Select value={row.method} onChange={(e) => setPayRows((prev) => prev.map((r, i) => (i === idx ? { ...r, method: e.target.value } : r)))}>
                          {['CASH', 'UPI', 'CARD', 'OTHER'].map((m) => <option key={m} value={m}>{m}</option>)}
                        </Select>
                        <Input type="number" min={0} step="0.01" placeholder="Amount" value={row.amount} onChange={(e) => setPayRows((prev) => prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r)))} />
                      </div>
                      <div className="flex gap-1.5">
                        <Input placeholder="Reference no. (optional)" value={row.referenceNo} onChange={(e) => setPayRows((prev) => prev.map((r, i) => (i === idx ? { ...r, referenceNo: e.target.value } : r)))} />
                        {payRows.length > 1 ? (
                          <Button variant="ghost" size="icon" onClick={() => setPayRows((prev) => prev.filter((_, i) => i !== idx))} aria-label="Remove payment row"><Ban className="h-4 w-4" /></Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                  <div className="flex gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => setPayRows((prev) => [...prev, { method: 'UPI', amount: '', referenceNo: '' }])}>+ Split payment</Button>
                    <Button variant="ghost" size="sm" onClick={() => setPayRows((prev) => prev.map((r, i) => (i === 0 ? { ...r, amount: balance.toFixed(2) } : r)))}>Fill balance</Button>
                  </div>
                  <Button className="w-full" onClick={submitPayment} loading={busy === 'pay'}>
                    <CircleDollarSign className="h-4 w-4" /> Record payment
                  </Button>
                  <p className="text-[10px] leading-snug text-slate-400">Cash payments require an open cash session for this outlet (open one under Finance → Cash).</p>
                </div>
              ) : !hasBalance && order.payments.length > 0 ? (
                <p className="text-xs font-medium text-emerald-700">Payment complete.</p>
              ) : null}
            </div>
          </Card>

          {/* Refunds */}
          <Card>
            <CardHeader
              title={<span className="inline-flex items-center gap-1.5"><Undo2 className="h-4 w-4 text-slate-400" />Refunds</span>}
              subtitle={refundable > 0 ? `${inr(refundable)} refundable` : undefined}
              actions={canRequestRefund && refundable > 0.02 ? <Button size="sm" variant="outline" onClick={() => { setRefundOpen(true); setRefundAmount(refundable.toFixed(2)); setRefundReason(''); setRefundPaymentId(''); setRefundMethod('CASH'); }}><RotateCcw className="h-3.5 w-3.5" /> Request</Button> : null}
            />
            <div className="p-4">
              {order.refunds.length === 0 ? (
                <p className="text-xs text-slate-400">No refunds requested for this order.</p>
              ) : (
                <ul className="space-y-2">
                  {order.refunds.map((r) => (
                    <li key={r.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">{r.refundNumber} · {inr(r.amount)} via {r.method}</span>
                        <StatusBadge status={r.status} />
                      </div>
                      <div className="mt-1 text-slate-600">{r.reason}</div>
                      {r.decisionNote ? <div className="mt-1 text-[11px] text-slate-400">Decision note: {r.decisionNote}</div> : null}
                      <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                        <span>Requested {fmtDateTime(r.createdAt)}</span>
                        {canApproveRefund && r.status === 'PENDING' ? (
                          <span className="flex gap-1">
                            <Button size="sm" variant="success" onClick={() => { setDecisionRefund(r); setDecisionType('APPROVE'); setDecisionNote(''); }}>Approve</Button>
                            <Button size="sm" variant="danger" onClick={() => { setDecisionRefund(r); setDecisionType('REJECT'); setDecisionNote(''); }}>Reject</Button>
                          </span>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-[10px] leading-snug text-slate-400">Refunds need a second approver with refund approval rights; requesters cannot approve their own refunds.</p>
            </div>
          </Card>
        </div>
      </div>

      {/* Cancel order modal */}
      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel order" description="Cancelling releases any reserved stock. This cannot be undone." footer={<><Button variant="outline" onClick={() => setCancelOpen(false)}>Keep order</Button><Button variant="danger" loading={busy === 'cancel'} onClick={submitCancel}><Ban className="h-4 w-4" /> Cancel order</Button></>}>
        <Field label="Cancellation reason" required hint="Recorded in the status history and audit log.">
          <Textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. Guest left before service" />
        </Field>
      </Modal>

      {/* Cancel item modal */}
      <Modal open={!!cancelItem} onClose={() => setCancelItem(null)} title={cancelItem ? `Cancel “${cancelItem.itemName}”?` : 'Cancel item'} description="Stock reserved for this item is released. If payment was already collected, use a refund instead." footer={<><Button variant="outline" onClick={() => setCancelItem(null)}>Keep item</Button><Button variant="danger" loading={busy === `item-${cancelItem?.id}`} onClick={submitCancelItem}><Ban className="h-4 w-4" /> Cancel item</Button></>}>
        <Field label="Reason" required>
          <Textarea value={cancelItemReason} onChange={(e) => setCancelItemReason(e.target.value)} placeholder="e.g. Guest changed their mind" />
        </Field>
      </Modal>

      {/* Discount modal */}
      <Modal open={discOpen} onClose={() => setDiscOpen(false)} title="Apply discount" description="The bill is recalculated per item. Discounts are recorded with your user and reason." footer={<><Button variant="outline" onClick={() => setDiscOpen(false)}>Cancel</Button><Button loading={busy === 'discount'} onClick={submitDiscount}><BadgePercent className="h-4 w-4" /> Apply discount</Button></>}>
        <div className="space-y-3">
          <div className="grid grid-cols-[130px_1fr] gap-2">
            <Field label="Type"><Select value={discType} onChange={(e) => setDiscType(e.target.value as 'PERCENT' | 'AMOUNT')}><option value="PERCENT">Percent %</option><option value="AMOUNT">Amount ₹</option></Select></Field>
            <Field label="Value" required><Input type="number" min={0} step="0.01" value={discValue} onChange={(e) => setDiscValue(e.target.value)} /></Field>
          </div>
          <Field label="Reason" required><Input value={discReason} onChange={(e) => setDiscReason(e.target.value)} placeholder="e.g. Service delay recovery" /></Field>
          <p className="text-[11px] text-slate-400">Discount limits and roles are enforced by the server according to outlet settings.</p>
        </div>
      </Modal>

      {/* Refund request modal */}
      <Modal open={refundOpen} onClose={() => setRefundOpen(false)} title="Request refund" description="The refund stays pending until a different user with approval rights approves it." footer={<><Button variant="outline" onClick={() => setRefundOpen(false)}>Cancel</Button><Button loading={busy === 'refund'} onClick={submitRefund}><Undo2 className="h-4 w-4" /> Submit request</Button></>}>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Amount (₹)" required><Input type="number" min={0} step="0.01" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} /></Field>
            <Field label="Refund method"><Select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)}>{['CASH', 'UPI', 'CARD', 'OTHER'].map((m) => <option key={m} value={m}>{m}</option>)}</Select></Field>
          </div>
          <Field label="Against payment (optional)" hint="Leave blank to refund against the order.">
            <Select value={refundPaymentId} onChange={(e) => setRefundPaymentId(e.target.value)}>
              <option value="">Order-level</option>
              {order.payments.map((p) => <option key={p.id} value={p.id}>{p.method} · {inr(p.amount)} · {fmtTime(p.createdAt)}</option>)}
            </Select>
          </Field>
          <Field label="Reason" required><Textarea value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="e.g. Dish not to expectation, bill adjusted" /></Field>
          <p className="text-[11px] text-slate-400">Refundable now: <b>{inr(refundable)}</b>. Cash refunds are recorded against the approver’s open cash session.</p>
        </div>
      </Modal>

      {/* Refund decision modal */}
      <Modal open={!!decisionRefund} onClose={() => setDecisionRefund(null)} title={decisionType === 'APPROVE' ? 'Approve refund' : 'Reject refund'} description={decisionRefund ? `${decisionRefund.refundNumber} · ${inr(decisionRefund.amount)} · ${decisionRefund.reason}` : ''} footer={<><Button variant="outline" onClick={() => setDecisionRefund(null)}>Cancel</Button><Button variant={decisionType === 'APPROVE' ? 'success' : 'danger'} loading={busy === `decide-${decisionRefund?.id}`} onClick={submitDecision}>{decisionType === 'APPROVE' ? 'Approve & process' : 'Reject refund'}</Button></>}>
        <Field label="Decision note (optional)">
          <Textarea value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} placeholder="Optional note recorded with the decision" />
        </Field>
      </Modal>
    </div>
  );
}

function Row({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 text-slate-600">
      <span className="min-w-0">{label}</span>
      <span className="shrink-0 tabular-nums text-slate-800">{value}</span>
    </div>
  );
}
