'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, BarChart, Bar,
} from 'recharts';
import {
  AlertTriangle, ArrowRight, BadgeIndianRupee, Camera, ClipboardList, Clock, IndianRupee, PackageX, ReceiptText, ShoppingBag, TrendingUp, Users,
} from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { inr, fmtTime } from '@/lib/format';
import { AccessDenied, Button, Card, CardHeader, EmptyState, ErrorBlock, LoadingBlock, PageHeader, StatCard, StatusBadge, Table, Td, Th } from '@/components/ui';

interface DashboardData {
  generatedAt: string;
  range: { from: string; to: string; timezone: string };
  today: { date: string; ordersCount: number; itemsSold: number; grandTotal: number; netRevenue: number; cogs: number; grossProfit: number; avgTicket: number };
  rangeSummary: { ordersCount: number; grandTotal: number; netRevenue: number; cogs: number; grossProfit: number; avgTicket: number; discountTotal: number; taxTotal: number };
  openOrders: { id: string; orderNumber: string; outletName: string | null; status: string; channel: string; grandTotal: number; placedAt: string }[];
  counts: { openOrders: number; pendingTasks: number; lowStock: number; pendingApprovals: number; pendingAdjustments: number; pendingExpenses: number; pendingPurchaseRequests: number; pendingRefunds: number };
  inventory: { stockValue: number; lowStockItems: { name: string; sku: string; unit: string; onHand: number; reorderLevel: number }[] };
  salesTrend: { date: string; sales: number; orders: number }[];
  topItems: { menuItemId: string; name: string; qty: number; revenue: number }[];
  paymentMix: { method: string; amount: number; count: number }[];
  outletSummary: { outletId: string; name: string; code: string; todaySales: number; todayOrders: number; openOrders: number }[];
  recentOrders: { id: string; orderNumber: string; outletName: string | null; channel: string; status: string; paymentStatus: string; grandTotal: number; placedAt: string }[];
}

const CHART_COLORS = ['#ea580c', '#0d9488', '#6366f1', '#f59e0b', '#0ea5e9', '#64748b'];

