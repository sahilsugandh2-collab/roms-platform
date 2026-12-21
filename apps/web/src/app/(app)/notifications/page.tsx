'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { NOTIFICATION_TYPES } from '@roms/shared-types';
import { Bell, CheckCheck, ChevronLeft, ChevronRight, ExternalLink, Mail, RefreshCw, Save, Settings2, Smartphone } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errMsg, fmtDateTime, titleCase } from '@/lib/format';
import { AccessDenied, Badge, Button, Card, CardHeader, EmptyState, ErrorBlock, LoadingBlock, PageHeader, Select, Tabs } from '@/components/ui';

interface NotificationRow {
  id: string;
  outletId?: string | null;
  userId: string;
  type: string;
  title: string;
  body: string;
  link?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  severity: string;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
}

interface PrefRow {
  type: string;
  inApp: boolean;
  email: boolean;
}

const SEVERITY_TONE: Record<string, string> = { INFO: 'blue', WARNING: 'amber', CRITICAL: 'red' };
const TYPE_LABEL: Record<string, string> = Object.fromEntries((NOTIFICATION_TYPES as readonly string[]).map((t) => [t, titleCase(t.replace(/_/g, ' '))]));

export default function NotificationsPage() {
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const canRead = can('notifications:read');

  const [tab, setTab] = useState('all');
  const [severity, setSeverity] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);

  // Deep link: /notifications?tab=unread|prefs
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('tab');
    if (p && ['all', 'unread', 'prefs'].includes(p)) setTab(p);
  }, []);
  const [prefs, setPrefs] = useState<PrefRow[]>([]);

  useEffect(() => {
    setPage(1);
  }, [tab, severity]);

  const listQ = useQuery({
    queryKey: ['notifications', tab, severity, page],
    queryFn: () =>
      api.page<NotificationRow>(
        `/notifications${qs({ page, pageSize: 15, unread: tab === 'unread' ? 'true' : undefined, severity: severity || undefined })}`,
      ),
    enabled: canRead && tab !== 'prefs',
    placeholderData: keepPreviousData,
  });

  const prefsQ = useQuery({
    queryKey: ['notification-prefs'],
    queryFn: () => api.get<PrefRow[]>('/notifications/preferences'),
    enabled: canRead && tab === 'prefs',
  });

  useEffect(() => {
    if (tab !== 'prefs') return;
    const saved = new Map((prefsQ.data ?? []).map((p) => [p.type, p]));
    setPrefs(
      (NOTIFICATION_TYPES as readonly string[]).map((type) => ({
        type,
        inApp: saved.get(type)?.inApp ?? true,
        email: saved.get(type)?.email ?? false,
      })),
    );
  }, [tab, prefsQ.data]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['notifications'] });
    void qc.invalidateQueries({ queryKey: ['unread-count'] });
    void qc.invalidateQueries({ queryKey: ['notification-prefs'] });
  };

  const markRead = async (n: NotificationRow): Promise<void> => {
    if (n.isRead) return;
    try {
      await api.post(`/notifications/${n.id}/read`);
      invalidate();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };

  const openItem = async (n: NotificationRow) => {
    await markRead(n);
    if (n.link) router.push(n.link);
  };

  const readAll = async () => {
    setBusy('read-all');
    try {
      const res = await api.post<{ updated: number }>('/notifications/read-all');
      toast.success(`${res?.updated ?? 0} notification(s) marked as read`);
      invalidate();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  const savePrefs = async () => {
    setBusy('prefs');
    try {
      await api.put('/notifications/preferences', { preferences: prefs });
      toast.success('Notification preferences saved');
      invalidate();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  const rows = listQ.data?.data ?? [];
  const meta = listQ.data?.meta ?? {};
  const unreadCount = Number(meta.unreadCount ?? 0);
  const totalPages = Math.max(1, Number(meta.totalPages ?? 1));
  const total = Number(meta.total ?? rows.length);

  const typeGroups = useMemo(() => prefs, [prefs]);

  if (!canRead) {
    return (
      <div className="space-y-5">
        <PageHeader title="Notifications" subtitle="Stay on top of approvals, delays and alerts." />
        <AccessDenied permission="notifications:read" />
      </div>
    );
  }

  const refreshAll = () => {
    if (tab === 'prefs') void prefsQ.refetch();
    else void listQ.refetch();
    void qc.invalidateQueries({ queryKey: ['unread-count'] });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        subtitle={`${me?.user.fullName ?? 'Your'} inbox for approvals, kitchen delays, stock alerts and tasks.`}
        actions={
          <>
            <Button variant="outline" onClick={refreshAll} loading={listQ.isFetching || prefsQ.isFetching}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            {unreadCount > 0 ? (
              <Button onClick={readAll} loading={busy === 'read-all'}>
                <CheckCheck className="h-4 w-4" /> Mark all read
              </Button>
            ) : null}
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onChange={(v) => setTab(v)}
          tabs={[
            { id: 'all', label: <span className="inline-flex items-center gap-1.5"><Bell className="h-3.5 w-3.5" /> All</span> },
            { id: 'unread', label: <span className="inline-flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" /> Unread</span>, count: unreadCount },
            { id: 'prefs', label: <span className="inline-flex items-center gap-1.5"><Settings2 className="h-3.5 w-3.5" /> Preferences</span> },
          ]}
        />
        {tab !== 'prefs' ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500">Severity</span>
            <Select value={severity} onChange={(e) => setSeverity(e.target.value)} className="h-8 w-36 text-xs">
              <option value="">All severities</option>
              <option value="INFO">Info</option>
              <option value="WARNING">Warning</option>
              <option value="CRITICAL">Critical</option>
            </Select>
          </div>
        ) : null}
      </div>

      {tab === 'prefs' ? (
        <Card>
          <CardHeader
            title="Delivery preferences"
            subtitle="Choose how you want to be notified for each event type."
            actions={
              <Button onClick={savePrefs} loading={busy === 'prefs'} disabled={prefsQ.isLoading}>
                <Save className="h-4 w-4" /> Save preferences
              </Button>
            }
          />
          {prefsQ.isLoading ? (
            <LoadingBlock label="Loading preferences." />
          ) : prefsQ.error ? (
            <ErrorBlock error={prefsQ.error} onRetry={() => prefsQ.refetch()} />
          ) : (
            <div className="divide-y divide-slate-100">
              <div className="grid grid-cols-[1fr_repeat(2,minmax(84px,110px))] items-center gap-3 bg-slate-50/70 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <span>Event</span>
                <span className="flex items-center justify-center gap-1"><Smartphone className="h-3.5 w-3.5" /> In-app</span>
                <span className="flex items-center justify-center gap-1"><Mail className="h-3.5 w-3.5" /> Email</span>
              </div>
              {typeGroups.map((p, idx) => (
                <div key={p.type} className="grid grid-cols-[1fr_repeat(2,minmax(84px,110px))] items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-800">{TYPE_LABEL[p.type] ?? titleCase(p.type.replace(/_/g, ' '))}</p>
                    <p className="truncate text-[11px] text-slate-400">{p.type}</p>
                  </div>
                  <label className="flex items-center justify-center">
                    <input
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-orange-600"
                      checked={p.inApp}
                      onChange={(e) => setPrefs((list) => list.map((x, i) => (i === idx ? { ...x, inApp: e.target.checked } : x)))}
                    />
                  </label>
                  <label className="flex items-center justify-center">
                    <input
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-orange-600"
                      checked={p.email}
                      onChange={(e) => setPrefs((list) => list.map((x, i) => (i === idx ? { ...x, email: e.target.checked } : x)))}
                    />
                  </label>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : (
        <Card>
          {listQ.isLoading ? (
            <LoadingBlock label="Loading notifications." />
          ) : listQ.error ? (
            <ErrorBlock error={listQ.error} onRetry={() => listQ.refetch()} />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={Bell}
              title={tab === 'unread' ? 'You are all caught up' : 'No notifications yet'}
              hint={tab === 'unread' ? 'New alerts about approvals, stock and kitchen delays will appear here.' : 'Operational alerts and approval requests will arrive in this inbox.'}
            />
          ) : (
            <ul className="divide-y divide-slate-100">
              {rows.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => void openItem(n)}
                    className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-slate-50 ${n.isRead ? '' : 'bg-orange-50/40'}`}
                  >
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.isRead ? 'bg-slate-200' : 'bg-orange-500'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={`text-sm ${n.isRead ? 'font-medium text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</p>
                        <Badge tone={SEVERITY_TONE[n.severity] ?? 'slate'}>{titleCase(n.severity)}</Badge>
                        <Badge tone="slate">{TYPE_LABEL[n.type] ?? titleCase(n.type.replace(/_/g, ' '))}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-slate-600">{n.body}</p>
                      <p className="mt-1.5 text-[11px] text-slate-400">{fmtDateTime(n.createdAt)}</p>
                    </div>
                    {n.link ? <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" /> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!listQ.isLoading && !listQ.error && rows.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
              <span>
                Showing {(page - 1) * Number(meta.pageSize ?? 15) + 1}-{Math.min(page * Number(meta.pageSize ?? 15), total)} of {total}
              </span>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  <ChevronLeft className="h-3.5 w-3.5" /> Previous
                </Button>
                <span className="px-2 tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}
