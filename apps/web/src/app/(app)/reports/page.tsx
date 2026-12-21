'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle, BarChart3, Boxes, Download, IndianRupee, PackageSearch, ReceiptText, RefreshCw, TrendingUp, Wallet,
} from 'lucide-react';
import { api, getStoredToken, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { daysAgoISO, errMsg, fmtDate, inr, num, qty, titleCase, todayISO } from '@/lib/format';
import {
  AccessDenied, Badge, Button, Card, CardHeader, EmptyState, ErrorBlock, Field, Input, LoadingBlock, PageHeader, Select, StatCard, Table, Tabs, Td, Th,
} from '@/components/ui';

interface Summary {
  ordersCount: number; itemsSold: number; subtotal: number; discountTotal: number; taxTotal: number; roundOff: number;
  grandTotal: number; paidTotal: number; refundTotal: number; netRevenue: number; cogs: number; estimatedUnconsumedCogs: number;
  grossProfit: number; avgTicket: number;
}
interface SalesRow {
  key: string; label: string; orders: number; itemsSold: number; subtotal: number; discountTotal: number; taxTotal: number;
  grandTotal: number; refundTotal: number; netRevenue: number; cogs: number; grossProfit: number;
}
interface SalesReport {
  range: { from: string; to: string; timezone: string };
  groupBy: string;
  summary: Summary;
  rows: SalesRow[];
  outlets: { id: string; name: string; code: string }[];
}
interface InventoryReport {
  range: { from: string; to: string };
  totals: { stockValue: number; lowStockCount: number; purchaseValue: number; consumptionValue: number; wastageValue: number; wastageCount: number };
  byOutlet: { outletId: string; outletName: string; stockValue: number; items: number; lowStock: number }[];
  lowStock: { outletId: string; outletName: string; locationName: string; sku: string; name: string; unit: string; onHand: number; reserved: number; reorderLevel: number; reorderQty: number; shortfall: number }[];
  valuation: { outletName: string; locationName: string; sku: string; name: string; category: string | null; unit: string; onHand: number; reserved: number; available: number; costPerBaseUnit: number; stockValue: number; reorderLevel: number; lowStock: boolean }[];
  movementSummary: { movementType: string; quantity: number; totalCost: number; count: number }[];
  consumption: unknown[];
  wastage: { totalValue: number; byItem: { name?: string; quantity?: number; value?: number }[] };
}
interface FinanceReport {
  range: { from: string; to: string };
  summary: {
    recognizedOrders: number; grossSalesBeforeTax: number; discounts: number; taxCollected: number; grandTotalBilled: number;
    refunds: number; netSales: number; cogs: number; estimatedUnconsumedCogs: number; grossProfit: number; grossMarginPercent: number;
    approvedExpenses: number; operatingProfit: number; cashVariance: number; closedSessions: number; supplierPayables: number; unpaidInvoiceCount: number;
  };
  refundsByMethod: { method: string; amount: number; count: number }[];
  expensesByCategory: { category: string; amount: number; count: number }[];
  collectionByMethod: { method: string; collected: number; refunded: number; net: number }[];
  expensesByDay: { date: string; amount: number }[];
  outletSummary: { outletId: string; name: string; code: string; orders: number; netSales: number; taxCollected: number; cogs: number; grossProfit: number; expenses: number; operatingProfit: number; payables: number }[];
  note?: string;
}

type TabId = 'sales' | 'inventory' | 'finance';
const EXPORT_TYPES: Record<TabId, { id: string; label: string }[]> = {
  sales: [{ id: 'sales', label: 'Sales summary (orders)' }, { id: 'orders', label: 'Order line items' }],
  inventory: [{ id: 'inventory', label: 'Inventory valuation' }, { id: 'movements', label: 'Stock movements' }],
  finance: [{ id: 'finance', label: 'Finance summary' }, { id: 'expenses', label: 'Expense register' }],
};

export default function ReportsPage() {
  const { can } = useAuth();
  const canRead = can('reports:read');
  const canExport = can('reports:export');

  const [tab, setTab] = useState<TabId>('sales');
  const [from, setFrom] = useState(daysAgoISO(29));
  const [to, setTo] = useState(todayISO());
  const [groupBy, setGroupBy] = useState('day');
  const [exportType, setExportType] = useState('sales');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setExportType(EXPORT_TYPES[tab][0].id);
  }, [tab]);

  const range = { from, to };
  const salesQ = useQuery({
    queryKey: ['report-sales', from, to, groupBy],
    queryFn: () => api.get<SalesReport>(`/reports/sales${qs({ from, to, groupBy })}`),
    enabled: canRead && tab === 'sales',
  });
  const invQ = useQuery({
    queryKey: ['report-inventory', from, to],
    queryFn: () => api.get<InventoryReport>(`/reports/inventory${qs(range)}`),
    enabled: canRead && tab === 'inventory',
  });
  const finQ = useQuery({
    queryKey: ['report-finance', from, to],
    queryFn: () => api.get<FinanceReport>(`/reports/finance${qs(range)}`),
    enabled: canRead && tab === 'finance',
  });

  const activeQ = tab === 'sales' ? salesQ : tab === 'inventory' ? invQ : finQ;

  const refresh = () => {
    void activeQ.refetch();
  };

  const download = async () => {
    setExporting(true);
    try {
      const token = getStoredToken();
      const res = await fetch(`/api/v1/reports/export${qs({ type: exportType, from, to })}`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) {
        let message = `Export failed with status ${res.status}`;
        try {
          const j = await res.json();
          if (j?.error?.message) message = j.error.message;
        } catch {
          /* ignore non-json */
        }
        throw new Error(message);
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') ?? '';
      const match = /filename="?([^";]+)"?/i.exec(cd);
      const fileName = match?.[1] ?? `${exportType}_${from}_${to}.csv`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${fileName}`);
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setExporting(false);
    }
  };

  const maxTrend = useMemo(() => {
    const rows = salesQ.data?.rows ?? [];
    return Math.max(1, ...rows.map((r) => num(r.netRevenue)));
  }, [salesQ.data]);

  if (!canRead) {
    return (
      <div className="space-y-5">
        <PageHeader title="Reports" subtitle="Sales, inventory and finance analytics." />
        <AccessDenied permission="reports:read" />
      </div>
    );
  }

  const quickRange = (days: number) => {
    setFrom(daysAgoISO(days - 1));
    setTo(todayISO());
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports & Analytics"
        subtitle="Outlet-scoped sales, inventory and finance performance. Use the outlet switcher to change scope."
        actions={
          <>
            <Button variant="outline" onClick={refresh} loading={activeQ.isFetching}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            {canExport ? (
              <>
                <Select value={exportType} onChange={(e) => setExportType(e.target.value)} className="h-9 w-48 text-xs">
                  {EXPORT_TYPES[tab].map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </Select>
                <Button onClick={download} loading={exporting}>
                  <Download className="h-4 w-4" /> Export CSV
                </Button>
              </>
            ) : null}
          </>
        }
      />

      <Card>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <Field label="From" className="w-40">
            <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To" className="w-40">
            <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </Field>
          {tab === 'sales' ? (
            <Field label="Group by" className="w-36">
              <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
                <option value="day">Day</option>
                <option value="week">Week</option>
                <option value="month">Month</option>
              </Select>
            </Field>
          ) : null}
          <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
            <Button size="sm" variant="outline" onClick={() => quickRange(7)}>Last 7 days</Button>
            <Button size="sm" variant="outline" onClick={() => quickRange(30)}>Last 30 days</Button>
            <Button size="sm" variant="outline" onClick={() => quickRange(90)}>Last 90 days</Button>
          </div>
        </div>
      </Card>

      <Tabs
        value={tab}
        onChange={(v) => setTab(v as TabId)}
        tabs={[
          { id: 'sales', label: <span className="inline-flex items-center gap-1.5"><TrendingUp className="h-3.5 w-3.5" /> Sales</span> },
          { id: 'inventory', label: <span className="inline-flex items-center gap-1.5"><Boxes className="h-3.5 w-3.5" /> Inventory</span> },
          { id: 'finance', label: <span className="inline-flex items-center gap-1.5"><Wallet className="h-3.5 w-3.5" /> Finance</span> },
        ]}
      />

      {/* Sales */}
      {tab === 'sales' ? (
        salesQ.isLoading ? <LoadingBlock label="Crunching sales numbers." /> : salesQ.error ? <ErrorBlock error={salesQ.error} onRetry={() => salesQ.refetch()} /> : salesQ.data ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <StatCard label="Net revenue" value={inr(salesQ.data.summary.netRevenue)} hint={`${salesQ.data.summary.ordersCount} orders`} icon={IndianRupee} tone="orange" />
              <StatCard label="Gross sales" value={inr(salesQ.data.summary.grandTotal)} hint={`Tax ${inr(salesQ.data.summary.taxTotal)}`} icon={ReceiptText} tone="blue" />
              <StatCard label="Avg ticket" value={inr(salesQ.data.summary.avgTicket)} hint={`${salesQ.data.summary.itemsSold} items sold`} icon={BarChart3} tone="violet" />
              <StatCard label="Discounts" value={inr(salesQ.data.summary.discountTotal)} hint="Customer discounts" icon={TrendingUp} tone="amber" />
              <StatCard label="COGS" value={inr(salesQ.data.summary.cogs)} hint={`Est. unconsumed ${inr(salesQ.data.summary.estimatedUnconsumedCogs)}`} icon={PackageSearch} tone="slate" />
              <StatCard label="Gross profit" value={inr(salesQ.data.summary.grossProfit)} hint="Subtotal - COGS" icon={IndianRupee} tone="emerald" />
            </div>

            <Card>
              <CardHeader
                title="Sales trend"
                subtitle={`${fmtDate(salesQ.data.range.from)} - ${fmtDate(salesQ.data.range.to)} (${salesQ.data.range.timezone})`}
              />
              {salesQ.data.rows.length === 0 ? (
                <EmptyState icon={BarChart3} title="No sales in this period" hint="Try widening the date range." />
              ) : (
                <div className="space-y-2.5 p-4">
                  {salesQ.data.rows.map((r) => (
                    <div key={r.key} className="grid grid-cols-[110px_1fr_120px] items-center gap-3 text-xs">
                      <span className="truncate font-medium text-slate-600">{r.label}</span>
                      <div className="h-5 overflow-hidden rounded bg-slate-100">
                        <div
                          className="h-full rounded bg-gradient-to-r from-orange-400 to-orange-600"
                          style={{ width: `${Math.max(1, (num(r.netRevenue) / maxTrend) * 100)}%` }}
                          title={`${inr(r.netRevenue)} - ${r.orders} orders`}
                        />
                      </div>
                      <span className="text-right tabular-nums text-slate-700">{inr(r.netRevenue)} <span className="text-slate-400">({r.orders})</span></span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader title="Breakdown" subtitle="Recognized orders grouped by period." />
              <Table
                colSpan={9}
                empty={(salesQ.data.rows ?? []).length === 0}
                head={
                  <tr>
                    <Th>Period</Th>
                    <Th className="text-right">Orders</Th>
                    <Th className="text-right">Items</Th>
                    <Th className="text-right">Subtotal</Th>
                    <Th className="text-right">Discount</Th>
                    <Th className="text-right">Tax</Th>
                    <Th className="text-right">Refunds</Th>
                    <Th className="text-right">Net revenue</Th>
                    <Th className="text-right">Gross profit</Th>
                  </tr>
                }
              >
                {(salesQ.data.rows ?? []).map((r) => (
                  <tr key={r.key} className="hover:bg-slate-50/60">
                    <Td className="font-medium text-slate-800">{r.label}</Td>
                    <Td className="text-right tabular-nums">{r.orders}</Td>
                    <Td className="text-right tabular-nums">{r.itemsSold}</Td>
                    <Td className="text-right tabular-nums">{inr(r.subtotal)}</Td>
                    <Td className="text-right tabular-nums">{inr(r.discountTotal)}</Td>
                    <Td className="text-right tabular-nums">{inr(r.taxTotal)}</Td>
                    <Td className="text-right tabular-nums">{inr(r.refundTotal)}</Td>
                    <Td className="text-right font-semibold tabular-nums text-slate-900">{inr(r.netRevenue)}</Td>
                    <Td className="text-right tabular-nums">{inr(r.grossProfit)}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          </div>
        ) : null
      ) : null}

      {/* Inventory */}
      {tab === 'inventory' ? (
        invQ.isLoading ? <LoadingBlock label="Crunching inventory numbers." /> : invQ.error ? <ErrorBlock error={invQ.error} onRetry={() => invQ.refetch()} /> : invQ.data ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <StatCard label="Stock value" value={inr(invQ.data.totals.stockValue)} hint="At current cost" icon={Boxes} tone="blue" />
              <StatCard label="Low stock items" value={qty(invQ.data.totals.lowStockCount)} hint="At or below reorder level" icon={AlertTriangle} tone={invQ.data.totals.lowStockCount > 0 ? 'rose' : 'emerald'} />
              <StatCard label="Purchases" value={inr(invQ.data.totals.purchaseValue)} hint="Goods received in period" icon={ReceiptText} tone="emerald" />
              <StatCard label="Consumption" value={inr(invQ.data.totals.consumptionValue)} hint="Recipe & manual issues" icon={PackageSearch} tone="violet" />
              <StatCard label="Wastage" value={inr(invQ.data.totals.wastageValue)} hint={`${invQ.data.totals.wastageCount} entries`} icon={AlertTriangle} tone="amber" />
              <StatCard label="Outlets" value={qty(invQ.data.byOutlet.length)} hint="Included in scope" icon={BarChart3} tone="slate" />
            </div>

            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <Card>
                <CardHeader title="Low stock alerts" subtitle="Items at or below their reorder level." />
                <Table
                  colSpan={7}
                  empty={invQ.data.lowStock.length === 0}
                  head={<tr><Th>Item</Th><Th>Location</Th><Th className="text-right">On hand</Th><Th className="text-right">Reserved</Th><Th className="text-right">Reorder at</Th><Th className="text-right">Shortfall</Th><Th className="text-right">Suggest order</Th></tr>}
                >
                  {invQ.data.lowStock.map((l) => (
                    <tr key={`${l.outletId}-${l.sku}-${l.locationName}`} className="hover:bg-slate-50/60">
                      <Td>
                        <p className="font-medium text-slate-800">{l.name}</p>
                        <p className="text-[11px] text-slate-400">{l.sku} · {l.outletName}</p>
                      </Td>
                      <Td className="text-xs text-slate-600">{l.locationName}</Td>
                      <Td className="text-right tabular-nums">{qty(l.onHand)} {l.unit}</Td>
                      <Td className="text-right tabular-nums">{qty(l.reserved)}</Td>
                      <Td className="text-right tabular-nums">{qty(l.reorderLevel)}</Td>
                      <Td className="text-right font-semibold tabular-nums text-rose-600">{qty(l.shortfall)}</Td>
                      <Td className="text-right tabular-nums">{qty(l.reorderQty)}</Td>
                    </tr>
                  ))}
                </Table>
              </Card>

              <Card>
                <CardHeader title="Stock by outlet" subtitle="Current valuation split by outlet." />
                <Table
                  colSpan={4}
                  empty={invQ.data.byOutlet.length === 0}
                  head={<tr><Th>Outlet</Th><Th className="text-right">Items</Th><Th className="text-right">Low stock</Th><Th className="text-right">Stock value</Th></tr>}
                >
                  {invQ.data.byOutlet.map((o) => (
                    <tr key={o.outletId} className="hover:bg-slate-50/60">
                      <Td className="font-medium text-slate-800">{o.outletName}</Td>
                      <Td className="text-right tabular-nums">{o.items}</Td>
                      <Td className="text-right tabular-nums">{o.lowStock > 0 ? <Badge tone="red">{o.lowStock}</Badge> : <span className="text-slate-400">0</span>}</Td>
                      <Td className="text-right font-semibold tabular-nums">{inr(o.stockValue)}</Td>
                    </tr>
                  ))}
                </Table>
                <div className="border-t border-slate-100 p-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Movement summary</p>
                  {invQ.data.movementSummary.length === 0 ? (
                    <p className="text-xs text-slate-400">No stock movements in this period.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {invQ.data.movementSummary.map((m) => (
                        <div key={m.movementType} className="flex items-center justify-between gap-3 text-xs">
                          <span className="text-slate-600">{titleCase(m.movementType)} <span className="text-slate-400">({m.count})</span></span>
                          <span className="tabular-nums text-slate-800">{qty(m.quantity)} units · {inr(m.totalCost)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Card>
            </div>

            <Card>
              <CardHeader title="Inventory valuation" subtitle="Stock balances across locations in scope." />
              <Table
                colSpan={8}
                empty={invQ.data.valuation.length === 0}
                head={<tr><Th>Item</Th><Th>Outlet / Location</Th><Th className="text-right">On hand</Th><Th className="text-right">Reserved</Th><Th className="text-right">Available</Th><Th className="text-right">Unit cost</Th><Th className="text-right">Stock value</Th><Th className="text-right">Reorder at</Th></tr>}
              >
                {invQ.data.valuation.map((v) => (
                  <tr key={`${v.outletName}-${v.locationName}-${v.sku}`} className="hover:bg-slate-50/60">
                    <Td>
                      <p className="font-medium text-slate-800">{v.name} {v.lowStock ? <Badge tone="red" className="ml-1">Low</Badge> : null}</p>
                      <p className="text-[11px] text-slate-400">{v.sku} · {v.category ?? 'Uncategorised'}</p>
                    </Td>
                    <Td className="text-xs text-slate-600">{v.outletName}<br /><span className="text-slate-400">{v.locationName}</span></Td>
                    <Td className="text-right tabular-nums">{qty(v.onHand)} {v.unit}</Td>
                    <Td className="text-right tabular-nums">{qty(v.reserved)}</Td>
                    <Td className="text-right tabular-nums">{qty(v.available)}</Td>
                    <Td className="text-right tabular-nums">{inr(v.costPerBaseUnit)}</Td>
                    <Td className="text-right font-semibold tabular-nums">{inr(v.stockValue)}</Td>
                    <Td className="text-right tabular-nums">{qty(v.reorderLevel)}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          </div>
        ) : null
      ) : null}

      {/* Finance */}
      {tab === 'finance' ? (
        finQ.isLoading ? <LoadingBlock label="Crunching finance numbers." /> : finQ.error ? <ErrorBlock error={finQ.error} onRetry={() => finQ.refetch()} /> : finQ.data ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <StatCard label="Net sales" value={inr(finQ.data.summary.netSales)} hint={`${finQ.data.summary.recognizedOrders} orders`} icon={IndianRupee} tone="orange" />
              <StatCard label="Tax collected" value={inr(finQ.data.summary.taxCollected)} hint={`Billed ${inr(finQ.data.summary.grandTotalBilled)}`} icon={ReceiptText} tone="blue" />
              <StatCard label="Gross profit" value={inr(finQ.data.summary.grossProfit)} hint={`Margin ${num(finQ.data.summary.grossMarginPercent).toFixed(1)}%`} icon={TrendingUp} tone="emerald" />
              <StatCard label="Approved expenses" value={inr(finQ.data.summary.approvedExpenses)} hint="Operating expenses" icon={Wallet} tone="amber" />
              <StatCard label="Operating profit" value={inr(finQ.data.summary.operatingProfit)} hint="Gross profit - expenses" icon={IndianRupee} tone={num(finQ.data.summary.operatingProfit) >= 0 ? 'emerald' : 'rose'} />
              <StatCard label="Supplier payables" value={inr(finQ.data.summary.supplierPayables)} hint={`${finQ.data.summary.unpaidInvoiceCount} unpaid invoices`} icon={PackageSearch} tone="violet" />
            </div>

            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <Card>
                <CardHeader title="Collections by payment method" subtitle="Net collections during the period." />
                <Table
                  colSpan={4}
                  empty={(finQ.data.collectionByMethod ?? []).length === 0}
                  head={<tr><Th>Method</Th><Th className="text-right">Collected</Th><Th className="text-right">Refunded</Th><Th className="text-right">Net</Th></tr>}
                >
                  {(finQ.data.collectionByMethod ?? []).map((c) => (
                    <tr key={c.method} className="hover:bg-slate-50/60">
                      <Td className="font-medium text-slate-800">{titleCase(c.method)}</Td>
                      <Td className="text-right tabular-nums">{inr(c.collected)}</Td>
                      <Td className="text-right tabular-nums">{inr(c.refunded)}</Td>
                      <Td className="text-right font-semibold tabular-nums">{inr(c.net)}</Td>
                    </tr>
                  ))}
                </Table>
              </Card>

              <Card>
                <CardHeader title="Expenses by category" subtitle="Approved and pending expense claims." />
                <Table
                  colSpan={3}
                  empty={(finQ.data.expensesByCategory ?? []).length === 0}
                  head={<tr><Th>Category</Th><Th className="text-right">Entries</Th><Th className="text-right">Amount</Th></tr>}
                >
                  {(finQ.data.expensesByCategory ?? []).map((e) => (
                    <tr key={e.category} className="hover:bg-slate-50/60">
                      <Td className="font-medium text-slate-800">{e.category}</Td>
                      <Td className="text-right tabular-nums">{e.count}</Td>
                      <Td className="text-right font-semibold tabular-nums">{inr(e.amount)}</Td>
                    </tr>
                  ))}
                </Table>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
                  <span>Cash variance (closed sessions): <strong className="text-slate-800">{inr(finQ.data.summary.cashVariance)}</strong></span>
                  <span>Closed sessions: <strong className="text-slate-800">{finQ.data.summary.closedSessions}</strong></span>
                  <span>Refunds: <strong className="text-slate-800">{inr(finQ.data.summary.refunds)}</strong></span>
                </div>
              </Card>
            </div>

            <Card>
              <CardHeader title="Outlet performance" subtitle="Finance summary split by outlet." />
              <Table
                colSpan={8}
                empty={(finQ.data.outletSummary ?? []).length === 0}
                head={<tr><Th>Outlet</Th><Th className="text-right">Orders</Th><Th className="text-right">Net sales</Th><Th className="text-right">Tax</Th><Th className="text-right">COGS</Th><Th className="text-right">Gross profit</Th><Th className="text-right">Expenses</Th><Th className="text-right">Operating profit</Th></tr>}
              >
                {(finQ.data.outletSummary ?? []).map((o) => (
                  <tr key={o.outletId} className="hover:bg-slate-50/60">
                    <Td>
                      <p className="font-medium text-slate-800">{o.name}</p>
                      <p className="text-[11px] text-slate-400">{o.code}</p>
                    </Td>
                    <Td className="text-right tabular-nums">{o.orders}</Td>
                    <Td className="text-right tabular-nums">{inr(o.netSales)}</Td>
                    <Td className="text-right tabular-nums">{inr(o.taxCollected)}</Td>
                    <Td className="text-right tabular-nums">{inr(o.cogs)}</Td>
                    <Td className="text-right tabular-nums">{inr(o.grossProfit)}</Td>
                    <Td className="text-right tabular-nums">{inr(o.expenses)}</Td>
                    <Td className={`text-right font-semibold tabular-nums ${num(o.operatingProfit) >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{inr(o.operatingProfit)}</Td>
                  </tr>
                ))}
              </Table>
              {finQ.data.note ? <p className="border-t border-slate-100 px-4 py-3 text-[11px] leading-relaxed text-slate-400">{finQ.data.note}</p> : null}
            </Card>
          </div>
        ) : null
      ) : null}
    </div>
  );
}
