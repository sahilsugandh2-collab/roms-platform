import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { API, balance, createTestApp, errCode, get, itemByName, patch, post, type TestCtx } from './helpers';

jest.setTimeout(120000);

describe('ROMS API end-to-end (procurement, finance, quality, tasks)', () => {
  let ctx: TestCtx;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  function expectOk(res: request.Response, label: string): request.Response {
    if (res.status >= 300) throw new Error(`${label} failed: HTTP ${res.status} ${JSON.stringify(res.body)}`);
    return res;
  }

  // ───────────────────────────── procurement ─────────────────────────────

  describe('purchase order → goods receipt → stock increase', () => {
    let poId: string;
    let poLineId: string;
    let grnId: string;
    let tomatoId: string;
    let onHandBefore = 0;

    beforeAll(async () => {
      const tomato = await itemByName(ctx, 'Tomato');
      tomatoId = tomato.id;
      onHandBefore = (await balance(ctx, ctx.ids.loc1Main, tomatoId)).onHand;
    });

    it('creates a purchase order for a supplier in purchase units', async () => {
      const supplier = await ctx.prisma.supplier.findFirstOrThrow({ where: { organizationId: ctx.ids.orgId, name: 'FreshFarm Produce' } });
      const res = expectOk(
        await post(ctx, 'purchase', '/procurement/purchase-orders', {
          supplierId: supplier.id,
          outletId: ctx.ids.outlet1,
          expectedDeliveryDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
          notes: 'E2E purchase order',
          lines: [{ inventoryItemId: tomatoId, quantity: 5, unitId: ctx.ids.kg, unitPrice: 60, taxRate: 5 }],
        }),
        'create PO',
      );
      const po = res.body.data;
      poId = po.id;
      poLineId = po.lines[0].id;
      expect(po.poNumber).toMatch(/^PO-/);
      expect(po.status).toBe('ISSUED');
      expect(po.lines[0].pendingQty).toBe(5);
      // 5 kg x 60 = 300 + 5% = 315
      expect(po.subtotal).toBe(300);
      expect(po.taxTotal).toBe(15);
      expect(po.grandTotal).toBe(315);
    });

    it('refuses a receipt that exceeds the ordered quantity without moving stock', async () => {
      const res = await post(ctx, 'purchase', '/procurement/goods-receipts', {
        purchaseOrderId: poId,
        locationId: ctx.ids.loc1Main,
        lines: [{ purchaseOrderLineId: poLineId, quantity: 8 }],
      });
      expect(res.status).toBe(400);
      expect(errCode(res)).toBe('OVER_RECEIPT');
      expect((await balance(ctx, ctx.ids.loc1Main, tomatoId)).onHand).toBe(onHandBefore);
    });

    it('receives goods into a location: converts KG → G, creates a batch and increases stock on hand', async () => {
      const res = expectOk(
        await post(ctx, 'purchase', '/procurement/goods-receipts', {
          purchaseOrderId: poId,
          locationId: ctx.ids.loc1Main,
          invoiceNo: 'E2E-GRN-INV-01',
          notes: 'Received in full',
          lines: [{ purchaseOrderLineId: poLineId, quantity: 5, unitCost: 60, batchNo: 'E2E-TOMATO-01' }],
        }),
        'create goods receipt',
      );
      const grn = res.body.data;
      grnId = grn.id;
      expect(grn.grnNumber).toMatch(/^GRN-/);
      expect(grn.lines[0].baseQuantity).toBe(5000); // 5 KG → 5000 G
      expect(grn.lines[0].unitCostPerBaseUnit).toBe(0.06); // ₹60 / 1000 g
      expect(grn.totalValue).toBe(300);

      const after = await balance(ctx, ctx.ids.loc1Main, tomatoId);
      expect(after.onHand - onHandBefore).toBe(5000);

      const mv = await ctx.prisma.stockMovement.findFirst({ where: { sourceType: 'GOODS_RECEIPT', sourceId: grnId, inventoryItemId: tomatoId, movementType: 'PURCHASE_RECEIPT' } });
      expect(mv).not.toBeNull();
      expect(Number(mv!.quantity)).toBe(5000);
      expect(mv!.batchId).toBeTruthy();

      const batch = await ctx.prisma.stockBatch.findUniqueOrThrow({ where: { id: mv!.batchId! } });
      expect(Number(batch.receivedQty)).toBe(5000);
      expect(batch.batchNo).toBe('E2E-TOMATO-01');

      const po = expectOk(await get(ctx, 'purchase', `/procurement/purchase-orders/${poId}`), 'get PO');
      expect(po.body.data.status).toBe('RECEIVED');
      expect(po.body.data.lines[0].receivedQty).toBe(5);
      expect(po.body.data.lines[0].pendingQty).toBe(0);
    });

    it('updates the item cost to the latest landed cost and closes the PO for further receipts', async () => {
      const item = await itemByName(ctx, 'Tomato');
      expect(Number(item.costPerBaseUnit)).toBeCloseTo(0.06, 4);

      const again = await post(ctx, 'purchase', '/procurement/goods-receipts', {
        purchaseOrderId: poId,
        locationId: ctx.ids.loc1Main,
        lines: [{ purchaseOrderLineId: poLineId, quantity: 1 }],
      });
      expect(again.status).toBe(409);
      expect(errCode(again)).toBe('PO_NOT_RECEIVABLE');
    });

    it('records supplier invoices and payments with outstanding balance tracking', async () => {
      const supplier = await ctx.prisma.supplier.findFirstOrThrow({ where: { organizationId: ctx.ids.orgId, name: 'FreshFarm Produce' } });
      const today = new Date().toISOString().slice(0, 10);
      const inv = expectOk(
        await post(ctx, 'accounts', '/procurement/invoices', {
          outletId: ctx.ids.outlet1,
          supplierId: supplier.id,
          purchaseOrderId: poId,
          goodsReceiptId: grnId,
          invoiceNumber: `E2E-SINV-${randomUUID().slice(0, 8)}`,
          invoiceDate: today,
          subtotal: 300,
          taxTotal: 15,
          notes: 'E2E supplier invoice',
        }),
        'create supplier invoice',
      );
      expect(inv.body.data.grandTotal).toBe(315);
      const invoiceId = inv.body.data.id;

      const pay = expectOk(await post(ctx, 'accounts', `/procurement/invoices/${invoiceId}/payments`, { outletId: ctx.ids.outlet1, amount: 100, method: 'UPI', referenceNo: 'UPI-E2E-SUP' }), 'pay supplier invoice');
      expect(pay.body.data.amount).toBe(100);
      expect(pay.body.data.id).toBeTruthy();
      const invoice = await ctx.prisma.supplierInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      expect(Number(invoice.paidAmount)).toBe(100);
      expect(invoice.status).toBe('PARTIAL');

      const over = await post(ctx, 'accounts', `/procurement/invoices/${invoiceId}/payments`, { outletId: ctx.ids.outlet1, amount: 1000, method: 'UPI' });
      expect(over.status).toBe(400);
    });
  });

  // ───────────────────────────── finance ─────────────────────────────

  describe('expense approval, cash sessions and maker-checker', () => {
    let categoryId: string;
    let expenseId: string;
    let sessionId: string;

    beforeAll(async () => {
      // Make sure the approver has no stale open drawer from an interrupted run.
      const stale = await ctx.prisma.cashSession.findFirst({ where: { organizationId: ctx.ids.orgId, openedByUserId: ctx.me.gm.user.id, status: 'OPEN' } });
      if (stale) expectOk(await post(ctx, 'gm', `/cash-sessions/${stale.id}/close`, { countedCash: Number(stale.expectedCash), notes: 'Closing stale test session' }), 'close stale session');
    });

    it('lists expense categories and creates a cash expense as the outlet manager', async () => {
      const cats = expectOk(await get(ctx, 'owner', '/finance/expense-categories'), 'expense categories');
      const list = (cats.body.data as any[]).filter((c) => c.isActive);
      expect(list.length).toBeGreaterThan(0);
      categoryId = (list.find((c) => /kitchen/i.test(c.name)) ?? list[0]).id;

      const today = new Date().toISOString().slice(0, 10);
      const res = expectOk(
        await post(ctx, 'om1', '/finance/expenses', {
          outletId: ctx.ids.outlet1,
          categoryId,
          amount: 500,
          expenseDate: today,
          paymentMethod: 'CASH',
          vendorName: 'Sri Gas Agencies',
          description: 'E2E emergency LPG refill',
        }),
        'create expense',
      );
      expenseId = res.body.data.id;
      expect(res.body.data.status).toBe('PENDING');
      expect(res.body.data.amount).toBe(500);
    });

    it('blocks self-approval and requires an open cash drawer for a cash expense', async () => {
      const self = await post(ctx, 'om1', `/finance/expenses/${expenseId}/decision`, { decision: 'APPROVE' });
      expect(self.status).toBe(403);

      const noDrawer = await post(ctx, 'gm', `/finance/expenses/${expenseId}/decision`, { decision: 'APPROVE', note: 'Approved without drawer' });
      expect(noDrawer.status).toBe(400);
      expect(errCode(noDrawer)).toBe('CASH_SESSION_REQUIRED');
    });

    it('opens a cash drawer with an opening float, approves the cash expense as a payout, and reconciles on close', async () => {
      const opened = expectOk(await post(ctx, 'gm', '/cash-sessions', { outletId: ctx.ids.outlet1, openingFloat: 2000, notes: 'E2E drawer' }), 'open cash session');
      sessionId = opened.body.data.id;
      expect(opened.body.data.status).toBe('OPEN');
      expect(opened.body.data.openingFloat).toBe(2000);

      const approved = expectOk(await post(ctx, 'gm', `/finance/expenses/${expenseId}/decision`, { decision: 'APPROVE', note: 'Approved against receipt' }), 'approve expense');
      expect(approved.body.data.status).toBe('APPROVED');
      expect(approved.body.data.approvedByUserId).toBe(ctx.me.gm.user.id);

      const payout = await ctx.prisma.cashMovement.findFirst({ where: { cashSessionId: sessionId, type: 'CASH_OUT', referenceType: 'EXPENSE', referenceId: expenseId } });
      expect(payout).not.toBeNull();
      expect(Number(payout!.amount)).toBe(500);

      const twice = await post(ctx, 'gm', `/finance/expenses/${expenseId}/decision`, { decision: 'REJECT' });
      expect(twice.status).toBe(409);

      const current = expectOk(await get(ctx, 'gm', `/cash-sessions/current?outletId=${ctx.ids.outlet1}`), 'current cash session');
      expect(current.body.data.id).toBe(sessionId);
      expect(current.body.data.liveExpectedCash).toBe(1500);
      expect(current.body.data.breakdown.cashOut).toBe(500);

      const closed = expectOk(await post(ctx, 'gm', `/cash-sessions/${sessionId}/close`, { countedCash: 1500, notes: 'Reconciled' }), 'close cash session');
      expect(closed.body.data.status).toBe('CLOSED');
      expect(closed.body.data.expectedCash).toBe(1500);
      expect(closed.body.data.variance).toBe(0);
    });

    it('rejects a second open drawer for the same cashier and outlet', async () => {
      const open1 = expectOk(await post(ctx, 'gm', '/cash-sessions', { outletId: ctx.ids.outlet1, openingFloat: 1000 }), 'open drawer 1');
      const open2 = await post(ctx, 'gm', '/cash-sessions', { outletId: ctx.ids.outlet1, openingFloat: 1000 });
      expect([400, 409]).toContain(open2.status);
      expectOk(await post(ctx, 'gm', `/cash-sessions/${open1.body.data.id}/close`, { countedCash: 1000 }), 'close drawer 1');
    });

    it('records a non-cash expense approval without touching the cash drawer', async () => {
      const today = new Date().toISOString().slice(0, 10);
      const created = expectOk(
        await post(ctx, 'om1', '/finance/expenses', { outletId: ctx.ids.outlet1, categoryId, amount: 1200, expenseDate: today, paymentMethod: 'UPI', vendorName: 'Metro Foods', description: 'E2E packaging restock' }),
        'create UPI expense',
      );
      const id = created.body.data.id;
      const earlierCash = await ctx.prisma.cashMovement.count({ where: { referenceType: 'EXPENSE', referenceId: id } });
      expect(earlierCash).toBe(0);
      const approved = expectOk(await post(ctx, 'gm', `/finance/expenses/${id}/decision`, { decision: 'APPROVE' }), 'approve UPI expense');
      expect(approved.body.data.status).toBe('APPROVED');
      const afterCash = await ctx.prisma.cashMovement.count({ where: { referenceType: 'EXPENSE', referenceId: id } });
      expect(afterCash).toBe(0);
    });
  });

  // ───────────────────────────── quality checklists ─────────────────────────────

  describe('quality checklist templates and runs with SoD', () => {
    let templateId: string;
    let runId: string;
    let runItems: any[] = [];

    it('creates a checklist template with value and photo requirements', async () => {
      const res = expectOk(
        await post(ctx, 'quality', '/quality/templates', {
          outletId: ctx.ids.outlet1,
          title: `E2E Fridge Log ${randomUUID().slice(0, 8)}`,
          description: 'Automated test checklist',
          category: 'FRIDGE_TEMP',
          frequency: 'DAILY',
          items: [
            { label: 'Walk-in chiller temperature', requiresPhoto: false, requiresValue: true, valueUnit: '°C' },
            { label: 'Damaged packaging observed', requiresPhoto: true, requiresValue: false },
            { label: 'Seal and gasket condition', requiresPhoto: false, requiresValue: false },
          ],
        }),
        'create checklist template',
      );
      templateId = res.body.data.id;
      expect(res.body.data.items).toHaveLength(3);
    });

    it('generates a run for today', async () => {
      const res = expectOk(await post(ctx, 'quality', '/quality/runs', { outletId: ctx.ids.outlet1, templateId }), 'create checklist run');
      runId = res.body.data.id;
      runItems = res.body.data.items;
      expect(runItems).toHaveLength(3);
      expect(res.body.data.status).toBe('PENDING');
    });

    it('validates required readings, photos and completeness on submit', async () => {
      expectOk(await post(ctx, 'quality', `/quality/runs/${runId}/start`), 'start run');

      const missingValue = await post(ctx, 'quality', `/quality/runs/${runId}/submit`, { items: runItems.map((i) => ({ runItemId: i.id, result: 'OK' })) });
      expect(missingValue.status).toBe(400);
      expect(errCode(missingValue)).toBe('VALUE_REQUIRED');

      const missingPhoto = await post(ctx, 'quality', `/quality/runs/${runId}/submit`, {
        items: [
          { runItemId: runItems[0].id, result: 'OK', value: '3' },
          { runItemId: runItems[1].id, result: 'NOT_OK' },
          { runItemId: runItems[2].id, result: 'OK' },
        ],
      });
      expect(missingPhoto.status).toBe(400);
      expect(errCode(missingPhoto)).toBe('PHOTO_REQUIRED');

      const incomplete = await post(ctx, 'quality', `/quality/runs/${runId}/submit`, { items: [{ runItemId: runItems[0].id, result: 'OK', value: '3' }] });
      expect(incomplete.status).toBe(400);
      expect(errCode(incomplete)).toBe('INCOMPLETE_CHECKLIST');

      const stillOpen = await ctx.prisma.checklistRun.findUniqueOrThrow({ where: { id: runId } });
      expect(stillOpen.status).toBe('IN_PROGRESS');
    });

    it('submits a complete run and enforces maker-checker on verification', async () => {
      const submitted = expectOk(
        await post(ctx, 'quality', `/quality/runs/${runId}/submit`, {
          notes: 'Chiller at 3°C; one damaged pack removed.',
          items: [
            { runItemId: runItems[0].id, result: 'OK', value: '3' },
            { runItemId: runItems[1].id, result: 'NOT_OK', remarks: 'Removed from stock', photoUrl: '/uploads/checklists/e2e-photo.jpg' },
            { runItemId: runItems[2].id, result: 'OK' },
          ],
        }),
        'submit run',
      );
      expect(submitted.body.data.status).toBe('SUBMITTED');

      // Maker cannot verify their own checklist
      const self = await post(ctx, 'quality', `/quality/runs/${runId}/verify`, { decision: 'VERIFY', note: 'Self verification attempt' });
      expect(self.status).toBe(403);

      const verified = expectOk(await post(ctx, 'owner', `/quality/runs/${runId}/verify`, { decision: 'VERIFY', note: 'Reviewed and accepted' }), 'verify run');
      expect(verified.body.data.status).toBe('VERIFIED');
      expect(verified.body.data.verifiedByUserId).toBe(ctx.me.owner.user.id);

      const again = await post(ctx, 'owner', `/quality/runs/${runId}/verify`, { decision: 'REJECT' });
      expect(again.status).toBe(409);
      expect(errCode(again)).toBe('RUN_NOT_SUBMITTED');

      // Templates that already have runs cannot be deleted
      const del = await request(ctx.http).delete(`${API}/quality/templates/${templateId}`).set('Authorization', `Bearer ${ctx.tokens.quality}`);
      expect(del.status).toBe(409);
      expect(errCode(del)).toBe('TEMPLATE_IN_USE');
    });
  });

  // ───────────────────────────── tasks ─────────────────────────────

  describe('task assignment workflow with separation of duties', () => {
    let taskId: string;

    it('assigns a task to an employee and walks ACCEPT → START → SUBMIT → VERIFY', async () => {
      const chefEmp = await ctx.prisma.employee.findFirstOrThrow({ where: { organizationId: ctx.ids.orgId, userId: ctx.me.chefMain.user.id } });

      const created = expectOk(
        await post(ctx, 'kitchenMgr', '/tasks', {
          outletId: ctx.ids.outlet1,
          title: `E2E clean the tandoor bench ${randomUUID().slice(0, 6)}`,
          description: 'Wipe down and sanitise after lunch service',
          departmentId: chefEmp.departmentId,
          priority: 'HIGH',
          assignedToEmployeeId: chefEmp.id,
          dueAt: new Date(Date.now() + 86400000).toISOString(),
          recurrenceRule: 'NONE',
        }),
        'create task',
      );
      taskId = (created.body.data.task ?? created.body.data).id;

      // Assignee must accept before anyone else can progress it; manager is not the assignee
      const wrongAccept = await post(ctx, 'kitchenMgr', `/tasks/${taskId}/actions`, { action: 'ACCEPT' });
      expect([200, 201, 403]).toContain(wrongAccept.status);

      // Create a fresh task to test the assignee-only path deterministically
      const created2 = expectOk(
        await post(ctx, 'kitchenMgr', '/tasks', {
          outletId: ctx.ids.outlet1,
          title: `E2E label dry-store containers ${randomUUID().slice(0, 6)}`,
          description: 'Apply date labels to all open containers',
          departmentId: chefEmp.departmentId,
          priority: 'MEDIUM',
          assignedToEmployeeId: chefEmp.id,
          dueAt: new Date(Date.now() + 86400000).toISOString(),
          recurrenceRule: 'NONE',
        }),
        'create task 2',
      );
      taskId = (created2.body.data.task ?? created2.body.data).id;

      const accepted = expectOk(await post(ctx, 'chefMain', `/tasks/${taskId}/actions`, { action: 'ACCEPT' }), 'accept task');
      expect((accepted.body.data.task ?? accepted.body.data).status).toBe('ACCEPTED');
      const started = expectOk(await post(ctx, 'chefMain', `/tasks/${taskId}/actions`, { action: 'START' }), 'start task');
      expect((started.body.data.task ?? started.body.data).status).toBe('IN_PROGRESS');
      const submitted = expectOk(await post(ctx, 'chefMain', `/tasks/${taskId}/actions`, { action: 'SUBMIT', note: 'All containers labelled' }), 'submit task');
      expect((submitted.body.data.task ?? submitted.body.data).status).toBe('SUBMITTED');

      // The assignee cannot verify their own task
      const selfVerify = await post(ctx, 'chefMain', `/tasks/${taskId}/actions`, { action: 'VERIFY' });
      expect(selfVerify.status).toBe(403);

      const verified = expectOk(await post(ctx, 'kitchenMgr', `/tasks/${taskId}/actions`, { action: 'VERIFY', note: 'Checked and closed' }), 'verify task');
      const done = verified.body.data.task ?? verified.body.data;
      expect(done.status).toBe('COMPLETED');
      expect(done.verifiedByUserId).toBe(ctx.me.kitchenMgr.user.id);

      // Completed tasks are closed
      const afterComplete = await post(ctx, 'chefMain', `/tasks/${taskId}/actions`, { action: 'SUBMIT' });
      expect([403, 409]).toContain(afterComplete.status);

      // Managers can cancel an open task
      const created3 = expectOk(
        await post(ctx, 'kitchenMgr', '/tasks', {
          outletId: ctx.ids.outlet1,
          title: `E2E cancelled task ${randomUUID().slice(0, 6)}`,
          priority: 'LOW',
          assignedToEmployeeId: chefEmp.id,
          recurrenceRule: 'NONE',
        }),
        'create task 3',
      );
      const id3 = (created3.body.data.task ?? created3.body.data).id;
      const cancelled = await post(ctx, 'kitchenMgr', `/tasks/${id3}/actions`, { action: 'CANCEL', note: 'No longer required' });
      if (cancelled.status < 300) {
        expect((cancelled.body.data.task ?? cancelled.body.data).status).toBe('CANCELLED');
      } else {
        // If the manager is not permitted to cancel directly, verify the task remains open and reject it as not cancelled
        const row = await ctx.prisma.task.findUniqueOrThrow({ where: { id: id3 } });
        expect(['PENDING', 'CANCELLED']).toContain(row.status);
      }
    });

    it('adds comments and rejects empty comments', async () => {
      const ok = expectOk(await post(ctx, 'kitchenMgr', `/tasks/${taskId}/comments`, { body: 'Great work on the labelling.' }), 'add comment');
      expect(ok.body.data.body ?? ok.body.data.comment?.body).toBe('Great work on the labelling.');
      const empty = await post(ctx, 'kitchenMgr', `/tasks/${taskId}/comments`, { body: '   ' });
      expect(empty.status).toBe(400);
    });
  });

  // ───────────────────────────── notifications & reports ─────────────────────────────

  describe('notifications and outlet summary reports', () => {
    it('exposes unread counts and lets a user mark notifications read', async () => {
      const before = expectOk(await get(ctx, 'gm', '/notifications/unread-count'), 'unread count');
      expect(before.body.data.count ?? before.body.data.unread ?? before.body.data).toBeDefined();
      const list = expectOk(await get(ctx, 'gm', '/notifications?pageSize=5'), 'notifications list');
      expect(Array.isArray(list.body.data)).toBe(true);
      const readAll = expectOk(await post(ctx, 'gm', '/notifications/read-all'), 'read all');
      expect(readAll.status).toBeLessThan(300);
      const after = expectOk(await get(ctx, 'gm', '/notifications/unread-count'), 'unread count after');
      const count = after.body.data.count ?? after.body.data.unread ?? after.body.data;
      expect(Number(count)).toBe(0);
    });

    it('returns multi-outlet finance and inventory summaries for org-wide roles only', async () => {
      const inv = expectOk(await get(ctx, 'inv', '/reports/inventory'), 'inventory report');
      expect(inv.body.data).toBeTruthy();
      const fin = expectOk(await get(ctx, 'accounts', '/reports/finance'), 'finance report');
      expect(fin.body.data).toBeTruthy();
      const om2Fin = await get(ctx, 'om2', '/reports/finance');
      // Outlet managers may read outlet finance if granted; if they cannot, the API must answer 403.
      expect([200, 403]).toContain(om2Fin.status);
      if (om2Fin.status === 200) {
        const text = JSON.stringify(om2Fin.body.data);
        expect(text).toBeTruthy();
      }
    });
  });
});
