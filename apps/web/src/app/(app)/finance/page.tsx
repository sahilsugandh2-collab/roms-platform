'use client';

import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowDownToLine, ArrowUpFromLine, CheckCircle2, ChevronLeft, ChevronRight, CircleDollarSign, Eye, Lock, LockOpen,
  Plus, ReceiptText, RefreshCw, Search, ShieldCheck, Tags, Wallet, XCircle,
} from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { daysAgoISO, errMsg, fmtDate, fmtDateTime, inr, num, titleCase, todayISO } from '@/lib/format';
import {
  AccessDenied, Badge, Button, Card, CardHeader, EmptyState, ErrorBlock, ErrorNote, Field, Input, LoadingBlock, Modal, PageHeader,
  Select, StatCard, StatusBadge, Table, Tabs, Td, Textarea, Th,
} from '@/components/ui';

interface ExpenseCategory { id: string; name: string; description?: string | null; isActive: boolean; _count?: { expenses: number } }
interface Expense {
  id: string; outletId: string; categoryId: string; amount: number; expenseDate: string; paymentMethod: string;
  vendorName?: string | null; description: string; receiptUrl?: string | null; status: string; createdAt: string;
  category?: { id: string; name: string } | null; outlet?: { id: string; name: string; code: string } | null;
  createdByName?: string | null; approvedByName?: string | null; decidedAt?: string | null; decisionNote?: string | null;
}
interface CashBreakdown { openingFloat: number; cashSales: number; cashRefunds: number; cashIn: number; cashOut: number; expectedCash: number }
interface CashMovement { id: string; type: string; amount: number; reason: string; createdAt: string; referenceType?: string | null; referenceId?: string | null }
interface CashSession {
  id: string; outletId: string; status: string; openingFloat: number; expectedCash?: number | null; countedCash?: number | null;
  variance?: number | null; liveExpectedCash?: number; notes?: string | null; closingNotes?: string | null; openedAt: string; closedAt?: string | null;
  openedByName?: string | null; closedByName?: string | null; breakdown?: CashBreakdown; movements?: CashMovement[];
}
interface FinanceReport {
  summary: {
    recognizedOrders: number; grossSalesBeforeTax: number; discounts: number; taxCollected: number; grandTotalBilled: number;
    refunds: number; netSales: number; cogs: number; grossProfit: number; grossMarginPercent: number; approvedExpenses: number;
    operatingProfit: number; cashVariance: number; closedSessions: number; supplierPayables: number; unpaidInvoiceCount: number;
  };
  collectionByMethod: { method: string; collected: number; refunded: number; net: number }[];
  expensesByCategory: { category: string; amount: number; count: number }[];
  note?: string;
}

type TabId = 'overview' | 'expenses' | 'cash' | 'categories';
const PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'BANK', 'OTHER'];
const EXPENSE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];

const emptyExpenseForm = () => ({
  outletId: '', categoryId: '', amount: '', expenseDate: todayISO(), paymentMethod: 'CASH', vendorName: '', description: '', receiptUrl: '',
});

