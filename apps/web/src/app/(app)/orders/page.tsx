'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus, RefreshCw, Search } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDateTime, inr, titleCase } from '@/lib/format';
import { AccessDenied, Button, Card, EmptyState, ErrorBlock, Input, LoadingBlock, PageHeader, Select, StatusBadge, Table, Td, Th } from '@/components/ui';

interface OrderRow {
  id: string; orderNumber: string; outletId: string; channel: string; status: string; paymentStatus: string;
  tableName?: string | null; customerName?: string | null; customerPhone?: string | null;
  subtotal: number; discountTotal: number; taxTotal: number; grandTotal: number; paidTotal: number; refundTotal: number;
  placedAt: string; createdAt: string;
  outlet?: { id: string; name: string; code: string };
  table?: { id: string; name: string } | null;
  items?: { id: string; itemName: string; quantity: number; status: string }[];
  _count?: { items: number };
}

const STATUS_OPTIONS = ['NEW', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'];
const PAY_OPTIONS = ['UNPAID', 'PARTIAL', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const CHANNELS = ['DINE_IN', 'TAKEAWAY', 'QR'];

export default function OrdersPage() {
  const { can, outletId } = useAuth();
  const allowed = can('orders:read');
  const [status, setStatus] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);
  const [page, setPage] = useState(1);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['orders', outletId, status, paymentStatus, channel, search, activeOnly, page],
    queryFn: () =>
      api.page<OrderRow>(
        `/orders${qs({
          outletId: outletId ?? undefined,
          status: status || undefined,
          paymentStatus: paymentStatus || undefined,
          channel: channel || undefined,
          search: search || undefined,
          active: activeOnly ? 'true' : undefined,
          page,
          pageSize: 20,
        })}`,
      ),
    enabled: allowed,
    placeholderData: (prev) => prev,
  });

  const meta = data?.meta ?? {};
  const total = Number(meta.total ?? 0);
  const totalPages = Math.max(1, Number(meta.totalPages ?? Math.ceil(total / 20)));
  const rows = data?.data ?? [];

  const clearFilters = () => {
    setStatus('');
    setPaymentStatus('');
    setChannel('');
    setSearch('');
    setSearchInput('');
    setActiveOnly(false);
    setPage(1);
  };
  const hasFilters = status || paymentStatus || channel || search || activeOnly;
  const summary = useMemo(() => rows.reduce((a, r) => ({ total: a.total + Number(r.grandTotal ?? 0), unpaid: a.unpaid + (Number(r.grandTotal ?? 0) - Number(r.paidTotal ?? 0) > 0.02 && r.status !== 'CANCELLED' ? 1 : 0) }), { total: 0, unpaid: 0 }), [rows]);

  if (!allowed) return <AccessDenied permission="orders:read" />;

  return (
    <div>
      <PageHeader
        title="Orders"
        subtitle="Every order across channels — search, filter and open the bill."
        actions={
          <>
            <Button variant="outline" onClick={() => refetch()} loading={isFetching}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            {can('pos:operate') ? (
              <Link href="/pos">
                <Button><Plus className="h-4 w-4" /> New order</Button>
              </Link>
            ) : null}
          </>
        }
      />

      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <form
            className="relative min-w-[220px] flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setSearch(searchInput.trim());
            }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search order no., customer, phone, table…" className="pl-9" />
          </form>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-auto min-w-[140px]">
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>
          <Select value={paymentStatus} onChange={(e) => { setPaymentStatus(e.target.value); setPage(1); }} className="w-auto min-w-[140px]">
            <option value="">All payments</option>
            {PAY_OPTIONS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>
          <Select value={channel} onChange={(e) => { setChannel(e.target.value); setPage(1); }} className="w-auto min-w-[120px]">
            <option value="">All channels</option>
            {CHANNELS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>
          <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-600">
            <input type="checkbox" checked={activeOnly} onChange={(e) => { setActiveOnly(e.target.checked); setPage(1); }} className="h-3.5 w-3.5 accent-orange-600" />
            Open only
          </label>
          {hasFilters ? (
            <Button variant="ghost" onClick={clearFilters}>Clear</Button>
          ) : null}
        </div>
      </Card>

      <Card>
        {isLoading ? (
          <LoadingBlock label="Loading orders…" />
        ) : error ? (
          <ErrorBlock error={error} onRetry={() => refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No orders found"
            hint={hasFilters ? 'Try clearing filters or widening the search.' : 'Orders created from POS or table QR codes will appear here.'}
            action={hasFilters ? <Button variant="outline" onClick={clearFilters}>Clear filters</Button> : null}
          />
        ) : (
          <>
            <Table
              colSpan={8}
              head={
                <tr>
                  <Th>Order</Th>
                  <Th>Placed</Th>
                  <Th>Channel / Table</Th>
                  <Th>Customer</Th>
                  <Th>Status</Th>
                  <Th>Payment</Th>
                  <Th className="text-right">Total</Th>
                  <Th className="text-right">Balance</Th>
                </tr>
              }
            >
              {rows.map((o) => {
                const balance = Math.max(0, Number(o.grandTotal) - Number(o.paidTotal));
                return (
                  <tr key={o.id} className="cursor-pointer hover:bg-orange-50/40">
                    <Td>
                      <Link href={`/orders/${o.id}`} className="font-semibold text-orange-700 hover:underline">{o.orderNumber}</Link>
                      <div className="text-[11px] text-slate-400">{o.outlet?.code ?? o.outlet?.name ?? ''}</div>
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(o.placedAt)}</Td>
                    <Td className="text-xs">
                      <div className="font-medium text-slate-700">{titleCase(o.channel)}</div>
                      {o.tableName || o.table?.name ? <div className="text-[11px] text-slate-400">{o.tableName ?? o.table?.name}</div> : null}
                    </Td>
                    <Td className="text-xs">
                      {o.customerName ? <div className="font-medium text-slate-700">{o.customerName}</div> : <span className="text-slate-400">Walk-in</span>}
                      {o.customerPhone ? <div className="text-[11px] text-slate-400">{o.customerPhone}</div> : null}
                    </Td>
                    <Td><StatusBadge status={o.status} /></Td>
                    <Td><StatusBadge status={o.paymentStatus} /></Td>
                    <Td className="text-right font-semibold tabular-nums">{inr(o.grandTotal)}</Td>
                    <Td className={`text-right tabular-nums ${balance > 0.02 && o.status !== 'CANCELLED' ? 'font-semibold text-rose-600' : 'text-slate-400'}`}>{o.status === 'CANCELLED' ? '—' : inr(balance)}</Td>
                  </tr>
                );
              })}
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
              <span>
                Showing <b className="text-slate-700">{rows.length}</b> of <b className="text-slate-700">{total}</b> orders · page total {inr(summary.total)} · {summary.unpaid} with balance due on this page
              </span>
              <div className="flex items-center gap-1.5">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeft className="h-3.5 w-3.5" /> Prev</Button>
                <span className="px-2">Page {page} / {totalPages}</span>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight className="h-3.5 w-3.5" /></Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
