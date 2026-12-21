'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BellRing, CheckCheck, ChefHat, Clock, Flame, Play, RefreshCw, Timer, Utensils } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtTime, minutesSince, titleCase } from '@/lib/format';
import { AccessDenied, Badge, Button, Card, EmptyState, ErrorBlock, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui';

interface TicketItem {
  id: string; status: string;
  orderItem?: { id: string; itemName: string; quantity: number; instructions?: string | null; modifiers?: { id: string; groupName: string; optionName: string }[] };
}
interface Ticket {
  id: string; ticketNumber: string; status: string; createdAt: string; acceptedAt?: string | null; startedAt?: string | null; readyAt?: string | null;
  station?: { id: string; name: string; code: string };
  order?: { id: string; orderNumber: string; tableName?: string | null; channel: string; status: string; orderNote?: string | null; customerName?: string | null; createdAt?: string };
  items: TicketItem[];
}
interface KdsResponse {
  tickets: Ticket[];
  stations: { id: string; name: string; code: string; outletId?: string }[];
  counts: Record<string, number>;
}

export default function KdsPage() {
  const qc = useQueryClient();
  const { can, outletId } = useAuth();
  const allowed = can('kitchen:read');
  const canUpdate = can('kitchen:update');
  const [stationId, setStationId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [showReady, setShowReady] = useState(false);

  const { data, isLoading, error, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ['kds', outletId, stationId, showReady],
    queryFn: async () => {
      const res = await api.page<Ticket>(`/kitchen/tickets${qs({ outletId: outletId ?? undefined, stationId: stationId || undefined, includeCompleted: showReady ? 'true' : undefined })}`);
      const meta = res.meta as unknown as { stations?: KdsResponse['stations']; counts?: Record<string, number> };
      let tickets = res.data;
      if (!showReady) tickets = tickets.filter((t) => ['PENDING', 'IN_PROGRESS', 'PARTIALLY_READY'].includes(t.status));
      return { tickets, stations: meta?.stations ?? [], counts: meta?.counts ?? {} } as KdsResponse;
    },
    enabled: allowed,
    refetchInterval: 12_000,
  });

  const tickets = data?.tickets ?? [];
  const stations = data?.stations ?? [];
  const counts = data?.counts ?? {};

  const grouped = useMemo(() => {
    const map = new Map<string, { station: string; code: string; tickets: Ticket[] }>();
    for (const t of tickets) {
      const key = t.station?.id ?? 'unassigned';
      const row = map.get(key) ?? { station: t.station?.name ?? 'Kitchen', code: t.station?.code ?? '—', tickets: [] };
      row.tickets.push(t);
      map.set(key, row);
    }
    return [...map.values()];
  }, [tickets]);

  const act = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(msg);
      await qc.invalidateQueries({ queryKey: ['kds'] });
      await qc.invalidateQueries({ queryKey: ['order'] });
      await refetch();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  if (!allowed) return <AccessDenied permission="kitchen:read" />;

  const activeCount = counts.PENDING ?? 0 + (counts.IN_PROGRESS ?? 0) + (counts.PARTIALLY_READY ?? 0);

  return (
    <div>
      <PageHeader
        title="Kitchen Display"
        subtitle="Live station tickets — accept, start and mark items ready. Auto-refreshes every 12 seconds."
        actions={
          <>
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-600">
              <input type="checkbox" checked={showReady} onChange={(e) => setShowReady(e.target.checked)} className="h-3.5 w-3.5 accent-orange-600" />
              Show ready & cancelled
            </label>
            <Button variant="outline" onClick={() => refetch()} loading={isFetching}><RefreshCw className="h-4 w-4" /> Refresh</Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setStationId('')} className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${stationId === '' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
          All stations
        </button>
        {stations.map((s) => (
          <button key={s.id} type="button" onClick={() => setStationId(s.id)} className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${stationId === s.id ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
            {s.name}
          </button>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Badge tone="amber"><BellRing className="h-3 w-3" /> New {counts.PENDING ?? 0}</Badge>
          <Badge tone="blue"><Flame className="h-3 w-3" /> Cooking {counts.IN_PROGRESS ?? 0}</Badge>
          <Badge tone="teal"><CheckCheck className="h-3 w-3" /> Ready {counts.READY ?? 0}</Badge>
          <span className="ml-1 text-[11px] text-slate-400">Updated {fmtTime(new Date(dataUpdatedAt))}</span>
        </div>
      </div>

      {isLoading ? (
        <LoadingBlock label="Loading kitchen tickets…" />
      ) : error ? (
        <ErrorBlock error={error} onRetry={() => refetch()} />
      ) : tickets.length === 0 ? (
        <Card>
          <EmptyState icon={ChefHat} title="Kitchen is all caught up" hint="New tickets appear here automatically as orders are confirmed." />
        </Card>
      ) : (
        <div className="space-y-7">
          {grouped.map((g) => (
            <section key={g.code}>
              <div className="mb-2.5 flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-orange-100 text-orange-700"><ChefHat className="h-3.5 w-3.5" /></span>
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-700">{g.station}</h2>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">{g.tickets.length} tickets</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {g.tickets.map((t) => {
                  const age = minutesSince(t.createdAt);
                  const late = age >= 20 && !['READY', 'CANCELLED'].includes(t.status);
                  const pending = t.items.some((i) => i.status === 'PENDING');
                  const canStart = t.status !== 'PENDING' && t.status !== 'READY' && t.status !== 'CANCELLED';
                  return (
                    <Card key={t.id} className={`overflow-hidden ${late ? 'ring-2 ring-rose-300' : ''}`}>
                      <div className={`flex items-start justify-between gap-2 px-4 py-3 ${t.status === 'PENDING' ? 'bg-amber-50' : t.status === 'PARTIALLY_READY' ? 'bg-teal-50' : t.status === 'READY' ? 'bg-emerald-50' : t.status === 'IN_PROGRESS' ? 'bg-blue-50' : 'bg-slate-50'}`}>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900">{t.ticketNumber}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                            <span className="font-medium text-slate-700">{t.order?.orderNumber}</span>
                            {t.order?.tableName ? <span className="inline-flex items-center gap-0.5"><Utensils className="h-3 w-3" />{t.order.tableName}</span> : <span>{titleCase(t.order?.channel ?? '')}</span>}
                            {t.order?.customerName ? <span>· {t.order.customerName}</span> : null}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <StatusBadge status={t.status} />
                          <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${late ? 'text-rose-600' : 'text-slate-500'}`}>
                            <Timer className="h-3 w-3" /> {age}m
                          </span>
                        </div>
                      </div>

                      <ul className="divide-y divide-slate-100">
                        {t.items.map((ti) => {
                          const oi = ti.orderItem;
                          const isCancelled = ti.status === 'CANCELLED';
                          return (
                            <li key={ti.id} className={`flex items-start justify-between gap-2 px-4 py-2.5 ${isCancelled ? 'opacity-45' : ''}`}>
                              <div className="min-w-0">
                                <div className="flex items-start gap-2">
                                  <span className="mt-0.5 flex h-5 min-w-5 shrink-0 items-center justify-center rounded bg-slate-900 px-1 text-[11px] font-bold text-white">{oi?.quantity ?? 1}</span>
                                  <div className="min-w-0">
                                    <div className={`text-sm font-semibold leading-snug ${isCancelled || ti.status === 'READY' ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{oi?.itemName ?? 'Item'}</div>
                                    {oi?.modifiers?.length ? (
                                      <div className="mt-0.5 text-[11px] leading-snug text-slate-500">{oi.modifiers.map((m) => m.optionName).join(' · ')}</div>
                                    ) : null}
                                    {oi?.instructions ? (
                                      <div className="mt-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium italic text-amber-800">{oi.instructions}</div>
                                    ) : null}
                                  </div>
                                </div>
                              </div>
                              <div className="flex shrink-0 flex-col items-end gap-1">
                                <StatusBadge status={ti.status} />
                                {canUpdate && ['ACCEPTED', 'IN_PROGRESS'].includes(ti.status) ? (
                                  <button
                                    type="button"
                                    disabled={busy === `item-${ti.id}`}
                                    onClick={() => act(`item-${ti.id}`, () => api.post(`/kitchen/ticket-items/${ti.id}/ready`), `${oi?.itemName ?? 'Item'} marked ready`)}
                                    className="text-[11px] font-semibold text-orange-700 hover:underline disabled:opacity-50"
                                  >
                                    Mark item ready
                                  </button>
                                ) : null}
                              </div>
                            </li>
                          );
                        })}
                      </ul>

                      {t.order?.orderNote ? (
                        <div className="border-t border-amber-100 bg-amber-50/70 px-4 py-2 text-[11px] font-medium text-amber-900">Order note: {t.order.orderNote}</div>
                      ) : null}

                      {canUpdate && !['READY', 'CANCELLED'].includes(t.status) ? (
                        <div className="flex flex-wrap gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3">
                          {t.status === 'PENDING' ? (
                            <Button size="sm" variant="outline" loading={busy === `accept-${t.id}`} onClick={() => act(`accept-${t.id}`, () => api.post(`/kitchen/tickets/${t.id}/accept`), `Ticket ${t.ticketNumber} accepted`)}>
                              <CheckCheck className="h-3.5 w-3.5" /> Accept
                            </Button>
                          ) : null}
                          {canStart ? (
                            <Button size="sm" variant="outline" loading={busy === `start-${t.id}`} onClick={() => act(`start-${t.id}`, () => api.post(`/kitchen/tickets/${t.id}/start`), `Ticket ${t.ticketNumber} started`)}>
                              <Play className="h-3.5 w-3.5" /> Start
                            </Button>
                          ) : null}
                          {!pending ? (
                            <Button size="sm" loading={busy === `ready-${t.id}`} onClick={() => act(`ready-${t.id}`, () => api.post(`/kitchen/tickets/${t.id}/ready`), `Ticket ${t.ticketNumber} ready`)}>
                              <CheckCheck className="h-3.5 w-3.5" /> All ready
                            </Button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400"><Clock className="h-3 w-3" /> Accept the ticket to begin</span>
                          )}
                        </div>
                      ) : null}
                    </Card>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
