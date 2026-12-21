import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { API, balance, createTestApp, errCode, get, itemByName, lineFor, menuByName, patch, post, type TestCtx } from './helpers';

jest.setTimeout(120000);

describe('ROMS API end-to-end (auth, RBAC, orders, inventory, refunds)', () => {
  let ctx: TestCtx;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  function expectOk(res: request.Response, label: string): request.Response {
    if (res.status >= 300) {
      throw new Error(`${label} failed: HTTP ${res.status} ${JSON.stringify(res.body)}`);
    }
    return res;
  }

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ auth & RBAC â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  describe('auth, RBAC and outlet isolation', () => {
    it('returns the signed-in profile with outlets and permission assignments', async () => {
      const res = expectOk(await get(ctx, 'owner', '/auth/me'), 'me');
      expect(res.body.data.user.email).toBe('owner@spiceroute.test');
      expect(res.body.data.orgWide).toBe(true);
      expect(res.body.data.outlets).toHaveLength(3);
      expect(res.body.data.assignments[0].permissions.length).toBeGreaterThan(20);
      expect(JSON.stringify(res.body.data)).not.toContain('passwordHash');
    });

    it('scopes an outlet cashier to a single outlet', async () => {
      const me = ctx.me.cashier;
      expect(me.orgWide).toBe(false);
      expect(me.outlets).toHaveLength(1);
      expect(me.outlets[0].id).toBe(ctx.ids.outlet1);
    });

    it('rejects bad credentials and missing sessions', async () => {
      const bad = await request(ctx.http).post(`${API}/auth/login`).send({ email: 'owner@spiceroute.test', password: 'definitely-wrong' });
      expect(bad.status).toBe(401);
      expect(errCode(bad)).toBe('INVALID_CREDENTIALS');

      const anonymous = await request(ctx.http).get(`${API}/auth/me`);
      expect(anonymous.status).toBe(401);

      const badToken = await request(ctx.http).get(`${API}/orders`).set('Authorization', 'Bearer not-a-real-session');
      expect(badToken.status).toBe(401);
    });

    it('enforces permissions on administrative endpoints', async () => {
      const listUsers = await get(ctx, 'cashier', '/users');
      expect(listUsers.status).toBe(403);
      const listAudit = await get(ctx, 'cashier', '/audit-logs');
      expect(listAudit.status).toBe(403);
      const financeReport = await get(ctx, 'cashier', '/reports/finance');
      expect(financeReport.status).toBe(403);

      const ownerUsers = expectOk(await get(ctx, 'owner', '/users'), 'owner list users');
      expect(ownerUsers.body.data.length).toBeGreaterThanOrEqual(17);

      const ownerAudit = expectOk(await get(ctx, 'owner', '/audit-logs?pageSize=5'), 'owner audit logs');
      expect(ownerAudit.body.meta.total).toBeGreaterThan(0);
    });

    it('prevents non-POS roles from opening orders (no pos:operate)', async () => {
      // Waiters may take orders (pos:operate); accounts staff may not.
      const res = await post(ctx, 'accounts', '/orders', {
        outletId: ctx.ids.outlet1,
        channel: 'DINE_IN',
        items: [await lineFor(ctx, 'Masala Chai', 1)],
      });
      expect(res.status).toBe(403);
      expect(errCode(res)).toBe('PERMISSION_DENIED');
    });

    it('blocks cross-outlet access via query parameter, header and resource id', async () => {
      const viaQuery = await get(ctx, 'cashier', `/orders?outletId=${ctx.ids.outlet2}`);
      expect(viaQuery.status).toBe(403);

      const viaHeader = await get(ctx, 'om2', '/orders', ctx.ids.outlet1);
      expect(viaHeader.status).toBe(403);

      const outlet1Order = await ctx.prisma.order.findFirst({ where: { organizationId: ctx.ids.orgId, outletId: ctx.ids.outlet1 } });
      const foreignOrder = await get(ctx, 'om2', `/orders/${outlet1Order!.id}`);
      expect(foreignOrder.status).toBe(403);
    });

    it('only lists orders from outlets inside the caller scope', async () => {
      const res = expectOk(await get(ctx, 'cashier', '/orders?pageSize=50'), 'cashier orders');
      const data = res.body.data as any[];
      expect(data.length).toBeGreaterThan(0);
      expect(data.every((o) => o.outletId === ctx.ids.outlet1)).toBe(true);
      const totalOut1 = await ctx.prisma.order.count({ where: { organizationId: ctx.ids.orgId, outletId: ctx.ids.outlet1 } });
      expect(res.body.meta.total).toBe(totalOut1);

      const res2 = expectOk(await get(ctx, 'om2', '/orders?pageSize=50'), 'om2 orders');
      expect((res2.body.data as any[]).every((o) => o.outletId === ctx.ids.outlet2)).toBe(true);
    });

    it('lets a sales manager read sales reports and the owner export CSV', async () => {
      const sales = expectOk(await get(ctx, 'sales', '/reports/sales?groupBy=day'), 'sales report');
      expect(Array.isArray(sales.body.data.rows ?? sales.body.data)).toBe(true);

      const csv = await get(ctx, 'owner', '/reports/export?type=sales');
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text.split('\n').length).toBeGreaterThan(1);
    });
  });

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ order lifecycle â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  describe('order lifecycle, kitchen tickets and recipe consumption', () => {
    let orderId: string;
    let itemId: string;
    let ticketId: string;
    let grandTotal: number;

    it('creates a NEW order with recipe-pinned lines and no inventory movement yet', async () => {
      const res = expectOk(
        await post(ctx, 'cashier', '/orders', {
          outletId: ctx.ids.outlet1,
          channel: 'DINE_IN',
          tableId: null,
          guestCount: 2,
          items: [await lineFor(ctx, 'Hyderabadi Chicken Biryani', 2)],
          autoConfirm: false,
        }),
        'create order',
      );
      const order = res.body.data;
      orderId = order.id;
      itemId = order.items[0].id;
      grandTotal = Number(order.grandTotal);
      expect(order.status).toBe('NEW');
      expect(order.paymentStatus).toBe('UNPAID');
      expect(order.orderNumber).toMatch(/^ORD-/);
      expect(order.items).toHaveLength(1);
      expect(order.items[0].inventoryState).toBe('NOT_TRACKED');
      expect(order.items[0].recipeVersionId).toBeTruthy();
      // 2 x 360 = 720 net, 5% tax = 36, total 756
      expect(Number(order.subtotal)).toBe(720);
      expect(Number(order.taxTotal)).toBe(36);
      expect(grandTotal).toBe(756);
    });

    it('replays an idempotent order create instead of duplicating it', async () => {
      const line = await lineFor(ctx, 'Masala Chai', 1);
      const key = `e2e-idem-${randomUUID()}`;
      const payload = { outletId: ctx.ids.outlet1, channel: 'TAKEAWAY', items: [line], idempotencyKey: key };
      const first = expectOk(await post(ctx, 'cashier', '/orders', payload), 'idempotent create 1');
      const second = expectOk(await post(ctx, 'cashier', '/orders', payload), 'idempotent create 2');
      expect(second.body.data.id).toBe(first.body.data.id);
      const cancel = await post(ctx, 'floor', `/orders/${first.body.data.id}/cancel`, { reason: 'E2E cleanup of idempotency order' });
      if (cancel.status >= 300) await post(ctx, 'owner', `/orders/${first.body.data.id}/cancel`, { reason: 'E2E cleanup of idempotency order' });
    });

    it('confirms the order: reserves recipe ingredients and opens station tickets', async () => {
      const chicken = await itemByName(ctx, 'Chicken (Boneless)');
      const rice = await itemByName(ctx, 'Basmati Rice');
      const beforeChicken = await balance(ctx, ctx.ids.loc1Main, chicken.id);
      const beforeRice = await balance(ctx, ctx.ids.loc1Main, rice.id);

      const res = expectOk(await post(ctx, 'floor', `/orders/${orderId}/confirm`), 'confirm order');
      const order = res.body.data;
      expect(order.status).toBe('CONFIRMED');
      expect(order.items[0].inventoryState).toBe('RESERVED');

      const afterChicken = await balance(ctx, ctx.ids.loc1Main, chicken.id);
      const afterRice = await balance(ctx, ctx.ids.loc1Main, rice.id);
      // recipe: 220 g chicken and 180 g rice per serving x 2
      expect(afterChicken.reserved - beforeChicken.reserved).toBeCloseTo(440, 3);
      expect(afterChicken.onHand).toBe(beforeChicken.onHand);
      expect(afterRice.reserved - beforeRice.reserved).toBeCloseTo(360, 3);
      expect(afterRice.onHand).toBe(beforeRice.onHand);

      const again = await post(ctx, 'floor', `/orders/${orderId}/confirm`);
      expect(again.status).toBe(409);
      expect(errCode(again)).toBe('INVALID_ORDER_TRANSITION');
    });

    it('routes the ticket to the MAIN kitchen station only', async () => {
      const tickets = expectOk(await get(ctx, 'kitchenMgr', `/kitchen/tickets?outletId=${ctx.ids.outlet1}`), 'list tickets');
      const mine = (tickets.body.data as any[]).filter((t) => t.orderId === orderId);
      expect(mine).toHaveLength(1);
      expect(mine[0].station.code).toBe('MAIN');
      expect(mine[0].status).toBe('PENDING');
      expect(mine[0].items).toHaveLength(1);
      ticketId = mine[0].id;
    });

    it('blocks a chef from another station from touching the ticket', async () => {
      const res = await post(ctx, 'chefTandoor', `/kitchen/tickets/${ticketId}/accept`);
      expect(res.status).toBe(403);
      expect(errCode(res)).toBe('STATION_FORBIDDEN');
    });

    it('advances the ticket ACCEPTED â†’ IN_PROGRESS â†’ READY and posts recipe consumption exactly once', async () => {
      const chicken = await itemByName(ctx, 'Chicken (Boneless)');
      const before = await balance(ctx, ctx.ids.loc1Main, chicken.id);

      expectOk(await post(ctx, 'chefMain', `/kitchen/tickets/${ticketId}/accept`), 'accept ticket');
      expectOk(await post(ctx, 'chefMain', `/kitchen/tickets/${ticketId}/start`), 'start ticket');
      const ready = expectOk(await post(ctx, 'chefMain', `/kitchen/tickets/${ticketId}/ready`), 'ready ticket');
      expect(ready.body.data.status).toBe('READY');

      const after = await balance(ctx, ctx.ids.loc1Main, chicken.id);
      expect(before.onHand - after.onHand).toBeCloseTo(440, 3); // 220 g x 2 servings
      expect(before.reserved - after.reserved).toBeCloseTo(440, 3); // reservation released into consumption

      const movement = await ctx.prisma.stockMovement.findFirst({ where: { sourceType: 'ORDER_ITEM', sourceId: itemId, inventoryItemId: chicken.id, movementType: 'CONSUMPTION' } });
      expect(movement).not.toBeNull();
      expect(Number(movement!.quantity)).toBeCloseTo(-440, 3);

      // one CONSUMPTION movement per recipe ingredient (6 ingredients)
      const consumptions = await ctx.prisma.stockMovement.count({ where: { sourceType: 'ORDER_ITEM', sourceId: itemId, movementType: 'CONSUMPTION' } });
      expect(consumptions).toBe(6);

      // repeating the action must not post consumption twice
      const repeat = await post(ctx, 'chefMain', `/kitchen/tickets/${ticketId}/ready`);
      expect([200, 201, 409]).toContain(repeat.status);
      const consumptionsAfter = await ctx.prisma.stockMovement.count({ where: { sourceType: 'ORDER_ITEM', sourceId: itemId, movementType: 'CONSUMPTION' } });
      expect(consumptionsAfter).toBe(6);
    });

    it('marks the order CONFIRMED â†’ IN_PROGRESS â†’ READY automatically from kitchen progress', async () => {
      const res = expectOk(await get(ctx, 'cashier', `/orders/${orderId}`), 'get order');
      const order = res.body.data;
      expect(order.status).toBe('READY');
      expect(order.items[0].status).toBe('READY');
      expect(order.items[0].inventoryState).toBe('CONSUMED');
      expect(Number(order.items[0].consumedCost)).toBeGreaterThan(0);
      expect(Number(order.estimatedCost)).toBeGreaterThan(0);

      const events = await ctx.prisma.orderStatusEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });
      expect(events.map((e) => e.toStatus)).toEqual(['NEW', 'CONFIRMED', 'IN_PROGRESS', 'READY']);
    });

    it('serves the order and collects an idempotent UPI payment', async () => {
      const served = expectOk(await patch(ctx, 'floor', `/orders/${orderId}/status`, { status: 'SERVED' }), 'serve order');
      expect(served.body.data.status).toBe('SERVED');
      expect(served.body.data.items[0].status).toBe('SERVED');

      const payKey = `e2e-pay-${randomUUID()}`;
      const paid = expectOk(
        await post(ctx, 'cashier', `/orders/${orderId}/payments`, { payments: [{ method: 'UPI', amount: grandTotal, referenceNo: 'UPI-E2E-REF' }], idempotencyKey: payKey }),
        'collect payment',
      );
      expect(paid.body.data.paymentStatus).toBe('PAID');
      expect(Number(paid.body.data.paidTotal)).toBe(grandTotal);
      expect(paid.body.data.payments).toHaveLength(1);

      const replay = expectOk(
        await post(ctx, 'cashier', `/orders/${orderId}/payments`, { payments: [{ method: 'UPI', amount: grandTotal, referenceNo: 'UPI-E2E-REF' }], idempotencyKey: payKey }),
        'replay payment',
      );
      expect(replay.body.data.payments).toHaveLength(1);

      const overpay = await post(ctx, 'cashier', `/orders/${orderId}/payments`, { payments: [{ method: 'UPI', amount: 5 }] });
      expect([400, 409]).toContain(overpay.status);
    });

    it('completes the order and then rejects any further modification', async () => {
      const done = expectOk(await patch(ctx, 'floor', `/orders/${orderId}/status`, { status: 'COMPLETED' }), 'complete order');
      expect(done.body.data.status).toBe('COMPLETED');
      expect(done.body.data.completedAt).toBeTruthy();

      const cancel = await post(ctx, 'owner', `/orders/${orderId}/cancel`, { reason: 'Should not be allowed after completion' });
      expect(cancel.status).toBe(409);

      const discount = await post(ctx, 'om1', `/orders/${orderId}/discount`, { type: 'PERCENT', value: 10, reason: 'Late discount attempt' });
      expect(discount.status).toBe(409);
      expect(errCode(discount)).toBe('ORDER_LOCKED');

      const cancelItem = await post(ctx, 'owner', `/orders/${orderId}/items/${itemId}/cancel`, { reason: 'Too late to cancel an item' });
      expect(cancelItem.status).toBe(409);

      const payment = await post(ctx, 'cashier', `/orders/${orderId}/payments`, { payments: [{ method: 'CASH', amount: 10 }] });
      expect([409, 400]).toContain(payment.status);
    });

    it('rejects payment above the outstanding balance and requires a cash session for cash', async () => {
      const created = expectOk(
        await post(ctx, 'cashier', '/orders', { outletId: ctx.ids.outlet1, channel: 'TAKEAWAY', items: [await lineFor(ctx, 'Masala Chai', 3)], autoConfirm: true }),
        'create auto-confirmed order',
      );
      const o = created.body.data;
      expect(o.status).toBe('CONFIRMED');
      expect(o.items[0].inventoryState).toBe('RESERVED');

      const overpay = await post(ctx, 'cashier', `/orders/${o.id}/payments`, { payments: [{ method: 'UPI', amount: Number(o.grandTotal) + 100 }] });
      expect(overpay.status).toBe(400);
      expect(errCode(overpay)).toBe('PAYMENT_EXCEEDS_BALANCE');

      const cash = await post(ctx, 'cashier', `/orders/${o.id}/payments`, { payments: [{ method: 'CASH', amount: 10 }] });
      expect(cash.status).toBe(400);
      expect(errCode(cash)).toBe('CASH_SESSION_REQUIRED');

      // Clean up: cancel before consumption releases the reservation
      const cancelled = await post(ctx, 'floor', `/orders/${o.id}/cancel`, { reason: 'E2E cleanup - guest left' });
      expectOk(cancelled, 'cancel auto-confirmed order');
      expect(cancelled.body.data.status).toBe('CANCELLED');
    });
  });

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ cancellations & reservations â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  describe('reservation release and consumed-stock protection', () => {
    it('releases reserved stock when an order is cancelled before consumption', async () => {
      const paneer = await itemByName(ctx, 'Paneer');
      const paneerLine = await lineFor(ctx, 'Paneer Butter Masala', 2); // 160 g paneer per serving, MAIN station
      const before = await balance(ctx, ctx.ids.loc1Main, paneer.id);

      const created = expectOk(
        await post(ctx, 'cashier', '/orders', { outletId: ctx.ids.outlet1, channel: 'DINE_IN', items: [paneerLine], autoConfirm: false }),
        'create cancel-order',
      );
      const orderId = created.body.data.id;
      const itemId = created.body.data.items[0].id;

      expectOk(await post(ctx, 'floor', `/orders/${orderId}/confirm`), 'confirm cancel-order');
      const reserved = await balance(ctx, ctx.ids.loc1Main, paneer.id);
      expect(reserved.reserved - before.reserved).toBeCloseTo(320, 3);

      const cancel = await post(ctx, 'floor', `/orders/${orderId}/cancel`, { reason: 'Guest changed their mind' });
      expectOk(cancel, 'cancel confirmed order');
      expect(cancel.body.data.status).toBe('CANCELLED');
      expect(cancel.body.data.items[0].inventoryState).toBe('RELEASED');
      expect(cancel.body.data.items[0].status).toBe('CANCELLED');

      const after = await balance(ctx, ctx.ids.loc1Main, paneer.id);
      expect(after.reserved).toBeCloseTo(before.reserved, 3);
      expect(after.onHand).toBeCloseTo(before.onHand, 3);
      const releases = await ctx.prisma.stockMovement.count({ where: { sourceType: 'ORDER_ITEM', sourceId: itemId, movementType: 'RESERVATION_RELEASE' } });
      expect(releases).toBeGreaterThan(0);
      const consumptions = await ctx.prisma.stockMovement.count({ where: { sourceType: 'ORDER_ITEM', sourceId: itemId, movementType: 'CONSUMPTION' } });
      expect(consumptions).toBe(0);
    });

    it('never auto-restores stock or allows cancellation once an item is consumed', async () => {
      const butter = await itemByName(ctx, 'Butter');
      const butterChickenLine = await lineFor(ctx, 'Butter Chicken', 1); // 30 g butter per serving, MAIN station
      const before = await balance(ctx, ctx.ids.loc1Main, butter.id);

      const created = expectOk(
        await post(ctx, 'cashier', '/orders', { outletId: ctx.ids.outlet1, channel: 'DINE_IN', items: [butterChickenLine], autoConfirm: true }),
        'create butter-chicken order',
      );
      const orderId = created.body.data.id;
      const tickets = expectOk(await get(ctx, 'kitchenMgr', `/kitchen/tickets?outletId=${ctx.ids.outlet1}`), 'list tickets 2');
      const ticket = (tickets.body.data as any[]).find((t) => t.orderId === orderId);
      expect(ticket).toBeTruthy();
      expectOk(await post(ctx, 'chefMain', `/kitchen/tickets/${ticket.id}/accept`), 'accept 2');
      expectOk(await post(ctx, 'chefMain', `/kitchen/tickets/${ticket.id}/start`), 'start 2');
      expectOk(await post(ctx, 'chefMain', `/kitchen/tickets/${ticket.id}/ready`), 'ready 2');

      const afterConsume = await balance(ctx, ctx.ids.loc1Main, butter.id);
      expect(before.onHand - afterConsume.onHand).toBeCloseTo(30, 3);

      const cancel = await post(ctx, 'owner', `/orders/${orderId}/cancel`, { reason: 'Attempt to cancel a consumed order' });
      expect(cancel.status).toBe(409);
      const afterAttempt = await balance(ctx, ctx.ids.loc1Main, butter.id);
      expect(afterAttempt.onHand).toBeCloseTo(afterConsume.onHand, 3);
      expect(afterAttempt.reserved).toBeCloseTo(afterConsume.reserved, 3);
    });

    it('recomputes totals when a single item is cancelled before preparation', async () => {
      const chaiLine = await lineFor(ctx, 'Masala Chai', 2);
      const coffeeLineInput = await lineFor(ctx, 'Filter Coffee', 1);
      const created = expectOk(
        await post(ctx, 'cashier', '/orders', {
          outletId: ctx.ids.outlet1,
          channel: 'TAKEAWAY',
          items: [chaiLine, coffeeLineInput],
          autoConfirm: true,
        }),
        'create multi-item order',
      );
      const o = created.body.data;
      expect(o.items).toHaveLength(2);
      const originalTotal = Number(o.grandTotal);
      const coffeeLine = (o.items as any[]).find((i) => i.itemName === 'Filter Coffee')!;

      const res = await post(ctx, 'floor', `/orders/${o.id}/items/${coffeeLine.id}/cancel`, { reason: 'Guest cancelled the coffee' });
      expectOk(res, 'cancel one item');
      expect(res.body.data.items.find((i: any) => i.id === coffeeLine.id).status).toBe('CANCELLED');
      expect(Number(res.body.data.grandTotal)).toBeLessThan(originalTotal);
      // chai x2 = 120 + 12% = 134.40 (round-off rounds to 134)
      expect(Number(res.body.data.subtotal)).toBe(120);
      expect(Number(res.body.data.taxTotal)).toBe(14.4);
      expect(res.body.data.items.find((i: any) => i.id === coffeeLine.id).inventoryState).toBe('RELEASED');
    });
  });

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ refunds â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  describe('refund approval with separation of duties', () => {
    let refundOrderId: string;
    let paymentId: string;
    let total = 0;

    beforeAll(async () => {
      const line = await lineFor(ctx, 'Paneer Butter Masala', 1);
      const created = expectOk(
        await post(ctx, 'cashier', '/orders', { outletId: ctx.ids.outlet1, channel: 'TAKEAWAY', items: [line], autoConfirm: true }),
        'create refund order',
      );
      refundOrderId = created.body.data.id;
      total = Number(created.body.data.grandTotal);
      const paid = expectOk(await post(ctx, 'cashier', `/orders/${refundOrderId}/payments`, { payments: [{ method: 'UPI', amount: total }] }), 'pay refund order');
      paymentId = paid.body.data.payments[0].id;
    });

    it('rejects a refund request for more than was paid', async () => {
      const res = await post(ctx, 'cashier', '/refunds', { orderId: refundOrderId, paymentId, amount: total + 50, reason: 'Excess refund attempt' });
      expect(res.status).toBe(400);
      expect(errCode(res)).toBe('REFUND_EXCEEDS_PAID');
    });

    it('lets the cashier request a refund but not approve it', async () => {
      const req = expectOk(
        await post(ctx, 'cashier', '/refunds', { orderId: refundOrderId, paymentId, amount: 50, reason: 'Cold dish - service recovery', method: 'UPI' }),
        'request refund',
      );
      const refund = req.body.data;
      expect(refund.status).toBe('PENDING');
      expect(refund.refundNumber).toMatch(/^REF-/);

      const selfApprove = await post(ctx, 'cashier', `/refunds/${refund.id}/decision`, { decision: 'APPROVE', note: 'Approving my own request' });
      expect(selfApprove.status).toBe(403);

      // The pending refund cannot be requested twice for the same amount beyond the refundable balance
      const dup = await post(ctx, 'cashier', '/refunds', { orderId: refundOrderId, paymentId, amount: total, reason: 'Over-refund with pending request' });
      expect(dup.status).toBe(400);
    });

    it('requires a different approver and processes the refund', async () => {
      const pending = await ctx.prisma.refund.findFirst({ where: { orderId: refundOrderId, status: 'PENDING' }, orderBy: { createdAt: 'desc' } });
      expect(pending).not.toBeNull();

      const approved = expectOk(await post(ctx, 'gm', `/refunds/${pending!.id}/decision`, { decision: 'APPROVE', note: 'Approved as service recovery' }), 'approve refund');
      expect(approved.body.data.status).toBe('PROCESSED');
      expect(approved.body.data.approvedByUserId).not.toBe(pending!.requestedByUserId);

      const order = await ctx.prisma.order.findUniqueOrThrow({ where: { id: refundOrderId } });
      expect(Number(order.refundTotal)).toBe(50);
      expect(order.paymentStatus).toBe('PARTIALLY_REFUNDED');
      const payment = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
      expect(Number(payment.refundedAmount)).toBe(50);
      expect(payment.status).toBe('PARTIALLY_REFUNDED');

      const again = await post(ctx, 'gm', `/refunds/${pending!.id}/decision`, { decision: 'REJECT', note: 'Second decision' });
      expect(again.status).toBe(409);
    });

    it('forbids an employee from approving a refund they requested themselves', async () => {
      // Owner has payments:refund_approve; request first, then try to approve own request.
      const req = expectOk(await post(ctx, 'owner', '/refunds', { orderId: refundOrderId, paymentId, amount: 10, reason: 'Owner requested refund', method: 'UPI' }), 'owner refund request');
      const self = await post(ctx, 'owner', `/refunds/${req.body.data.id}/decision`, { decision: 'APPROVE' });
      expect(self.status).toBe(403);

      const reject = expectOk(await post(ctx, 'gm', `/refunds/${req.body.data.id}/decision`, { decision: 'REJECT', note: 'Rejected in test' }), 'gm reject');
      expect(reject.body.data.status).toBe('REJECTED');
    });
  });

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ inventory â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  describe('inventory ledger, manual movements, approvals and transfers', () => {
    it('requires a reason for manual wastage and posts a negative WASTAGE movement', async () => {
      const tomato = await itemByName(ctx, 'Tomato');
      const before = await balance(ctx, ctx.ids.loc1Main, tomato.id);

      const noReason = await post(ctx, 'inv', '/inventory/manual-movements', { outletId: ctx.ids.outlet1, locationId: ctx.ids.loc1Main, inventoryItemId: tomato.id, movementType: 'WASTAGE', quantity: 100, reason: '' });
      expect(noReason.status).toBe(400);
      expect(errCode(noReason)).toBe('VALIDATION_ERROR');

      const res = expectOk(
        await post(ctx, 'inv', '/inventory/manual-movements', { outletId: ctx.ids.outlet1, locationId: ctx.ids.loc1Main, inventoryItemId: tomato.id, movementType: 'WASTAGE', quantity: 100, reason: 'Spoiled during prep' }),
        'post wastage',
      );
      expect(res.body.data.wastageId).toBeTruthy();
      expect(res.body.data.duplicate).toBe(false);
      const after = await balance(ctx, ctx.ids.loc1Main, tomato.id);
      expect(before.onHand - after.onHand).toBeCloseTo(100, 3);
      const mv = await ctx.prisma.stockMovement.findFirstOrThrow({ where: { id: res.body.data.movementId } });
      expect(mv.movementType).toBe('WASTAGE');
      expect(Number(mv.quantity)).toBeCloseTo(-100, 3);
      expect(mv.reason).toBe('Spoiled during prep');
    });

    it('refuses to issue more stock than is on hand', async () => {
      const coffee = await itemByName(ctx, 'Coffee Beans');
      const before = await balance(ctx, ctx.ids.loc1Main, coffee.id);
      const res = await post(ctx, 'inv', '/inventory/manual-movements', { outletId: ctx.ids.outlet1, locationId: ctx.ids.loc1Main, inventoryItemId: coffee.id, movementType: 'MANUAL_ISSUE', quantity: before.onHand + 1000, reason: 'Over-issue attempt' });
      expect(res.status).toBe(409);
      expect(errCode(res)).toBe('INSUFFICIENT_STOCK');
      const after = await balance(ctx, ctx.ids.loc1Main, coffee.id);
      expect(after.onHand).toBe(before.onHand);
    });

    it('auto-approves adjustments below the outlet threshold', async () => {
      const sugar = await itemByName(ctx, 'Sugar'); // 0.052 per g; 1000 g = 52.00 < 5000
      const before = await balance(ctx, ctx.ids.loc1Main, sugar.id);
      const res = expectOk(
        await post(ctx, 'inv', '/inventory/adjustments', { outletId: ctx.ids.outlet1, locationId: ctx.ids.loc1Main, inventoryItemId: sugar.id, direction: 'IN', quantity: 1000, reason: 'Recount correction' }),
        'small adjustment',
      );
      expect(res.body.data.status).toBe('APPROVED');
      expect(res.body.data.requiresApproval).toBe(false);
      expect(res.body.data.threshold).toBe(5000);
      const after = await balance(ctx, ctx.ids.loc1Main, sugar.id);
      expect(after.onHand - before.onHand).toBeCloseTo(1000, 3);
    });

    it('holds high-value adjustments pending approval and blocks approval by the requester', async () => {
      const paneer = await itemByName(ctx, 'Paneer'); // 0.42 per g; 20000 g = 8400 >= 5000
      const before = await balance(ctx, ctx.ids.loc1Main, paneer.id);
      const res = expectOk(
        await post(ctx, 'inv', '/inventory/adjustments', { outletId: ctx.ids.outlet1, locationId: ctx.ids.loc1Main, inventoryItemId: paneer.id, direction: 'IN', quantity: 20000, reason: 'Unrecorded delivery found on physical check' }),
        'large adjustment request',
      );
      const adj = res.body.data;
      expect(adj.status).toBe('PENDING');
      expect(adj.requiresApproval).toBe(true);
      const stillBefore = await balance(ctx, ctx.ids.loc1Main, paneer.id);
      expect(stillBefore.onHand).toBe(before.onHand);

      const self = await post(ctx, 'inv', `/inventory/adjustments/${adj.id}/decision`, { decision: 'APPROVE' });
      expect(self.status).toBe(403);

      const approved = expectOk(await post(ctx, 'gm', `/inventory/adjustments/${adj.id}/decision`, { decision: 'APPROVE', note: 'Verified by GM' }), 'approve adjustment');
      expect(approved.body.data.status).toBe('APPROVED');
      const after = await balance(ctx, ctx.ids.loc1Main, paneer.id);
      expect(after.onHand - before.onHand).toBeCloseTo(20000, 3);

      const movement = await ctx.prisma.stockMovement.findFirst({ where: { sourceType: 'ADJUSTMENT', sourceId: adj.id, movementType: 'ADJUSTMENT_IN' } });
      expect(movement).not.toBeNull();
      expect(Number(movement!.quantity)).toBeCloseTo(20000, 3);

      const twice = await post(ctx, 'gm', `/inventory/adjustments/${adj.id}/decision`, { decision: 'APPROVE' });
      expect(twice.status).toBe(409);
      expect(errCode(twice)).toBe('ADJUSTMENT_ALREADY_DECIDED');
    });

    it('moves stock between outlets through transfer ship â†’ receive', async () => {
      const atta = await itemByName(ctx, 'Wheat Atta');
      const fromBefore = await balance(ctx, ctx.ids.loc1Main, atta.id);
      const toBefore = await balance(ctx, ctx.ids.loc2Main, atta.id);

      const created = expectOk(
        await post(ctx, 'inv', '/inventory/transfers', {
          fromOutletId: ctx.ids.outlet1,
          fromLocationId: ctx.ids.loc1Main,
          toOutletId: ctx.ids.outlet2,
          toLocationId: ctx.ids.loc2Main,
          items: [{ inventoryItemId: atta.id, quantity: 500 }],
        }),
        'create transfer',
      );
      const id = created.body.data.id;
      expectOk(await post(ctx, 'inv', `/inventory/transfers/${id}/ship`), 'ship transfer');
      const inTransitFrom = await balance(ctx, ctx.ids.loc1Main, atta.id);
      expect(fromBefore.onHand - inTransitFrom.onHand).toBeCloseTo(500, 3);
      const inTransitTo = await balance(ctx, ctx.ids.loc2Main, atta.id);
      expect(inTransitTo.onHand).toBe(toBefore.onHand);

      expectOk(await post(ctx, 'inv', `/inventory/transfers/${id}/receive`), 'receive transfer');
      const afterFrom = await balance(ctx, ctx.ids.loc1Main, atta.id);
      const afterTo = await balance(ctx, ctx.ids.loc2Main, atta.id);
      expect(afterFrom.onHand).toBeCloseTo(fromBefore.onHand - 500, 3);
      expect(afterTo.onHand - toBefore.onHand).toBeCloseTo(500, 3);
      const moves = await ctx.prisma.stockMovement.count({ where: { sourceType: 'TRANSFER', sourceId: id } });
      expect(moves).toBe(2);
    });
  });

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ QR ordering â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  describe('public QR ordering', () => {
    let token: string;
    let qrOrderId: string;

    beforeAll(async () => {
      const row = await ctx.prisma.qrTableToken.findFirst({ where: { organizationId: ctx.ids.orgId, outletId: ctx.ids.outlet1, isActive: true, revokedAt: null } });
      if (!row) throw new Error('No active QR token seeded for outlet1');
      token = row.token;
    });

    it('serves the public menu without exposing employee, auth or cost data', async () => {
      const res = expectOk(await request(ctx.http).get(`${API}/public/qr/${token}`), 'public qr session');
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/passwordHash|@spiceroute\.test|salary|roleAssignments|estimatedCost|costPerBaseUnit|unitCost/i);
      expect(res.body.data).toBeTruthy();
      // Menu must include items and prices for the outlet
      expect(text).toContain('Chicken Biryani');
    });

    it('rejects unknown or tampered tokens', async () => {
      const res = await request(ctx.http).get(`${API}/public/qr/not-a-real-token-000000`);
      expect([400, 404]).toContain(res.status);
      const noAuth = await request(ctx.http).get(`${API}/orders`);
      expect(noAuth.status).toBe(401);
    });

    it('creates a NEW QR order anonymously and is idempotent', async () => {
      const chai = await lineFor(ctx, 'Masala Chai', 2);
      const naan = await lineFor(ctx, 'Butter Naan', 1);
      const key = `qr-e2e-${randomUUID()}`;
      const payload = {
        items: [chai, naan],
        customerName: 'E2E Guest',
        customerPhone: '9876543210',
        guestCount: 2,
        orderNote: 'Less spicy please',
        idempotencyKey: key,
      };
      const first = await request(ctx.http).post(`${API}/public/qr/${token}/orders`).send(payload);
      expectOk(first, 'qr create');
      qrOrderId = first.body.data.id;
      expect(first.body.data.status).toBe('NEW');
      expect(first.body.data.channel).toBe('QR');

      const second = await request(ctx.http).post(`${API}/public/qr/${token}/orders`).send(payload);
      expectOk(second, 'qr create replay');
      expect(second.body.data.id).toBe(qrOrderId);

      const dbOrder = await ctx.prisma.order.findUniqueOrThrow({ where: { id: qrOrderId }, include: { items: true } });
      expect(dbOrder.outletId).toBe(ctx.ids.outlet1);
      expect(dbOrder.items).toHaveLength(2);
      expect(dbOrder.customerPhone).toBe('9876543210');
      expect(Number(dbOrder.grandTotal)).toBeGreaterThan(0);
    });

    it('tracks the QR order with the phone number and hides it from other numbers', async () => {
      const ok = expectOk(await request(ctx.http).get(`${API}/public/qr/${token}/orders/${qrOrderId}?phone=9876543210`), 'qr tracking');
      const text = JSON.stringify(ok.body);
      expect(text).not.toMatch(/estimatedCost|consumedCost|recipeVersionId|createdByUserId|cashierId|waiterId|unitCost/i);
      expect(ok.body.data.status).toBe('NEW');

      const wrong = await request(ctx.http).get(`${API}/public/qr/${token}/orders/${qrOrderId}?phone=9000000000`);
      expect([400, 403, 404]).toContain(wrong.status);
    });

    it('lets staff confirm the QR order into the normal kitchen flow', async () => {
      const res = expectOk(await post(ctx, 'floor', `/orders/${qrOrderId}/confirm`), 'confirm QR order');
      expect(res.body.data.status).toBe('CONFIRMED');
      const tickets = await ctx.prisma.kitchenTicket.findMany({ where: { orderId: qrOrderId }, include: { items: true } });
      // Masala Chai -> BEVERAGE, Butter Naan -> TANDOOR
      expect(tickets.map((t) => t.stationId).length).toBe(2);
      expect(res.body.data.items.every((i: any) => i.inventoryState === 'RESERVED')).toBe(true);

      // The public tracking page now shows confirmed status
      const track = expectOk(await request(ctx.http).get(`${API}/public/qr/${token}/orders/${qrOrderId}?phone=9876543210`), 'qr tracking 2');
      expect(track.body.data.status).toBe('CONFIRMED');

      const cancel = await post(ctx, 'owner', `/orders/${qrOrderId}/cancel`, { reason: 'E2E cleanup of QR order' });
      expectOk(cancel, 'cancel qr order');
    });
  });

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ report sanity â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  describe('dashboard & report endpoints remain consistent after the workflow', () => {
    it('serves the dashboard summary and report datasets', async () => {
      const dash = expectOk(await get(ctx, 'om1', `/reports/dashboard?outletId=${ctx.ids.outlet1}`), 'dashboard');
      expect(dash.body.data).toBeTruthy();

      for (const [path, who] of [
        ['/reports/sales?groupBy=day', 'owner'],
        ['/reports/sales?groupBy=item', 'owner'],
        ['/reports/sales?groupBy=channel', 'owner'],
        ['/reports/inventory', 'inv'],
        ['/reports/finance', 'accounts'],
      ] as const) {
        const res = expectOk(await get(ctx, who, path), `report ${path}`);
        expect(res.body.data).toBeTruthy();
      }
    });

    it('enforces the permission boundary between sales and inventory reports for a cashier', async () => {
      expect((await get(ctx, 'cashier', '/reports/sales')).status).toBe(403);
      expect((await get(ctx, 'cashier', '/reports/inventory')).status).toBe(403);
      expect((await get(ctx, 'cashier', '/audit-logs')).status).toBe(403);
    });
  });

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ append-only triggers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  describe('database-enforced append-only tables', () => {
    it('rejects UPDATE and DELETE on stock_movements', async () => {
      const mv = await ctx.prisma.stockMovement.findFirst({ where: { organizationId: ctx.ids.orgId } });
      expect(mv).not.toBeNull();
      const id = mv!.id;
      await expect(ctx.prisma.$executeRawUnsafe(`UPDATE stock_movements SET reason = 'tampered' WHERE id = '${id}'`)).rejects.toThrow();
      await expect(ctx.prisma.$executeRawUnsafe(`DELETE FROM stock_movements WHERE id = '${id}'`)).rejects.toThrow();
      const fresh = await ctx.prisma.stockMovement.findUniqueOrThrow({ where: { id } });
      expect(fresh.reason).toBe(mv!.reason);
    });

    it('rejects UPDATE and DELETE on audit_logs', async () => {
      const log = await ctx.prisma.auditLog.findFirst({ where: { organizationId: ctx.ids.orgId }, orderBy: { createdAt: 'desc' } });
      expect(log).not.toBeNull();
      const before = await ctx.prisma.auditLog.count({ where: { organizationId: ctx.ids.orgId } });
      const id = log!.id;
      await expect(ctx.prisma.$executeRawUnsafe(`UPDATE audit_logs SET action = 'tampered' WHERE id = '${id}'`)).rejects.toThrow();
      await expect(ctx.prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE id = '${id}'`)).rejects.toThrow();
      const after = await ctx.prisma.auditLog.count({ where: { organizationId: ctx.ids.orgId } });
      expect(after).toBe(before);
      const fresh = await ctx.prisma.auditLog.findUniqueOrThrow({ where: { id } });
      expect(fresh.action).toBe(log!.action);
    });

    it('recorded audit entries for the workflow actions', async () => {
      const actions = await ctx.prisma.auditLog.findMany({ where: { organizationId: ctx.ids.orgId }, select: { action: true }, distinct: ['action'] });
      const set = new Set(actions.map((a) => a.action));
      for (const expected of ['order.created', 'order.confirmed', 'payment.collected', 'stock_adjustment.requested', 'stock_adjustment.approved', 'refund.approved']) {
        expect(set.has(expected)).toBe(true);
      }
    });
  });
});