export default function DashboardPage() {
  const { me, can, outletId, outlet } = useAuth();
  const allowed = can('dashboard:read');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard', outletId, me?.user.id],
    queryFn: () => api.get<DashboardData>(`/reports/dashboard${qs({ outletId })}`),
    enabled: allowed && !!outletId,
    refetchInterval: 60_000,
  });

  if (!allowed) return <AccessDenied permission="dashboard:read" />;

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  })();

  return (
    <div>
      <PageHeader
        title={`${greeting}, ${me?.user.fullName.split(' ')[0] ?? 'there'}`}
        subtitle={outlet ? `${outlet.name} · Operations overview for today and the trailing 14 days` : 'Operations overview'}
        actions={
          <>
            {can('inventory:bill_scan') || (can('inventory:adjust') && can('recipes:manage')) ? (
              <Link href="/inventory?scanBill=1">
                <Button variant="outline">
                  <Camera className="h-4 w-4" /> Scan Bill → Recipe
                </Button>
              </Link>
            ) : null}
            {can('pos:operate') ? (
              <Link href="/pos">
                <Button>
                  <ShoppingBag className="h-4 w-4" /> New order
                </Button>
              </Link>
            ) : null}
            {can('reports:read') ? (
              <Link href="/reports">
                <Button variant="outline">
                  <TrendingUp className="h-4 w-4" /> Reports
                </Button>
              </Link>
            ) : null}
          </>
        }
      />

      {isLoading ? <LoadingBlock label="Loading dashboard…" /> : error ? <ErrorBlock error={error} onRetry={() => refetch()} /> : data ? (
        <div className="space-y-5">
          {/* KPI row */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Today's sales" value={inr(data.today.grandTotal)} hint={`${data.today.ordersCount} orders · avg ${inr(data.today.avgTicket)}`} icon={IndianRupee} tone="orange" />
            <StatCard label="Open orders" value={data.counts.openOrders} hint="Currently in service flow" icon={ClipboardList} tone="blue" />
            <StatCard label="Pending approvals" value={data.counts.pendingApprovals} hint={`${data.counts.pendingAdjustments} adj · ${data.counts.pendingExpenses} exp · ${data.counts.pendingPurchaseRequests} PR · ${data.counts.pendingRefunds} refunds`} icon={ReceiptText} tone="violet" />
            <StatCard label="Low stock items" value={data.counts.lowStock} hint={`Stock on hand ${inr(data.inventory.stockValue)}`} icon={PackageX} tone={data.counts.lowStock > 0 ? 'rose' : 'emerald'} />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MiniStat label="14-day sales" value={inr(data.rangeSummary.grandTotal)} />
            <MiniStat label="Gross profit (14d)" value={inr(data.rangeSummary.grossProfit)} />
            <MiniStat label="My pending tasks" value={data.counts.pendingTasks} href="/tasks" />
            <MiniStat label="Pending refunds" value={data.counts.pendingRefunds} href="/finance?tab=refunds" />
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            {/* Trend chart */}
            <Card className="xl:col-span-2">
              <CardHeader title="Sales trend" subtitle={`Net sales per day · ${data.range.from} to ${data.range.to}`} />
              <div className="h-64 px-2 py-4">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.salesTrend} margin={{ top: 5, right: 16, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#ea580c" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#ea580c" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} tickFormatter={(v: string) => v.slice(5)} tickLine={false} axisLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} tickFormatter={(v: number) => `₹${v >= 1000 ? `${Math.round(v / 1000)}k` : v}`} tickLine={false} axisLine={false} width={44} />
                    <Tooltip formatter={(v: any, n: any) => [n === 'sales' ? inr(v) : v, n === 'sales' ? 'Net sales' : 'Orders']} labelStyle={{ fontSize: 11 }} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                    <Area type="monotone" dataKey="sales" stroke="#ea580c" strokeWidth={2} fill="url(#salesFill)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* Payment mix */}
            <Card>
              <CardHeader title="Payment mix" subtitle="Collected by method (14 days)" />
              <div className="p-4">
                {data.paymentMix.length === 0 ? (
                  <EmptyState title="No payments yet" hint="Payments collected in the selected period appear here." />
                ) : (
                  <>
                    <div className="h-36">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={data.paymentMix} layout="vertical" margin={{ left: 4, right: 12, top: 0, bottom: 0 }}>
                          <XAxis type="number" hide />
                          <YAxis type="category" dataKey="method" width={56} tick={{ fontSize: 11, fill: '#475569' }} tickLine={false} axisLine={false} />
                          <Tooltip formatter={(v: any) => inr(v)} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                          <Bar dataKey="amount" radius={[0, 4, 4, 0]} fill="#0d9488" barSize={14} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {data.paymentMix.map((p) => (
                        <li key={p.method} className="flex items-center justify-between text-xs">
                          <span className="text-slate-500">{p.method} · {p.count} txn</span>
                          <span className="font-semibold text-slate-800">{inr(p.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            {/* Open orders */}
            <Card className="xl:col-span-2">
              <CardHeader
                title="Open orders"
                subtitle="Orders still in service"
                actions={
                  <Link href="/orders" className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline">
                    All orders <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                }
              />
              <Table
                colSpan={6}
                empty={data.openOrders.length === 0}
                head={
                  <tr>
                    <Th>Order</Th>
                    <Th>Outlet</Th>
                    <Th>Channel</Th>
                    <Th>Status</Th>
                    <Th className="text-right">Total</Th>
                    <Th>Placed</Th>
                  </tr>
                }
              >
                {data.openOrders.slice(0, 8).map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <Td>
                      <Link href={`/orders/${o.id}`} className="font-semibold text-orange-700 hover:underline">
                        {o.orderNumber}
                      </Link>
                    </Td>
                    <Td className="text-xs text-slate-500">{o.outletName ?? '—'}</Td>
                    <Td className="text-xs">{o.channel}</Td>
                    <Td><StatusBadge status={o.status} /></Td>
                    <Td className="text-right font-semibold tabular-nums">{inr(o.grandTotal)}</Td>
                    <Td className="text-xs text-slate-500">{fmtTime(o.placedAt)}</Td>
                  </tr>
                ))}
              </Table>
            </Card>

            {/* Low stock */}
            <Card>
              <CardHeader
                title="Low stock alerts"
                subtitle="At or below reorder level"
                actions={
                  <div className="flex items-center gap-2.5">
                    {can('inventory:bill_scan') || (can('inventory:adjust') && can('recipes:manage')) ? (
                      <Link href="/inventory?scanBill=1" className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline">
                        <Camera className="h-3.5 w-3.5" /> Scan bill
                      </Link>
                    ) : null}
                    <Link href="/inventory" className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline">
                      Inventory <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                }
              />
              {data.inventory.lowStockItems.length === 0 ? (
                <EmptyState title="Stock levels look healthy" hint="No items are at or below their reorder level." icon={PackageX} />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {data.inventory.lowStockItems.slice(0, 7).map((it) => (
                    <li key={it.sku} className="flex items-center justify-between gap-2 px-4 py-2.5">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-slate-800">{it.name}</div>
                        <div className="text-[11px] text-slate-400">{it.sku}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-xs font-bold text-rose-600">{Number(it.onHand).toLocaleString('en-IN')} {it.unit}</div>
                        <div className="text-[10px] text-slate-400">reorder {Number(it.reorderLevel).toLocaleString('en-IN')}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            {/* Top items */}
            <Card>
              <CardHeader title="Top selling items" subtitle="By quantity (14 days)" />
              {data.topItems.length === 0 ? (
                <EmptyState title="No item sales in the period" />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {data.topItems.map((it, idx) => (
                    <li key={it.menuItemId} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">{idx + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-slate-800">{it.name}</div>
                        <div className="text-[11px] text-slate-400">{it.qty} sold</div>
                      </div>
                      <span className="text-xs font-semibold tabular-nums text-slate-700">{inr(it.revenue)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {/* Outlet summary */}
            <Card>
              <CardHeader title="Outlets" subtitle="Today at a glance" />
              <Table
                colSpan={4}
                empty={data.outletSummary.length === 0}
                head={
                  <tr>
                    <Th>Outlet</Th>
                    <Th className="text-right">Orders</Th>
                    <Th className="text-right">Open</Th>
                    <Th className="text-right">Sales</Th>
                  </tr>
                }
              >
                {data.outletSummary.map((o) => (
                  <tr key={o.outletId}>
                    <Td>
                      <div className="text-sm font-medium text-slate-800">{o.name}</div>
                      <div className="text-[11px] text-slate-400">{o.code}</div>
                    </Td>
                    <Td className="text-right">{o.todayOrders}</Td>
                    <Td className="text-right">{o.openOrders}</Td>
                    <Td className="text-right font-semibold tabular-nums">{inr(o.todaySales)}</Td>
                  </tr>
                ))}
              </Table>
            </Card>

            {/* Recent orders */}
            <Card>
              <CardHeader
                title="Recent orders"
                subtitle="Latest across accessible outlets"
                actions={
                  <Link href="/orders" className="text-xs font-semibold text-orange-700 hover:underline">
                    View all
                  </Link>
                }
              />
              <ul className="divide-y divide-slate-100">
                {data.recentOrders.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                    <div className="min-w-0">
                      <Link href={`/orders/${o.id}`} className="text-sm font-semibold text-slate-800 hover:text-orange-700 hover:underline">
                        {o.orderNumber}
                      </Link>
                      <div className="truncate text-[11px] text-slate-400">{o.outletName} · {o.channel} · {fmtTime(o.placedAt)}</div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-xs font-semibold tabular-nums text-slate-800">{inr(o.grandTotal)}</span>
                      <StatusBadge status={o.status} />
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function MiniStat({ label, value, href }: { label: string; value: React.ReactNode; href?: string }) {
  const inner = (
    <Card className="flex items-center justify-between gap-2 px-4 py-3 transition-colors hover:border-orange-200">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <span className="text-sm font-bold text-slate-900">{value}</span>
    </Card>
  );
  return href ? <Link href={href}>{inner}</Link> : inner;
}
