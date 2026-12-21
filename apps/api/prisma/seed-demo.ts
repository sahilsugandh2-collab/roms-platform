/* eslint-disable no-console */
import { PrismaClient } from '@prisma/client';
import { computeOrderTotals } from '@roms/shared-types';
import { StockLedgerService } from '../src/modules/inventory/stock-ledger.service';
import * as D from './seed-data';

export interface DemoCtx {
  prisma: PrismaClient;
  orgId: string;
  ledger: StockLedgerService;
  outlets: Record<string, { id: string; name: string; code: string }>;
  users: Record<string, { id: string; fullName: string; email: string }>;
  employees: Record<string, { id: string; userId: string | null; outletId: string | null; fullName: string }>;
  suppliers: Record<string, { id: string; name: string }>;
  items: Record<string, { id: string; name: string; sku: string; baseUnitId: string; baseCode: string; cost: number }>;
  uoms: Record<string, { id: string; kind: string; factorToBase: number }>;
  menuItems: Record<string, { id: string; name: string; price: number; taxRate: number; isVeg: boolean; categoryId: string; categoryName: string; unitCost: number }>;
  locations: Record<string, string>;
  stations: Record<string, string>;
  departments: Record<string, string>;
  tables: Record<string, { id: string; name: string }[]>;
  roles: Record<string, string>;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
const ymdUtc = (d: Date) => d.toISOString().slice(0, 10);
const IST_OFFSET_MS = 5.5 * 3600 * 1000;
/** A Date at the given IST wall-clock time for the day `daysAgo` before today (UTC date arithmetic is fine for demo data). */
function istDate(daysAgo: number, hour: number, minute = 0): Date {
  const now = new Date();
  const utcWall = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysAgo, hour, minute, 0);
  return new Date(utcWall - IST_OFFSET_MS);
}
function istDayKey(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export async function seedDemoData(ctx: DemoCtx): Promise<void> {
  const { prisma, orgId } = ctx;
  const U = ctx.users;
  const E = ctx.employees;
  const O = ctx.outlets;
  const outletKeys = ['outlet1', 'outlet2', 'outlet3'] as const;
  const owner = U['owner@spiceroute.test'];
  const gm = U['gm@spiceroute.test'];
  const om1 = U['outlet.manager@spiceroute.test'];
  const om2 = U['outlet2.manager@spiceroute.test'];
  const kitchenMgr = U['kitchen.manager@spiceroute.test'];
  const cashier = U['cashier@spiceroute.test'];
  const waiter = U['waiter@spiceroute.test'];
  const floor = U['floor@spiceroute.test'];
  const inv = U['inventory@spiceroute.test'];
  const purchase = U['purchase@spiceroute.test'];
  const accounts = U['accounts@spiceroute.test'];
  const hr = U['hr@spiceroute.test'];
  const quality = U['quality@spiceroute.test'];
  const chefMain = U['chef.main@spiceroute.test'];
  const chefTandoor = U['chef.tandoor@spiceroute.test'];

  // ───────────────────────────── Shifts & schedule ─────────────────────────────
  const shiftIds: Record<string, string[]> = {};
  for (const okey of outletKeys) {
    shiftIds[okey] = [];
    for (const s of D.SHIFTS) {
      let row = await prisma.shift.findFirst({ where: { outletId: O[okey].id, name: s.name } });
      if (!row) row = await prisma.shift.create({ data: { organizationId: orgId, outletId: O[okey].id, name: s.name, startTime: s.startTime, endTime: s.endTime, breakMinutes: s.breakMinutes, isActive: true } });
      shiftIds[okey].push(row.id);
    }
  }
  const outlet1Employees = Object.values(E).filter((e) => e.outletId === O.outlet1.id);
  for (let dayOffset = 0; dayOffset <= 1; dayOffset++) {
    const workDate = new Date(`${ymdUtc(istDate(dayOffset, 12))}T00:00:00.000Z`);
    for (let i = 0; i < outlet1Employees.length; i++) {
      const emp = outlet1Employees[i];
      const shiftId = shiftIds.outlet1[i % 2 === 0 ? 1 : 0];
      const existing = await prisma.employeeShift.findUnique({ where: { employeeId_workDate_shiftId: { employeeId: emp.id, workDate, shiftId } } });
      if (!existing) await prisma.employeeShift.create({ data: { organizationId: orgId, outletId: O.outlet1.id, employeeId: emp.id, shiftId, workDate, status: 'SCHEDULED' } });
    }
  }

  // ───────────────────────────── Attendance (today) ─────────────────────────────
  for (const email of ['cashier@spiceroute.test', 'waiter@spiceroute.test', 'chef.main@spiceroute.test', 'chef.tandoor@spiceroute.test', 'floor@spiceroute.test']) {
    const emp = E[email];
    if (!emp) continue;
    const workDate = new Date(`${ymdUtc(istDate(0, 12))}T00:00:00.000Z`);
    const existing = await prisma.attendanceRecord.findUnique({ where: { employeeId_workDate: { employeeId: emp.id, workDate } } });
    if (!existing) {
      const checkInAt = istDate(0, 9, email.includes('chef.tandoor') ? 25 : 5);
      await prisma.attendanceRecord.create({ data: { organizationId: orgId, outletId: O.outlet1.id, employeeId: emp.id, workDate, checkInAt, status: email.includes('chef.tandoor') ? 'LATE' : 'PRESENT', minutesLate: email.includes('chef.tandoor') ? 25 : null, markedByUserId: om1.id } });
    }
  }

  // ───────────────────────────── Tasks ─────────────────────────────
  if ((await prisma.task.count({ where: { organizationId: orgId } })) === 0) {
    const tandoorEmp = E['chef.tandoor@spiceroute.test'];
    const mainEmp = E['chef.main@spiceroute.test'];
    const floorEmp = E['floor@spiceroute.test'];
    const waiterEmp = E['waiter@spiceroute.test'];
    const makeTask = async (t: { title: string; description: string; priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; status: string; emp?: { id: string; userId: string | null }; createdBy: string; dueAt: Date; recurrenceRule?: 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY'; startedAt?: Date; submittedAt?: Date; completedAt?: Date; verifiedBy?: string; rejectionReason?: string; events: { from?: string; to: string; by: string; note?: string; at: Date }[] }) => {
      const task = await prisma.task.create({
        data: {
          organizationId: orgId, outletId: O.outlet1.id, title: t.title, description: t.description, departmentId: ctx.departments.kitchen, priority: t.priority, status: t.status as any,
          assignedToEmployeeId: t.emp?.id ?? null, assignedToUserId: t.emp?.userId ?? null, createdByUserId: t.createdBy, dueAt: t.dueAt, recurrenceRule: (t.recurrenceRule ?? 'NONE') as any,
          startedAt: t.startedAt ?? null, submittedAt: t.submittedAt ?? null, completedAt: t.completedAt ?? null, verifiedByUserId: t.verifiedBy ?? null, rejectionReason: t.rejectionReason ?? null,
        },
      });
      for (const ev of t.events) await prisma.taskStatusEvent.create({ data: { organizationId: orgId, taskId: task.id, fromStatus: ev.from ?? null, toStatus: ev.to, changedByUserId: ev.by, note: ev.note ?? null, createdAt: ev.at } });
      return task;
    };
    await makeTask({ title: 'Deep clean tandoor oven', description: 'Remove carbon build-up from the tandoor chamber and check the clay lining before the weekend rush.', priority: 'HIGH', status: 'PENDING', emp: tandoorEmp, createdBy: kitchenMgr.id, dueAt: istDate(-1, 18, 0), events: [{ to: 'PENDING', by: kitchenMgr.id, note: 'Task created', at: istDate(0, 9, 0) }] });
    await makeTask({ title: 'Dairy chiller stock rotation check', description: 'Verify FIFO labelling on paneer, butter, cream and milk. Discard anything past its use-by date and log wastage.', priority: 'MEDIUM', status: 'IN_PROGRESS', emp: mainEmp, createdBy: kitchenMgr.id, dueAt: istDate(0, 17, 0), startedAt: istDate(0, 10, 15), events: [{ to: 'PENDING', by: kitchenMgr.id, at: istDate(1, 9, 0) }, { from: 'PENDING', to: 'ACCEPTED', by: mainEmp.userId ?? om1.id, at: istDate(0, 9, 40) }, { from: 'ACCEPTED', to: 'IN_PROGRESS', by: mainEmp.userId ?? om1.id, at: istDate(0, 10, 15) }] });
    await makeTask({ title: 'Weekly pest control register update', description: 'Update the pest control register with this week’s inspection findings and upload the signed sheet.', priority: 'HIGH', status: 'SUBMITTED', emp: floorEmp, createdBy: kitchenMgr.id, dueAt: istDate(0, 18, 0), startedAt: istDate(0, 9, 30), submittedAt: istDate(0, 11, 45), events: [{ to: 'PENDING', by: kitchenMgr.id, at: istDate(2, 9, 0) }, { from: 'PENDING', to: 'ACCEPTED', by: floorEmp.userId ?? om1.id, at: istDate(1, 9, 10) }, { from: 'ACCEPTED', to: 'IN_PROGRESS', by: floorEmp.userId ?? om1.id, at: istDate(0, 9, 30) }, { from: 'IN_PROGRESS', to: 'SUBMITTED', by: floorEmp.userId ?? om1.id, note: 'Register updated; awaiting manager verification.', at: istDate(0, 11, 45) }] });
    const done = await makeTask({ title: 'Fix leaking hand-wash tap', description: 'Plumber attended and replaced the washer in the service corridor hand-wash station.', priority: 'MEDIUM', status: 'COMPLETED', emp: waiterEmp, createdBy: floor.id, dueAt: istDate(1, 16, 0), startedAt: istDate(2, 10, 0), submittedAt: istDate(2, 12, 30), completedAt: istDate(2, 14, 0), verifiedBy: om1.id, events: [{ to: 'PENDING', by: floor.id, at: istDate(3, 11, 0) }, { from: 'PENDING', to: 'ACCEPTED', by: waiterEmp.userId ?? om1.id, at: istDate(3, 11, 20) }, { from: 'ACCEPTED', to: 'IN_PROGRESS', by: waiterEmp.userId ?? om1.id, at: istDate(2, 10, 0) }, { from: 'IN_PROGRESS', to: 'SUBMITTED', by: waiterEmp.userId ?? om1.id, at: istDate(2, 12, 30) }, { from: 'SUBMITTED', to: 'COMPLETED', by: om1.id, note: 'Verified in person. Tap works fine.', at: istDate(2, 14, 0) }] });
    await prisma.taskComment.create({ data: { taskId: done.id, authorUserId: om1.id, body: 'Verified and closed. Please monitor for drips over the next two days.' } });
    await makeTask({ title: 'Record fridge temperatures before opening', description: 'Log main walk-in, dairy chiller and freezer readings in the temperature register.', priority: 'MEDIUM', status: 'PENDING', emp: mainEmp, createdBy: kitchenMgr.id, dueAt: istDate(-1, 9, 0), recurrenceRule: 'DAILY', events: [{ to: 'PENDING', by: kitchenMgr.id, note: 'Recurring daily task', at: istDate(0, 9, 0) }] });
  }

  // ───────────────────────────── Checklists ─────────────────────────────
  const templateByKey: Record<string, { id: string; outletId: string; items: { id: string; label: string }[] }> = {};
  for (const t of D.CHECKLIST_TEMPLATES) {
    const outletId = t.outlet ? O[t.outlet].id : null;
    let tpl = await prisma.checklistTemplate.findFirst({ where: { organizationId: orgId, title: t.title }, include: { items: { orderBy: { sortOrder: 'asc' } } } });
    if (!tpl) {
      tpl = await prisma.checklistTemplate.create({
        data: {
          organizationId: orgId, outletId, title: t.title, description: t.description, category: t.category as any, frequency: t.frequency as any, isActive: true, createdByUserId: quality.id,
          items: { create: t.items.map((it, idx) => ({ label: it.label, requiresPhoto: !!it.requiresPhoto, requiresValue: !!it.requiresValue, valueUnit: it.valueUnit ?? null, sortOrder: idx })) },
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
    }
    templateByKey[t.key] = { id: tpl.id, outletId: outletId as string, items: tpl.items.map((i) => ({ id: i.id, label: i.label })) };
  }

  const makeRun = async (templateKey: string, outletKey: 'outlet1' | 'outlet2', daysAgo: number, status: string, opts: { submittedBy?: string; submittedAt?: Date; verifiedBy?: string; verifiedAt?: Date; verifyNote?: string; assigned?: string; results?: (string | null)[]; values?: (string | null)[]; notes?: string } = {}) => {
    const tpl = templateByKey[templateKey];
    if (!tpl) return;
    const outletId = O[outletKey].id;
    const runDate = new Date(`${ymdUtc(istDate(daysAgo, 12))}T00:00:00.000Z`);
    const existing = await prisma.checklistRun.findUnique({ where: { templateId_outletId_runDate: { templateId: tpl.id, outletId, runDate } } });
    if (existing) return;
    const run = await prisma.checklistRun.create({
      data: {
        organizationId: orgId, outletId, templateId: tpl.id, runDate, status: status as any, assignedToEmployeeId: opts.assigned ?? E['chef.main@spiceroute.test']?.id ?? null,
        startedByUserId: ['IN_PROGRESS', 'SUBMITTED', 'VERIFIED'].includes(status) ? kitchenMgr.id : null,
        submittedByUserId: opts.submittedBy ?? null, submittedAt: opts.submittedAt ?? null, verifiedByUserId: opts.verifiedBy ?? null, verifiedAt: opts.verifiedAt ?? null,
        notes: opts.notes ?? null, verificationNote: opts.verifyNote ?? null,
      },
    });
    for (let i = 0; i < tpl.items.length; i++) {
      const it = tpl.items[i];
      const result = opts.results ? opts.results[i] ?? null : status === 'PENDING' ? null : 'OK';
      await prisma.checklistRunItem.create({ data: { runId: run.id, templateItemId: it.id, label: it.label, result: result as any, value: opts.values ? opts.values[i] ?? null : null } });
    }
  };
  await makeRun('opening', 'outlet1', 0, 'PENDING', { assigned: E['chef.main@spiceroute.test']?.id });
  await makeRun('fridge', 'outlet1', 0, 'SUBMITTED', { submittedBy: chefMain.id, submittedAt: istDate(0, 9, 20), results: ['OK', 'OK', 'NOT_OK'], values: ['3', '3', '-12'], notes: 'Freezer unit running warmer than target (-12°C). Engineer informed.' });
  await makeRun('closing', 'outlet1', 1, 'VERIFIED', { submittedBy: chefTandoor.id, submittedAt: istDate(1, 23, 20), verifiedBy: om1.id, verifiedAt: istDate(1, 23, 45), verifyNote: 'All closing steps completed.' });
  await makeRun('hygiene', 'outlet2', 0, 'PENDING', { assigned: E['outlet2.manager@spiceroute.test']?.id });

  // ───────────────────────────── Finance: expense categories & expenses ─────────────────────────────
  const expCatId: Record<string, string> = {};
  for (const name of D.EXPENSE_CATEGORIES) {
    let row = await prisma.expenseCategory.findFirst({ where: { organizationId: orgId, name } });
    if (!row) row = await prisma.expenseCategory.create({ data: { organizationId: orgId, name, isActive: true } });
    expCatId[name] = row.id;
  }
  if ((await prisma.expense.count({ where: { organizationId: orgId } })) === 0) {
    const dayDate = (daysAgo: number) => new Date(`${ymdUtc(istDate(daysAgo, 12))}T00:00:00.000Z`);
    const mkExpense = async (e: { outlet: string; category: string; amount: number; daysAgo: number; method: string; vendor?: string; description: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; createdBy: string; approvedBy?: string; note?: string }) => {
      await prisma.expense.create({
        data: {
          organizationId: orgId, outletId: O[e.outlet].id, categoryId: expCatId[e.category], amount: e.amount, expenseDate: dayDate(e.daysAgo), paymentMethod: e.method, vendorName: e.vendor ?? null,
          description: e.description, status: e.status, createdByUserId: e.createdBy, approvedByUserId: e.status === 'PENDING' ? null : e.approvedBy ?? null, decidedAt: e.status === 'PENDING' ? null : istDate(e.daysAgo, 15, 0), decisionNote: e.status === 'PENDING' ? null : e.note ?? 'Approved against invoice.',
        },
      });
    };
    await mkExpense({ outlet: 'outlet1', category: 'Rent', amount: 85000, daysAgo: 10, method: 'BANK_TRANSFER', vendor: 'Sri Venkateshwara Estates', description: 'Monthly rent — Jubilee Hills premises (demo)', status: 'APPROVED', createdBy: accounts.id, approvedBy: gm.id });
    await mkExpense({ outlet: 'outlet1', category: 'Utilities', amount: 18450, daysAgo: 8, method: 'UPI', vendor: 'TSSPDCL', description: 'Electricity bill for the previous month', status: 'APPROVED', createdBy: accounts.id, approvedBy: gm.id });
    await mkExpense({ outlet: 'outlet2', category: 'Utilities', amount: 12180, daysAgo: 8, method: 'UPI', vendor: 'TSSPDCL', description: 'Electricity bill for the previous month', status: 'APPROVED', createdBy: accounts.id, approvedBy: gm.id });
    await mkExpense({ outlet: 'outlet3', category: 'Rent', amount: 62000, daysAgo: 10, method: 'BANK_TRANSFER', vendor: 'Cyber Heights Developers', description: 'Monthly rent — Gachibowli premises (demo)', status: 'APPROVED', createdBy: accounts.id, approvedBy: gm.id });
    await mkExpense({ outlet: 'outlet1', category: 'Kitchen Supplies', amount: 6250, daysAgo: 5, method: 'UPI', vendor: 'Metro Foods & Beverages', description: 'Packaging boxes and paper cups restock', status: 'APPROVED', createdBy: accounts.id, approvedBy: gm.id });
    await mkExpense({ outlet: 'outlet3', category: 'Marketing', amount: 12000, daysAgo: 4, method: 'UPI', vendor: 'AdSpark Digital', description: 'Social media promotion for the new menu', status: 'APPROVED', createdBy: accounts.id, approvedBy: gm.id });
    await mkExpense({ outlet: 'outlet2', category: 'Repairs & Maintenance', amount: 4800, daysAgo: 3, method: 'CASH', vendor: 'CoolAir Services', description: 'AC servicing in the terrace section', status: 'APPROVED', createdBy: accounts.id, approvedBy: gm.id });
    await mkExpense({ outlet: 'outlet1', category: 'Kitchen Supplies', amount: 2400, daysAgo: 0, method: 'CASH', vendor: 'Sri Gas Agencies', description: 'Commercial LPG cylinder refill', status: 'PENDING', createdBy: om1.id });
    await mkExpense({ outlet: 'outlet2', category: 'Miscellaneous', amount: 3500, daysAgo: 0, method: 'UPI', vendor: 'PestShield Services', description: 'Monthly pest control treatment', status: 'PENDING', createdBy: om2.id });
  }

  // ───────────────────────────── Procurement demo records ─────────────────────────────
  if ((await prisma.purchaseRequest.count({ where: { organizationId: orgId } })) === 0) {
    const prLines = [
      { itemKey: 'paneer', qty: 10, unit: 'KG', price: 420 },
      { itemKey: 'chicken', qty: 20, unit: 'KG', price: 260 },
      { itemKey: 'coffee', qty: 2, unit: 'KG', price: 1100 },
    ];
    const total = round2(prLines.reduce((a, l) => a + l.qty * l.price, 0));
    const pr = await prisma.purchaseRequest.create({
      data: {
        organizationId: orgId, outletId: O.outlet1.id, requestNumber: 'PR-D001', requestedByUserId: purchase.id, requiredByDate: istDate(-2, 12), notes: 'Weekly restock for the Jubilee Hills kitchen. Paneer & coffee beans are below reorder level.',
        totalEstimated: total, status: 'PENDING_APPROVAL',
        lines: { create: prLines.map((l) => ({ inventoryItemId: ctx.items[l.itemKey].id, quantity: l.qty, unitId: ctx.uoms[l.unit].id, estimatedUnitPrice: l.price, estimatedTotal: round2(l.qty * l.price) })) },
      },
    });
    void pr;
  }
  if ((await prisma.supplierInvoice.count({ where: { organizationId: orgId } })) === 0) {
    const invDate = (daysAgo: number) => new Date(`${ymdUtc(istDate(daysAgo, 12))}T00:00:00.000Z`);
    await prisma.supplierInvoice.create({
      data: { organizationId: orgId, outletId: O.outlet1.id, supplierId: ctx.suppliers.sup1.id, invoiceNumber: 'FFP/2026/0142', invoiceDate: invDate(4), dueDate: invDate(-11), subtotal: 12500, taxTotal: 625, grandTotal: 13125, paidAmount: 0, status: 'UNPAID', notes: 'Vegetables and onions — weekly supply', createdByUserId: purchase.id },
    });
    const paidInv = await prisma.supplierInvoice.create({
      data: { organizationId: orgId, outletId: O.outlet1.id, supplierId: ctx.suppliers.sup2.id, invoiceNumber: 'NDS/2026/0087', invoiceDate: invDate(9), dueDate: invDate(-6), subtotal: 8000, taxTotal: 400, grandTotal: 8400, paidAmount: 8400, status: 'PAID', notes: 'Dairy supply', createdByUserId: purchase.id },
    });
    await prisma.supplierPayment.create({ data: { organizationId: orgId, outletId: O.outlet1.id, supplierInvoiceId: paidInv.id, amount: 8400, method: 'UPI', referenceNo: 'UPI-8829317742', paidAt: invDate(6), paidByUserId: accounts.id } });
  }
  if ((await prisma.stockAdjustment.count({ where: { organizationId: orgId } })) === 0) {
    await prisma.stockAdjustment.create({
      data: {
        organizationId: orgId, outletId: O.outlet1.id, locationId: ctx.locations['outlet1:MAIN'], inventoryItemId: ctx.items.chicken.id, quantityDelta: 20000,
        reason: 'Physical verification found unrecorded chicken stock from an earlier delivery', status: 'PENDING', requestedByUserId: inv.id,
      },
    });
  }

  // ───────────────────────────── Orders, payments, cash sessions & refund ─────────────────────────────
  if ((await prisma.order.count({ where: { organizationId: orgId } })) === 0) {
    let rngState = 20261219;
    const rnd = () => { rngState = (rngState * 1103515245 + 12345) & 0x7fffffff; return rngState / 0x7fffffff; };
    const pool = ['chicken-biryani', 'butter-chicken', 'paneer-butter-masala', 'butter-naan', 'masala-chai', 'mutton-biryani', 'veg-biryani', 'dal-makhani', 'garlic-naan', 'filter-coffee', 'chilli-chicken', 'hakka-noodles', 'paneer-tikka', 'gulab-jamun', 'mango-lassi', 'apollo-fish', 'veg-manchurian', 'jeera-rice', 'lime-soda', 'kadai-mushroom', 'palak-paneer', 'chicken-fried-rice', 'chilli-paneer', 'tandoori-roti', 'double-ka-meetha', 'cola', 'chicken-tikka'];
    const methods = ['CASH', 'UPI', 'CARD', 'UPI', 'CASH'];
    const channels = ['DINE_IN', 'QR', 'TAKEAWAY'];
    const customers = ['Ananya Sharma', 'Rahul Verma', 'Fatima Begum', 'Karthik Rao', 'Meghana Reddy', 'Sandeep Nair', 'Divya Iyer', 'Arjun Malhotra', 'Sneha Pillai', 'Vikram Chauhan'];
    const taxConfig = { pricesIncludeTax: false, roundOff: true };

    interface Plan {
      outletKey: 'outlet1' | 'outlet2' | 'outlet3'; outletIdx: number; offset: number; k: number; orderNumber: string; channel: string; method: string;
      open: boolean; lines: { key: string; qty: number }[]; discount: { type: 'PERCENT'; value: number } | null; placedAt: Date; completedAt: Date | null;
      totals: ReturnType<typeof computeOrderTotals>; estimatedCost: number; tableId: string | null; tableName: string | null; isRefundTarget: boolean;
    }
    const plans: Plan[] = [];
    const cashByDay = new Map<string, number>();

    for (let offset = 13; offset >= 0; offset--) {
      for (let oi = 0; oi < 3; oi++) {
        const okey = outletKeys[oi];
        const count = 1 + ((offset + oi) % 3);
        for (let k = 0; k < count; k++) {
          const nLines = 2 + Math.floor(rnd() * 3);
          const picked = new Set<string>();
          const lines: { key: string; qty: number }[] = [];
          while (lines.length < nLines) {
            const key = pool[Math.floor(rnd() * pool.length)];
            if (picked.has(key)) continue;
            picked.add(key);
            lines.push({ key, qty: 1 + Math.floor(rnd() * 2) });
          }
          const open = offset === 0 && k === 0;
          const isRefundTarget = offset === 2 && oi === 0 && k === 0;
          const method = open ? 'CASH' : isRefundTarget ? 'UPI' : methods[(offset * 3 + oi + k * 2) % methods.length];
          // Never leave an "open" order without payment by accident: the first order of today per outlet stays IN_PROGRESS & UNPAID.
          const channel = channels[(offset + oi + k) % 3];
          const discount = (offset + oi + k) % 6 === 0 ? { type: 'PERCENT' as const, value: 10 } : null;
          const inputLines = lines.map((l) => ({ unitPrice: ctx.menuItems[l.key].price, quantity: l.qty, taxRate: ctx.menuItems[l.key].taxRate }));
          const totals = computeOrderTotals(inputLines, discount, taxConfig);
          const estimatedCost = round2(lines.reduce((a, l) => a + l.qty * ctx.menuItems[l.key].unitCost, 0));
          const hour = 12 + ((oi + k * 3 + offset) % 10);
          const minute = (offset * 7 + k * 13) % 60;
          const placedAt = istDate(offset, hour, minute);
          const completedAt = open ? null : new Date(placedAt.getTime() + (22 + Math.floor(rnd() * 18)) * 60000);
          const tables = ctx.tables[okey];
          const table = channel === 'TAKEAWAY' ? null : tables[(offset + k + oi) % tables.length];
          plans.push({ outletKey: okey, outletIdx: oi, offset, k, orderNumber: `ORD-D${oi + 1}${String(offset).padStart(2, '0')}${k + 1}`, channel, method, open, lines, discount, placedAt, completedAt, totals, estimatedCost, tableId: table?.id ?? null, tableName: table?.name ?? null, isRefundTarget });
          if (!open && method === 'CASH') {
            const key = `${okey}:${istDayKey(placedAt)}`;
            cashByDay.set(key, round2((cashByDay.get(key) ?? 0) + totals.grandTotal));
          }
        }
      }
    }

    // Closed cash sessions for each outlet/day that had cash sales
    const sessionByKey: Record<string, string> = {};
    for (const [key, cashSales] of cashByDay.entries()) {
      const [okey, dayKey] = key.split(':');
      const openedAt = new Date(`${dayKey}T09:00:00+05:30`);
      const closedAt = new Date(`${dayKey}T23:30:00+05:30`);
      const dayStart = new Date(`${dayKey}T00:00:00+05:30`);
      const dayEnd = new Date(dayStart.getTime() + 86400000);
      const opener = okey === 'outlet2' ? om2.id : cashier.id;
      let session = await prisma.cashSession.findFirst({ where: { outletId: O[okey as 'outlet1'].id, openedByUserId: opener, openedAt: { gte: dayStart, lt: dayEnd } } });
      if (!session) {
        const openingFloat = 5000;
        const expectedCash = round2(openingFloat + cashSales);
        const variance = [0, -10, 0, 5][Number(dayKey.slice(-2)) % 4];
        session = await prisma.cashSession.create({
          data: { organizationId: orgId, outletId: O[okey as 'outlet1'].id, openedByUserId: opener, closedByUserId: opener, openingFloat, expectedCash, countedCash: round2(expectedCash + variance), variance, status: 'CLOSED', openedAt, closedAt, notes: 'Demo shift session' },
        });
        await prisma.cashMovement.create({ data: { organizationId: orgId, outletId: O[okey as 'outlet1'].id, cashSessionId: session.id, type: 'OPENING', amount: openingFloat, reason: 'Opening float', createdByUserId: opener, createdAt: openedAt } });
      }
      sessionByKey[key] = session.id;
    }

    let seq = 0;
    for (const p of plans) {
      seq += 1;
      const o = O[p.outletKey];
      const totals = p.totals;
      const hasCashSession = !p.open && p.method === 'CASH' ? sessionByKey[`${p.outletKey}:${istDayKey(p.placedAt)}`] : undefined;
      const createdBy = p.channel === 'QR' ? null : p.outletKey === 'outlet1' ? cashier.id : p.outletKey === 'outlet2' ? om2.id : om1.id;
      const refundedAmount = p.isRefundTarget ? 100 : 0;
      const order = await prisma.order.create({
        data: {
          organizationId: orgId, outletId: o.id, orderNumber: p.orderNumber, channel: p.channel as any, status: p.open ? 'IN_PROGRESS' : 'COMPLETED', paymentStatus: p.open ? 'UNPAID' : refundedAmount > 0 ? 'PARTIALLY_REFUNDED' : 'PAID',
          tableId: p.tableId, tableName: p.tableName, customerName: p.channel === 'DINE_IN' ? null : customers[seq % customers.length], customerPhone: p.channel === 'DINE_IN' ? null : `+91 98${String(40000000 + (seq * 7919) % 9999999).slice(0, 8)}`,
          guestCount: p.tableId ? 2 + (seq % 4) : null, cashierId: p.channel === 'DINE_IN' ? cashier.id : null, waiterId: p.tableId && E['waiter@spiceroute.test'] ? (p.outletKey === 'outlet1' ? E['waiter@spiceroute.test'].id : null) : null,
          createdByUserId: createdBy, placedAt: p.placedAt, confirmedAt: new Date(p.placedAt.getTime() + 60000), completedAt: p.completedAt,
          subtotal: totals.subtotal, discountTotal: totals.discountTotal, discountValue: p.discount?.value ?? null, discountReason: p.discount ? 'Loyalty offer (demo)' : null, discountByUserId: p.discount ? om1.id : null,
          taxTotal: totals.taxTotal, roundOff: totals.roundOff, grandTotal: totals.grandTotal, paidTotal: p.open ? 0 : totals.grandTotal, refundTotal: refundedAmount, estimatedCost: p.estimatedCost,
          idempotencyKey: null,
          items: {
            create: p.lines.map((l, i) => {
              const mi = ctx.menuItems[l.key];
              const cl = totals.lines[i];
              const lineCost = round2(l.qty * mi.unitCost);
              return {
                organizationId: orgId, outletId: o.id, menuItemId: mi.id, itemName: mi.name, itemSku: `MI-${String(pool.indexOf(l.key) + 1).padStart(3, '0')}`, isVeg: mi.isVeg, unitPrice: mi.price, quantity: l.qty,
                modifiersAmount: 0, grossAmount: cl.gross, discountAmount: cl.discount, netAmount: cl.net, taxRate: mi.taxRate, taxAmount: cl.tax, lineTotal: cl.total,
                status: p.open ? 'IN_PROGRESS' : 'SERVED', inventoryState: mi.unitCost > 0 ? (p.open ? 'NOT_TRACKED' : 'CONSUMED') : 'NOT_TRACKED', estimatedCost: lineCost, consumedCost: mi.unitCost > 0 && !p.open ? lineCost : null,
                startedAt: p.open ? p.placedAt : null, readyAt: p.open ? null : p.placedAt, servedAt: p.completedAt,
              };
            }),
          },
        },
        include: { items: { orderBy: { createdAt: 'asc' } } },
      });
      if (!p.open) {
        const paidAt = new Date(p.placedAt.getTime() + 3 * 60000);
        const payment = await prisma.payment.create({
          data: { organizationId: orgId, outletId: o.id, orderId: order.id, amount: totals.grandTotal, refundedAmount, method: p.method as any, status: refundedAmount > 0 ? 'PARTIALLY_REFUNDED' : 'SUCCESS', referenceNo: p.method === 'CASH' ? null : `${p.method}-${600000000 + seq * 137}`, cashSessionId: hasCashSession ?? null, receivedByUserId: createdBy ?? om1.id, createdAt: p.completedAt ?? paidAt },
        });
        if (hasCashSession) {
          await prisma.cashMovement.create({ data: { organizationId: orgId, outletId: o.id, cashSessionId: hasCashSession, type: 'CASH_SALE', amount: totals.grandTotal, reason: `Order ${p.orderNumber}`, referenceType: 'PAYMENT', referenceId: payment.id, createdByUserId: createdBy ?? cashier.id, createdAt: paidAt } });
        }
        if (p.isRefundTarget) {
          await prisma.refund.create({
            data: { organizationId: orgId, outletId: o.id, refundNumber: 'REF-D001', orderId: order.id, paymentId: payment.id, amount: 100, reason: 'Delay in service — goodwill adjustment (demo)', method: p.method as any, status: 'PROCESSED', requestedByUserId: floor.id, approvedByUserId: gm.id, decisionNote: 'Approved as service goodwill.', decidedAt: new Date(paidAt.getTime() + 3600000), createdAt: new Date(paidAt.getTime() + 1800000) },
          });
        }
      }
    }
  }

  // ───────────────────────────── Notifications ─────────────────────────────
  if ((await prisma.notification.count({ where: { organizationId: orgId } })) === 0) {
    await prisma.notification.createMany({
      data: [
        { organizationId: orgId, outletId: O.outlet1.id, userId: om1.id, type: 'TASK_VERIFICATION_REQUIRED', title: 'Task submitted for verification: Weekly pest control register update', body: 'Arjun Rao submitted this task. Review and verify.', link: '/tasks', entityType: 'TASK', severity: 'INFO' },
        { organizationId: orgId, outletId: O.outlet1.id, userId: om1.id, type: 'APPROVAL_REQUIRED', title: 'Expense needs approval', body: 'Kitchen Supplies: 2400.00 (CASH) — Commercial LPG cylinder refill', link: '/finance?tab=expenses', entityType: 'EXPENSE', severity: 'INFO' },
        { organizationId: orgId, outletId: O.outlet1.id, userId: om1.id, type: 'CHECKLIST_VERIFICATION_REQUIRED', title: 'Checklist submitted for verification', body: '1 item marked NOT OK. Review and verify the run.', link: '/quality', entityType: 'CHECKLIST_RUN', severity: 'WARNING' },
        { organizationId: orgId, outletId: O.outlet1.id, userId: gm.id, type: 'APPROVAL_REQUIRED', title: 'Purchase request PR-D001 needs approval', body: 'Estimated value 11600.00 across 3 line(s).', link: '/procurement?tab=requests', entityType: 'PURCHASE_REQUEST', severity: 'INFO' },
        { organizationId: orgId, outletId: O.outlet1.id, userId: gm.id, type: 'APPROVAL_REQUIRED', title: 'Stock adjustment needs approval', body: 'Chicken (Boneless): +20000 requires approval. Reason: Physical verification found unrecorded chicken stock from an earlier delivery', link: '/inventory?tab=adjustments', entityType: 'STOCK_ADJUSTMENT', severity: 'WARNING' },
        { organizationId: orgId, outletId: O.outlet2.id, userId: om2.id, type: 'LEAVE_REQUESTED', title: 'Leave request from demo employee', body: 'This is a demo notification. Open Employees to review leave requests.', link: '/employees?tab=leave', entityType: 'LEAVE_REQUEST', severity: 'INFO' },
        { organizationId: orgId, outletId: null, userId: owner.id, type: 'SYSTEM', title: 'Welcome to ROMS demo workspace', body: 'Demo data for Spice Route Hospitality has been seeded. Switch outlets from the top bar to explore multi-outlet views.', link: '/dashboard', severity: 'INFO' },
      ],
    });
  }
}