export default function FinancePage() {
  const { can, canAny, me, outletId } = useAuth();
  const qc = useQueryClient();

  const canRead = can('finance:read');
  const canCreate = can('expenses:create');
  const canApprove = can('expenses:approve');
  const canCashRead = can('cash:read');
  const canCashOperate = can('cash:operate');
  const canViewAny = canAny(['finance:read', 'cash:read', 'cash:operate', 'expenses:create', 'expenses:approve']);

  const [tab, setTab] = useState<TabId>('overview');
  const [from, setFrom] = useState(daysAgoISO(29));
  const [to, setTo] = useState(todayISO());
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<unknown>(null);

  // Expenses tab state
  const [expPage, setExpPage] = useState(1);
  const [expStatus, setExpStatus] = useState('');
  const [expCategory, setExpCategory] = useState('');
  const [expSearch, setExpSearch] = useState('');
  const [expModal, setExpModal] = useState(false);
  const [expForm, setExpForm] = useState(emptyExpenseForm);
  const [decision, setDecision] = useState<{ expense: Expense; decision: 'APPROVE' | 'REJECT' } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');

  // Categories tab state
  const [catModal, setCatModal] = useState(false);
  const [catForm, setCatForm] = useState({ name: '', description: '', isActive: true });

  // Cash tab state
  const [cashStatus, setCashStatus] = useState('');
  const [openModal, setOpenModal] = useState(false);
  const [openForm, setOpenForm] = useState({ openingFloat: '0', notes: '' });
  const [moveModal, setMoveModal] = useState(false);
  const [moveForm, setMoveForm] = useState({ type: 'CASH_IN', amount: '', reason: '' });
  const [closeModal, setCloseModal] = useState(false);
  const [closeForm, setCloseForm] = useState({ countedCash: '', notes: '' });
  const [viewSessionId, setViewSessionId] = useState<string | null>(null);

  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('tab');
      if (p === 'overview' || p === 'expenses' || p === 'cash' || p === 'categories') setTab(p);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    setExpPage(1);
  }, [expStatus, expCategory, expSearch]);

  // Which tabs the signed-in user can actually use. Fall back to the first allowed tab so
  // users without finance:read (for example cashiers) land on a working view.
  const allowedTabs: TabId[] = [];
  if (canRead) allowedTabs.push('overview');
  if (canRead || canCreate || canApprove) allowedTabs.push('expenses');
  if (canCashRead) allowedTabs.push('cash');
  if (canRead) allowedTabs.push('categories');
  const activeTab: TabId = allowedTabs.includes(tab) ? tab : (allowedTabs[0] ?? 'overview');

  // Overview report
  const reportQ = useQuery({
    queryKey: ['finance-report', from, to],
    queryFn: () => api.get<FinanceReport>(`/reports/finance${qs({ from, to })}`),
    enabled: canRead && activeTab === 'overview',
  });

  // Categories (needed for expense filters and tab)
  const categoriesQ = useQuery({
    queryKey: ['expense-categories'],
    queryFn: () => api.get<ExpenseCategory[]>('/finance/expense-categories'),
    enabled: canRead && (activeTab === 'categories' || activeTab === 'expenses' || activeTab === 'overview'),
  });
  const categories = categoriesQ.data ?? [];

  // Expenses list
  const expensesQ = useQuery({
    queryKey: ['expenses', expPage, expStatus, expCategory, expSearch, outletId],
    queryFn: () =>
      api.page<Expense>(
        `/finance/expenses${qs({ page: expPage, pageSize: 15, status: expStatus || undefined, categoryId: expCategory || undefined, search: expSearch || undefined })}`,
      ),
    enabled: canRead && activeTab === 'expenses',
    placeholderData: keepPreviousData,
  });

  // Cash sessions
  const cashQ = useQuery({
    queryKey: ['cash-sessions', cashStatus, outletId],
    queryFn: () => api.get<CashSession[]>(`/cash-sessions${qs({ status: cashStatus || undefined })}`),
    enabled: canCashRead && activeTab === 'cash',
  });
  const currentQ = useQuery({
    queryKey: ['cash-current', outletId],
    // The shared api helper maps a JSON `data: null` envelope to undefined, which React Query rejects.
    // Normalise `null` (no open drawer at this outlet) so the Cash Drawer tab renders its empty state.
    queryFn: async () => (await api.get<CashSession | null>(`/cash-sessions/current${qs({ outletId })}`)) ?? null,
    enabled: canCashRead && !!outletId && activeTab === 'cash',
  });
  const sessionQ = useQuery({
    queryKey: ['cash-session', viewSessionId],
    queryFn: () => api.get<CashSession>(`/cash-sessions/${viewSessionId}`),
    enabled: !!viewSessionId && canCashRead,
  });

  const invalidateFinance = () => {
    void qc.invalidateQueries({ queryKey: ['finance-report'] });
    void qc.invalidateQueries({ queryKey: ['expenses'] });
    void qc.invalidateQueries({ queryKey: ['expense-categories'] });
    void qc.invalidateQueries({ queryKey: ['cash-sessions'] });
    void qc.invalidateQueries({ queryKey: ['cash-current'] });
    void qc.invalidateQueries({ queryKey: ['cash-session'] });
    void qc.invalidateQueries({ queryKey: ['unread-count'] });
  };

  const refresh = () => {
    if (activeTab === 'overview') void reportQ.refetch();
    else if (activeTab === 'expenses') {
      void expensesQ.refetch();
      void categoriesQ.refetch();
    } else if (activeTab === 'cash') {
      void cashQ.refetch();
      void currentQ.refetch();
    } else if (activeTab === 'categories') void categoriesQ.refetch();
  };

  // ---------- Expense handlers ----------
  const openExpenseModal = () => {
    setFormError(null);
    const activeCats = categories.filter((c) => c.isActive);
    setExpForm({ ...emptyExpenseForm(), outletId: outletId ?? me?.outlets[0]?.id ?? '', categoryId: activeCats[0]?.id ?? '' });
    setExpModal(true);
  };

  const submitExpense = async () => {
    setFormError(null);
    setBusy('expense');
    try {
      await api.post('/finance/expenses', {
        outletId: expForm.outletId,
        categoryId: expForm.categoryId,
        amount: Number(expForm.amount),
        expenseDate: expForm.expenseDate,
        paymentMethod: expForm.paymentMethod,
        vendorName: expForm.vendorName.trim() || undefined,
        description: expForm.description.trim(),
        receiptUrl: expForm.receiptUrl.trim() || undefined,
      });
      toast.success('Expense submitted for approval');
      setExpModal(false);
      invalidateFinance();
    } catch (err) {
      setFormError(err);
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  const submitDecision = async () => {
    if (!decision) return;
    setBusy('decision');
    setFormError(null);
    try {
      await api.post(`/finance/expenses/${decision.expense.id}/decision`, {
        decision: decision.decision,
        note: decisionNote.trim() || undefined,
      });
      toast.success(decision.decision === 'APPROVE' ? 'Expense approved' : 'Expense rejected');
      setDecision(null);
      setDecisionNote('');
      invalidateFinance();
    } catch (err) {
      setFormError(err);
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  const submitCategory = async () => {
    setFormError(null);
    setBusy('category');
    try {
      await api.post('/finance/expense-categories', {
        name: catForm.name.trim(),
        description: catForm.description.trim() || undefined,
        isActive: catForm.isActive,
      });
      toast.success('Expense category created');
      setCatModal(false);
      setCatForm({ name: '', description: '', isActive: true });
      invalidateFinance();
    } catch (err) {
      setFormError(err);
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  // ---------- Cash handlers ----------
  const submitOpen = async () => {
    if (!outletId) return;
    setFormError(null);
    setBusy('open');
    try {
      await api.post('/cash-sessions', {
        outletId,
        openingFloat: Number(openForm.openingFloat || 0),
        notes: openForm.notes.trim() || undefined,
      });
      toast.success('Cash drawer opened');
      setOpenModal(false);
      setOpenForm({ openingFloat: '0', notes: '' });
      invalidateFinance();
    } catch (err) {
      setFormError(err);
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  const openMoveModal = () => {
    setFormError(null);
    setMoveForm({ type: 'CASH_IN', amount: '', reason: '' });
    setMoveModal(true);
  };

  const submitMovement = async () => {
    const current = currentQ.data;
    if (!current) return;
    setFormError(null);
    setBusy('movement');
    try {
      await api.post(`/cash-sessions/${current.id}/movements`, {
        type: moveForm.type,
        amount: Number(moveForm.amount),
        reason: moveForm.reason.trim(),
      });
      toast.success('Cash movement recorded');
      setMoveModal(false);
      invalidateFinance();
    } catch (err) {
      setFormError(err);
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  const openCloseModal = () => {
    setFormError(null);
    setCloseForm({ countedCash: String(currentQ.data?.liveExpectedCash ?? currentQ.data?.breakdown?.expectedCash ?? ''), notes: '' });
    setCloseModal(true);
  };

  const submitClose = async () => {
    const current = currentQ.data;
    if (!current) return;
    setFormError(null);
    setBusy('close');
    try {
      await api.post(`/cash-sessions/${current.id}/close`, {
        countedCash: Number(closeForm.countedCash || 0),
        notes: closeForm.notes.trim() || undefined,
      });
      toast.success('Cash drawer closed and reconciled');
      setCloseModal(false);
      invalidateFinance();
    } catch (err) {
      setFormError(err);
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  };

  const expRows = expensesQ.data?.data ?? [];
  const expMeta = expensesQ.data?.meta ?? {};
  const expTotalPages = Math.max(1, Number(expMeta.totalPages ?? 1));
  const sessions = cashQ.data ?? [];
  const current = currentQ.data ?? null;
  const detail = sessionQ.data ?? null;

  const activeCategories = useMemo(() => categories.filter((c) => c.isActive), [categories]);

  if (!canViewAny) {
    return (
      <div className="space-y-5">
        <PageHeader title="Finance & Cash" subtitle="Expenses, cash drawer sessions and financial overview." />
        <AccessDenied permission="finance:read" />
      </div>
    );
  }

  const tabs: { id: TabId; label: React.ReactNode }[] = [];
  if (canRead) tabs.push({ id: 'overview', label: <span className="inline-flex items-center gap-1.5"><CircleDollarSign className="h-3.5 w-3.5" /> Overview</span> });
  if (canRead || canCreate || canApprove) tabs.push({ id: 'expenses', label: <span className="inline-flex items-center gap-1.5"><ReceiptText className="h-3.5 w-3.5" /> Expenses</span> });
  if (canCashRead) tabs.push({ id: 'cash', label: <span className="inline-flex items-center gap-1.5"><Wallet className="h-3.5 w-3.5" /> Cash Drawer</span> });
  if (canRead) tabs.push({ id: 'categories', label: <span className="inline-flex items-center gap-1.5"><Tags className="h-3.5 w-3.5" /> Categories</span> });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Finance & Cash"
        subtitle="Track expenses, reconcile cash drawers and review outlet profitability."
        actions={
          <Button variant="outline" onClick={refresh}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      <Tabs value={activeTab} onChange={(v) => setTab(v as TabId)} tabs={tabs} />

      {/* ------------------------------ Overview ------------------------------ */}
      {activeTab === 'overview' ? (
        !canRead ? <AccessDenied permission="finance:read" /> : reportQ.isLoading ? <LoadingBlock label="Loading financial overview." /> : reportQ.error ? <ErrorBlock error={reportQ.error} onRetry={() => reportQ.refetch()} /> : reportQ.data ? (
          <div className="space-y-5">
            <Card>
              <div className="flex flex-wrap items-end gap-3 p-4">
                <Field label="From" className="w-40"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
                <Field label="To" className="w-40"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
                <Button size="sm" variant="outline" onClick={() => { setFrom(daysAgoISO(6)); setTo(todayISO()); }}>Last 7 days</Button>
                <Button size="sm" variant="outline" onClick={() => { setFrom(daysAgoISO(29)); setTo(todayISO()); }}>Last 30 days</Button>
              </div>
            </Card>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard label="Net sales" value={inr(reportQ.data.summary.netSales)} hint={`${reportQ.data.summary.recognizedOrders} recognized orders`} icon={CircleDollarSign} tone="orange" />
              <StatCard label="Gross profit" value={inr(reportQ.data.summary.grossProfit)} hint={`Margin ${num(reportQ.data.summary.grossMarginPercent).toFixed(1)}%`} icon={ShieldCheck} tone="emerald" />
              <StatCard label="Approved expenses" value={inr(reportQ.data.summary.approvedExpenses)} hint="Operating spend" icon={ReceiptText} tone="amber" />
              <StatCard label="Operating profit" value={inr(reportQ.data.summary.operatingProfit)} hint="Gross profit - expenses" icon={CircleDollarSign} tone={num(reportQ.data.summary.operatingProfit) >= 0 ? 'emerald' : 'rose'} />
              <StatCard label="Tax collected" value={inr(reportQ.data.summary.taxCollected)} hint={`Billed ${inr(reportQ.data.summary.grandTotalBilled)}`} icon={Tags} tone="blue" />
              <StatCard label="Refunds" value={inr(reportQ.data.summary.refunds)} hint="Issued in period" icon={ArrowUpFromLine} tone="violet" />
              <StatCard label="Cash variance" value={inr(reportQ.data.summary.cashVariance)} hint={`${reportQ.data.summary.closedSessions} closed sessions`} icon={Wallet} tone={Math.abs(num(reportQ.data.summary.cashVariance)) < 0.01 ? 'emerald' : 'amber'} />
              <StatCard label="Supplier payables" value={inr(reportQ.data.summary.supplierPayables)} hint={`${reportQ.data.summary.unpaidInvoiceCount} unpaid invoices`} icon={ArrowDownToLine} tone="slate" />
            </div>

            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <Card>
                <CardHeader title="Collections by method" subtitle="Payments collected, net of refunds." />
                <Table
                  colSpan={4}
                  empty={(reportQ.data.collectionByMethod ?? []).length === 0}
                  head={<tr><Th>Method</Th><Th className="text-right">Collected</Th><Th className="text-right">Refunded</Th><Th className="text-right">Net</Th></tr>}
                >
                  {(reportQ.data.collectionByMethod ?? []).map((c) => (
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
                <CardHeader title="Expenses by category" subtitle="Spend recorded during the period." />
                <Table
                  colSpan={3}
                  empty={(reportQ.data.expensesByCategory ?? []).length === 0}
                  head={<tr><Th>Category</Th><Th className="text-right">Entries</Th><Th className="text-right">Amount</Th></tr>}
                >
                  {(reportQ.data.expensesByCategory ?? []).map((e) => (
                    <tr key={e.category} className="hover:bg-slate-50/60">
                      <Td className="font-medium text-slate-800">{e.category}</Td>
                      <Td className="text-right tabular-nums">{e.count}</Td>
                      <Td className="text-right font-semibold tabular-nums">{inr(e.amount)}</Td>
                    </tr>
                  ))}
                </Table>
              </Card>
            </div>
            {reportQ.data.note ? <p className="text-xs leading-relaxed text-slate-400">{reportQ.data.note}</p> : null}
          </div>
        ) : null
      ) : null}

      {/* ------------------------------ Expenses ------------------------------ */}
      {activeTab === 'expenses' ? (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-end justify-between gap-3 p-4">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Search" className="w-56">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input value={expSearch} onChange={(e) => setExpSearch(e.target.value)} placeholder="Vendor or description" className="pl-8" />
                  </div>
                </Field>
                <Field label="Status" className="w-36">
                  <Select value={expStatus} onChange={(e) => setExpStatus(e.target.value)}>
                    <option value="">All statuses</option>
                    {EXPENSE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                  </Select>
                </Field>
                <Field label="Category" className="w-48">
                  <Select value={expCategory} onChange={(e) => setExpCategory(e.target.value)}>
                    <option value="">All categories</option>
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </Field>
              </div>
              {canCreate ? (
                <Button onClick={openExpenseModal}><Plus className="h-4 w-4" /> New expense</Button>
              ) : null}
            </div>
          </Card>

          <Card>
            {expensesQ.isLoading ? <LoadingBlock label="Loading expenses." /> : expensesQ.error ? <ErrorBlock error={expensesQ.error} onRetry={() => expensesQ.refetch()} /> : expRows.length === 0 ? (
              <EmptyState icon={ReceiptText} title="No expenses found" hint={canCreate ? 'Record an expense to start tracking outlet spending.' : 'Try adjusting the filters.'} action={canCreate ? <Button onClick={openExpenseModal}><Plus className="h-4 w-4" /> New expense</Button> : undefined} />
            ) : (
              <Table
                colSpan={8}
                head={<tr><Th>Date</Th><Th>Category / Description</Th><Th>Outlet</Th><Th>Method</Th><Th className="text-right">Amount</Th><Th>Status</Th><Th>Submitted by</Th><Th className="text-right">Actions</Th></tr>}
              >
                {expRows.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/60">
                    <Td className="whitespace-nowrap text-xs text-slate-500">{fmtDate(e.expenseDate)}</Td>
                    <Td>
                      <p className="font-medium text-slate-800">{e.category?.name ?? 'Uncategorised'}</p>
                      <p className="max-w-[280px] truncate text-xs text-slate-500">{e.description}{e.vendorName ? ` - ${e.vendorName}` : ''}</p>
                    </Td>
                    <Td className="text-xs text-slate-600">{e.outlet?.name ?? '-'}</Td>
                    <Td><Badge tone="slate">{titleCase(e.paymentMethod)}</Badge></Td>
                    <Td className="text-right font-semibold tabular-nums">{inr(e.amount)}</Td>
                    <Td>
                      <StatusBadge status={e.status} />
                      {e.decisionNote ? <p className="mt-0.5 max-w-[140px] truncate text-[11px] text-slate-400" title={e.decisionNote}>{e.decisionNote}</p> : null}
                    </Td>
                    <Td className="text-xs text-slate-500">{e.createdByName ?? '-'}</Td>
                    <Td className="text-right">
                      {e.status === 'PENDING' && canApprove ? (
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="success" onClick={() => { setFormError(null); setDecisionNote(''); setDecision({ expense: e, decision: 'APPROVE' }); }}>
                            <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => { setFormError(null); setDecisionNote(''); setDecision({ expense: e, decision: 'REJECT' }); }}>
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </Button>
                        </div>
                      ) : e.status !== 'PENDING' ? (
                        <span className="text-xs text-slate-400">{e.approvedByName ? `By ${e.approvedByName}` : fmtDate(e.decidedAt)}</span>
                      ) : (
                        <span className="text-xs text-slate-400">Awaiting approval</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
            {!expensesQ.isLoading && !expensesQ.error && expRows.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
                <span>Page {expPage} of {expTotalPages} - {Number(expMeta.total ?? expRows.length)} expenses</span>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" disabled={expPage <= 1} onClick={() => setExpPage((p) => Math.max(1, p - 1))}><ChevronLeft className="h-3.5 w-3.5" /> Prev</Button>
                  <Button size="sm" variant="outline" disabled={expPage >= expTotalPages} onClick={() => setExpPage((p) => Math.min(expTotalPages, p + 1))}>Next <ChevronRight className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
            ) : null}
          </Card>
        </div>
      ) : null}

      {/* ------------------------------ Cash ------------------------------ */}
      {activeTab === 'cash' ? (
        !canCashRead ? <AccessDenied permission="cash:read" /> : (
          <div className="space-y-5">
            <Card>
              <CardHeader
                title="My open drawer"
                subtitle={outletId ? 'Only the cashier who opened a drawer can record movements or close it.' : 'Select an outlet to view its drawer.'}
                actions={current ? (
                  <>
                    <Button variant="outline" onClick={openMoveModal}><ArrowDownToLine className="h-4 w-4" /> Cash in / out</Button>
                    <Button variant="danger" onClick={openCloseModal}><Lock className="h-4 w-4" /> Close drawer</Button>
                  </>
                ) : canCashOperate ? (
                  <Button onClick={() => { setFormError(null); setOpenForm({ openingFloat: '0', notes: '' }); setOpenModal(true); }} disabled={!outletId}>
                    <LockOpen className="h-4 w-4" /> Open drawer
                  </Button>
                ) : null}
              />
              {currentQ.isLoading ? <LoadingBlock label="Checking drawer status." /> : currentQ.error ? <ErrorBlock error={currentQ.error} onRetry={() => currentQ.refetch()} /> : !current ? (
                <EmptyState icon={Wallet} title="No open cash drawer" hint="Open a drawer for the selected outlet to start collecting cash payments." action={canCashOperate && outletId ? <Button onClick={() => { setFormError(null); setOpenForm({ openingFloat: '0', notes: '' }); setOpenModal(true); }}><LockOpen className="h-4 w-4" /> Open drawer</Button> : undefined} />
              ) : (
                <div className="space-y-4 p-4">
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                    <div className="rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200/70">
                      <p className="text-[11px] uppercase tracking-wide text-slate-400">Opening float</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{inr(current.breakdown?.openingFloat ?? current.openingFloat)}</p>
                    </div>
                    <div className="rounded-lg bg-emerald-50 p-3 ring-1 ring-emerald-200/70">
                      <p className="text-[11px] uppercase tracking-wide text-emerald-600/80">Cash sales</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-emerald-800">{inr(current.breakdown?.cashSales ?? 0)}</p>
                    </div>
                    <div className="rounded-lg bg-amber-50 p-3 ring-1 ring-amber-200/70">
                      <p className="text-[11px] uppercase tracking-wide text-amber-600/80">Cash in / out</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-amber-800">{inr(current.breakdown?.cashIn ?? 0)} / {inr(current.breakdown?.cashOut ?? 0)}</p>
                    </div>
                    <div className="rounded-lg bg-rose-50 p-3 ring-1 ring-rose-200/70">
                      <p className="text-[11px] uppercase tracking-wide text-rose-600/80">Cash refunds</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-rose-800">{inr(current.breakdown?.cashRefunds ?? 0)}</p>
                    </div>
                    <div className="rounded-lg bg-slate-900 p-3">
                      <p className="text-[11px] uppercase tracking-wide text-slate-400">Expected in drawer</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-white">{inr(current.liveExpectedCash ?? current.breakdown?.expectedCash ?? 0)}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-slate-500">
                    <span>Opened {fmtDateTime(current.openedAt)}</span>
                    {current.notes ? <span>Notes: {current.notes}</span> : null}
                  </div>
                  {current.movements && current.movements.length > 0 ? (
                    <div className="overflow-hidden rounded-lg border border-slate-200">
                      <Table colSpan={4} head={<tr><Th>Time</Th><Th>Type</Th><Th>Reason</Th><Th className="text-right">Amount</Th></tr>}>
                        {current.movements.map((m) => (
                          <tr key={m.id} className="hover:bg-slate-50/60">
                            <Td className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(m.createdAt)}</Td>
                            <Td><Badge tone={m.type === 'CASH_OUT' || m.type === 'CASH_REFUND' ? 'red' : m.type === 'OPENING' ? 'slate' : 'green'}>{titleCase(m.type)}</Badge></Td>
                            <Td className="text-slate-700">{m.reason}</Td>
                            <Td className="text-right font-medium tabular-nums">{inr(m.amount)}</Td>
                          </tr>
                        ))}
                      </Table>
                    </div>
                  ) : null}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Cash session history"
                subtitle="Drawer sessions across outlets in your scope."
                actions={
                  <Select value={cashStatus} onChange={(e) => setCashStatus(e.target.value)} className="h-8 w-36 text-xs">
                    <option value="">All statuses</option>
                    <option value="OPEN">Open</option>
                    <option value="CLOSED">Closed</option>
                  </Select>
                }
              />
              {cashQ.isLoading ? <LoadingBlock label="Loading cash sessions." /> : cashQ.error ? <ErrorBlock error={cashQ.error} onRetry={() => cashQ.refetch()} /> : sessions.length === 0 ? (
                <EmptyState icon={Wallet} title="No cash sessions yet" hint="Open a drawer to begin a session." />
              ) : (
                <Table
                  colSpan={9}
                  head={<tr><Th>Opened</Th><Th>Opened by</Th><Th className="text-right">Opening float</Th><Th className="text-right">Expected</Th><Th className="text-right">Counted</Th><Th className="text-right">Variance</Th><Th>Status</Th><Th>Closed</Th><Th className="text-right">Actions</Th></tr>}
                >
                  {sessions.map((s) => {
                    const variance = s.status === 'CLOSED' ? num(s.variance ?? (num(s.countedCash) - num(s.expectedCash))) : num((s.liveExpectedCash ?? s.breakdown?.expectedCash ?? 0) - num(s.openingFloat));
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/60">
                        <Td className="whitespace-nowrap text-xs text-slate-600">{fmtDateTime(s.openedAt)}</Td>
                        <Td className="text-xs text-slate-700">{s.openedByName ?? '-'}</Td>
                        <Td className="text-right tabular-nums">{inr(s.openingFloat)}</Td>
                        <Td className="text-right tabular-nums">{inr(s.liveExpectedCash ?? s.expectedCash ?? s.breakdown?.expectedCash ?? 0)}</Td>
                        <Td className="text-right tabular-nums">{s.status === 'CLOSED' ? inr(s.countedCash) : '-'}</Td>
                        <Td className={`text-right tabular-nums ${s.status === 'CLOSED' ? (Math.abs(variance) < 0.01 ? 'text-emerald-700' : 'text-rose-600') : 'text-slate-500'}`}>{s.status === 'CLOSED' ? inr(s.variance ?? 0) : '-'}</Td>
                        <Td><StatusBadge status={s.status} /></Td>
                        <Td className="whitespace-nowrap text-xs text-slate-500">{s.closedAt ? fmtDateTime(s.closedAt) : '-'}</Td>
                        <Td className="text-right">
                          <Button size="sm" variant="outline" onClick={() => setViewSessionId(s.id)}><Eye className="h-3.5 w-3.5" /> View</Button>
                        </Td>
                      </tr>
                    );
                  })}
                </Table>
              )}
            </Card>
          </div>
        )
      ) : null}

      {/* ------------------------------ Categories ------------------------------ */}
      {activeTab === 'categories' ? (
        !canRead ? <AccessDenied permission="finance:read" /> : (
          <Card>
            <CardHeader
              title="Expense categories"
              subtitle="Categories available when recording outlet expenses."
              actions={canApprove ? <Button onClick={() => { setFormError(null); setCatForm({ name: '', description: '', isActive: true }); setCatModal(true); }}><Plus className="h-4 w-4" /> New category</Button> : null}
            />
            {categoriesQ.isLoading ? <LoadingBlock label="Loading categories." /> : categoriesQ.error ? <ErrorBlock error={categoriesQ.error} onRetry={() => categoriesQ.refetch()} /> : categories.length === 0 ? (
              <EmptyState icon={Tags} title="No expense categories" hint="Create categories such as Utilities, Rent or Supplies to classify spending." />
            ) : (
              <Table
                colSpan={4}
                head={<tr><Th>Category</Th><Th>Description</Th><Th className="text-right">Expenses</Th><Th>Status</Th></tr>}
              >
                {categories.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/60">
                    <Td className="font-medium text-slate-800">{c.name}</Td>
                    <Td className="text-xs text-slate-500">{c.description || '-'}</Td>
                    <Td className="text-right tabular-nums">{c._count?.expenses ?? 0}</Td>
                    <Td><Badge tone={c.isActive ? 'green' : 'slate'}>{c.isActive ? 'Active' : 'Inactive'}</Badge></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        )
      ) : null}

      {/* ------------------------------ Modals ------------------------------ */}
      <Modal
        open={expModal}
        onClose={() => setExpModal(false)}
        title="Record expense"
        description="Expenses start as pending and need approval from a manager or finance user."
        footer={
          <>
            <Button variant="outline" onClick={() => setExpModal(false)}>Cancel</Button>
            <Button onClick={submitExpense} loading={busy === 'expense'} disabled={!expForm.outletId || !expForm.categoryId || !expForm.amount || expForm.description.trim().length < 3}>Submit expense</Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Outlet" required>
              <Select value={expForm.outletId} onChange={(e) => setExpForm({ ...expForm, outletId: e.target.value })}>
                <option value="">Select outlet</option>
                {(me?.outlets ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select>
            </Field>
            <Field label="Category" required>
              <Select value={expForm.categoryId} onChange={(e) => setExpForm({ ...expForm, categoryId: e.target.value })}>
                <option value="">Select category</option>
                {activeCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Amount" required>
              <Input type="number" min="0" step="0.01" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} placeholder="0.00" />
            </Field>
            <Field label="Expense date" required>
              <Input type="date" value={expForm.expenseDate} onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })} />
            </Field>
            <Field label="Payment method" required>
              <Select value={expForm.paymentMethod} onChange={(e) => setExpForm({ ...expForm, paymentMethod: e.target.value })}>
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}
              </Select>
            </Field>
            <Field label="Vendor (optional)">
              <Input value={expForm.vendorName} onChange={(e) => setExpForm({ ...expForm, vendorName: e.target.value })} placeholder="Vendor or payee name" />
            </Field>
          </div>
          <Field label="Description" required>
            <Textarea value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} placeholder="What was this expense for?" />
          </Field>
          <Field label="Receipt URL (optional)" hint="An /uploads/... path or an http(s) URL.">
            <Input value={expForm.receiptUrl} onChange={(e) => setExpForm({ ...expForm, receiptUrl: e.target.value })} placeholder="/uploads/receipts/..." />
          </Field>
          {formError ? <ErrorNote error={formError} /> : null}
        </div>
      </Modal>

      <Modal
        open={!!decision}
        onClose={() => setDecision(null)}
        title={decision?.decision === 'APPROVE' ? 'Approve expense' : 'Reject expense'}
        description={decision ? `${decision.expense.category?.name ?? 'Expense'} - ${inr(decision.expense.amount)} - ${decision.expense.description}` : undefined}
        footer={
          <>
            <Button variant="outline" onClick={() => setDecision(null)}>Cancel</Button>
            <Button variant={decision?.decision === 'APPROVE' ? 'success' : 'danger'} loading={busy === 'decision'} onClick={submitDecision}>
              {decision?.decision === 'APPROVE' ? 'Approve expense' : 'Reject expense'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={decision?.decision === 'APPROVE' ? 'Approval note (optional)' : 'Reason for rejection'}>
            <Textarea value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} placeholder={decision?.decision === 'APPROVE' ? 'Optional note for the records' : 'Explain why this expense is rejected'} />
          </Field>
          {decision?.decision === 'APPROVE' ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 ring-1 ring-amber-200">
              Approved cash-method expenses may be posted against your open cash drawer for the outlet. Make sure your drawer is open if required.
            </p>
          ) : null}
          {formError ? <ErrorNote error={formError} /> : null}
        </div>
      </Modal>

      <Modal
        open={catModal}
        onClose={() => setCatModal(false)}
        title="New expense category"
        footer={
          <>
            <Button variant="outline" onClick={() => setCatModal(false)}>Cancel</Button>
            <Button onClick={submitCategory} loading={busy === 'category'} disabled={catForm.name.trim().length < 2}>Create category</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Name" required><Input value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} placeholder="e.g. Utilities" /></Field>
          <Field label="Description (optional)"><Textarea value={catForm.description} onChange={(e) => setCatForm({ ...catForm, description: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-orange-600" checked={catForm.isActive} onChange={(e) => setCatForm({ ...catForm, isActive: e.target.checked })} /> Active
          </label>
          {formError ? <ErrorNote error={formError} /> : null}
        </div>
      </Modal>

      <Modal
        open={openModal}
        onClose={() => setOpenModal(false)}
        title="Open cash drawer"
        description={outletId ? `Start a new drawer session for ${me?.outlets.find((o) => o.id === outletId)?.name ?? 'this outlet'}.` : 'Select an outlet first.'}
        footer={
          <>
            <Button variant="outline" onClick={() => setOpenModal(false)}>Cancel</Button>
            <Button onClick={submitOpen} loading={busy === 'open'} disabled={!outletId}>Open drawer</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Opening float" required hint="Cash already in the drawer at the start of the shift.">
            <Input type="number" min="0" step="0.01" value={openForm.openingFloat} onChange={(e) => setOpenForm({ ...openForm, openingFloat: e.target.value })} />
          </Field>
          <Field label="Notes (optional)"><Textarea value={openForm.notes} onChange={(e) => setOpenForm({ ...openForm, notes: e.target.value })} placeholder="Shift, terminal or handover notes" /></Field>
          {formError ? <ErrorNote error={formError} /> : null}
        </div>
      </Modal>

      <Modal
        open={moveModal}
        onClose={() => setMoveModal(false)}
        title="Cash movement"
        description="Record petty cash added to or removed from the open drawer."
        footer={
          <>
            <Button variant="outline" onClick={() => setMoveModal(false)}>Cancel</Button>
            <Button onClick={submitMovement} loading={busy === 'movement'} disabled={!moveForm.amount || moveForm.reason.trim().length < 3}>Record movement</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Movement type" required>
            <Select value={moveForm.type} onChange={(e) => setMoveForm({ ...moveForm, type: e.target.value })}>
              <option value="CASH_IN">Cash in (add to drawer)</option>
              <option value="CASH_OUT">Cash out (remove from drawer)</option>
            </Select>
          </Field>
          <Field label="Amount" required><Input type="number" min="0" step="0.01" value={moveForm.amount} onChange={(e) => setMoveForm({ ...moveForm, amount: e.target.value })} placeholder="0.00" /></Field>
          <Field label="Reason" required><Textarea value={moveForm.reason} onChange={(e) => setMoveForm({ ...moveForm, reason: e.target.value })} placeholder="e.g. Petty cash for vegetables" /></Field>
          {formError ? <ErrorNote error={formError} /> : null}
        </div>
      </Modal>

      <Modal
        open={closeModal}
        onClose={() => setCloseModal(false)}
        title="Close cash drawer"
        description="Count the physical cash in the drawer and enter the total. The session cannot be reopened."
        footer={
          <>
            <Button variant="outline" onClick={() => setCloseModal(false)}>Cancel</Button>
            <Button variant="danger" onClick={submitClose} loading={busy === 'close'}>Close drawer</Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-lg bg-slate-50 p-3 text-sm ring-1 ring-slate-200/70">
            <span className="text-slate-500">Expected in drawer: </span>
            <span className="font-semibold tabular-nums text-slate-900">{inr(current?.liveExpectedCash ?? current?.breakdown?.expectedCash ?? 0)}</span>
          </div>
          <Field label="Counted cash" required hint="Physical cash counted in the drawer.">
            <Input type="number" min="0" step="0.01" value={closeForm.countedCash} onChange={(e) => setCloseForm({ ...closeForm, countedCash: e.target.value })} />
          </Field>
          {closeForm.countedCash !== '' ? (() => {
            const diff = num(closeForm.countedCash) - num(current?.liveExpectedCash ?? current?.breakdown?.expectedCash ?? 0);
            return (
              <p className={`text-xs ${Math.abs(diff) < 0.01 ? 'text-emerald-700' : diff > 0 ? 'text-blue-700' : 'text-rose-600'}`}>
                Variance: <strong className="tabular-nums">{inr(diff)}</strong> ({diff > 0 ? 'over' : diff < 0 ? 'short' : 'balanced'})
              </p>
            );
          })() : null}
          <Field label="Closing notes (optional)"><Textarea value={closeForm.notes} onChange={(e) => setCloseForm({ ...closeForm, notes: e.target.value })} /></Field>
          {formError ? <ErrorNote error={formError} /> : null}
        </div>
      </Modal>

      <Modal
        open={!!viewSessionId}
        onClose={() => setViewSessionId(null)}
        title="Cash session detail"
        description={detail ? `${detail.status} - opened ${fmtDateTime(detail.openedAt)}` : undefined}
        wide
        footer={<Button variant="outline" onClick={() => setViewSessionId(null)}>Close</Button>}
      >
        {sessionQ.isLoading ? <LoadingBlock label="Loading session." /> : sessionQ.error ? <ErrorBlock error={sessionQ.error} onRetry={() => sessionQ.refetch()} /> : detail ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200/70"><p className="text-[11px] uppercase text-slate-400">Opening float</p><p className="mt-1 font-semibold tabular-nums">{inr(detail.breakdown?.openingFloat ?? detail.openingFloat)}</p></div>
              <div className="rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200/70"><p className="text-[11px] uppercase text-slate-400">Cash sales</p><p className="mt-1 font-semibold tabular-nums">{inr(detail.breakdown?.cashSales ?? 0)}</p></div>
              <div className="rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200/70"><p className="text-[11px] uppercase text-slate-400">Expected</p><p className="mt-1 font-semibold tabular-nums">{inr(detail.expectedCash ?? detail.breakdown?.expectedCash ?? 0)}</p></div>
              <div className="rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200/70"><p className="text-[11px] uppercase text-slate-400">Counted / variance</p><p className="mt-1 font-semibold tabular-nums">{inr(detail.countedCash ?? 0)} / {detail.variance != null ? inr(detail.variance) : '-'}</p></div>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
              <span>Opened by {detail.openedByName ?? '-'}</span>
              {detail.closedAt ? <span>Closed {fmtDateTime(detail.closedAt)} by {detail.closedByName ?? '-'}</span> : null}
              {detail.notes ? <span>Opening notes: {detail.notes}</span> : null}
              {detail.closingNotes ? <span>Closing notes: {detail.closingNotes}</span> : null}
            </div>
            {(detail.movements ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No movements recorded in this session.</p>
            ) : (
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <Table colSpan={4} head={<tr><Th>Time</Th><Th>Type</Th><Th>Reason</Th><Th className="text-right">Amount</Th></tr>}>
                  {(detail.movements ?? []).map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/60">
                      <Td className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(m.createdAt)}</Td>
                      <Td><Badge tone={m.type === 'CASH_OUT' || m.type === 'CASH_REFUND' ? 'red' : m.type === 'OPENING' ? 'slate' : 'green'}>{titleCase(m.type)}</Badge></Td>
                      <Td className="text-slate-700">{m.reason}</Td>
                      <Td className="text-right font-medium tabular-nums">{inr(m.amount)}</Td>
                    </tr>
                  ))}
                </Table>
              </div>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
