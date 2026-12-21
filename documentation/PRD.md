# Product Requirements Document (PRD)

## 1. Problem and goal

A growing restaurant group with several outlets needs one system to take orders, route them to kitchen stations, manage tables and QR guest ordering, keep stock accurate, control purchasing, coordinate staff, and produce trustworthy operational/financial reports. Spreadsheets and generic POS tools either cannot model multi-outlet permissions or cannot maintain an auditable stock ledger.

**Goal:** deliver a production-oriented, modular monolith that covers the full operating loop — order → kitchen → service → payment → stock consumption → purchasing → reporting — with authorization and auditability built in.

## 2. Scope

### In scope

1. **Auth & users** — login/logout, DB-backed sessions, password reset, change password, MFA enrollment, profile, user administration.
2. **Multi-outlet** — organization, outlets, outlet tax config and settings, per-user role assignments by outlet.
3. **Dashboards** — today/range KPIs, sales trend, payment mix, top items, low stock, open orders, approval queues.
4. **POS & orders** — dine-in/takeaway/QR channels, menu and modifiers, discounts, split payments, refunds, order and item cancellation, status timeline, idempotency.
5. **KDS** — station tickets, accept/start/ready, per-item readiness, live updates.
6. **QR ordering** — table-specific tokens, public menu, guest cart, order tracking by phone, rate limiting, revocation.
7. **Tables & floor** — table CRUD, sections, status, QR generation/download/revocation.
8. **Inventory** — UOMs, items, locations, stock balances, append-only movement ledger, reservations, consumption, wastage, manual issues, adjustments with approval threshold, cycle counts, inter-outlet transfers.
9. **Recipes & food cost** — versioned recipes with ingredient quantities, unit conversions, wastage %, per-serving cost and margin.
10. **Purchase & vendors** — suppliers, supplier items, purchase requests with independent approval, POs, partial GRNs with batches, invoices, supplier payments.
11. **Tasks** — creation, assignment, accept/start/submit, independent verification/rejection, reopen/cancel, comments, attachments, recurrence.
12. **Employees & shifts** — departments, employees, shifts, schedules, attendance, leave requests and decisions.
13. **Finance & expenses** — expense categories, expense approval, cash sessions, cash in/out, counted cash variance, refund decisions.
14. **Sales, analytics & reports** — dashboard, sales grouping, inventory valuation/movements, finance summary, CSV export.
15. **Quality/hygiene** — templates, runs, checklist items with results/values/photos, submission, independent verification.
16. **Notifications & audit** — in-app notifications with preferences; append-only audit log across entities.

### Out of scope / non-goals

- Statutory accounting, GST filing, statutory ledger formats, TDS, depreciation, payroll processing.
- Online payment gateway / card processing, UPI deep links, settlement reconciliation with banks.
- Email/SMS/push delivery (dev-mode reset links only), print/POS hardware drivers.
- Full FIFO/moving-average inventory valuation, batch expiry alerts, supplier portals.
- Redis/BullMQ, S3 and horizontal scaling in the default local deployment.

## 3. Personas and permissions

Fourteen role templates ship with the product (owner, gm, outlet manager, cashier, waiter, floor manager, kitchen roles, inventory, purchase, accounts, sales, quality, HR). Roles are configurable and a user may hold multiple roles at different outlets. `owner` has all permissions; every other role is the minimum set needed for its job:

- `waiter`: `pos:operate`, `payments:create`.
- `cashier`: POS + payments + cash + refund requests, **no** `orders:manage`.
- `floor_manager`: `orders:manage/serve/cancel`, `payments:create`, `kitchen:read`, **no** discounts.
- `accounts_manager`: finance and approvals, **no** `pos:operate`.

Separation of duties is enforced server-side: refund requester ≠ approver, checklist submitter ≠ verifier, task assignee ≠ verifier, count submitter ≠ approver, purchase requester ≠ approver.

## 4. Critical workflows and rules

### Order lifecycle

`NEW → CONFIRMED → IN_PROGRESS → READY → SERVED → COMPLETED`; `CANCELLED` is terminal. Item statuses are `PENDING, ACCEPTED, IN_PROGRESS, READY, SERVED, CANCELLED`.

- Order confirm reserves recipe ingredients (reservations are ledger entries, not stock reductions).
- Consumption is posted at `READY` by default; outlet setting can change it to `ACCEPTED` or `SERVED`.
- Cancel before consumption releases the reservation; after consumption stock is **never** auto-restored — an adjustment/reversal is required.
- `PATCH /orders/:id/status` to `READY` requires all active items ready; `SERVED` requires all served; `COMPLETED` requires payment.
- Completed/cancelled orders are locked: no edits, discounts or new payments; use refund workflow instead.
- `POST /orders` accepts `autoConfirm: true` so POS staff can confirm without `orders:manage`; discounts are checked against `orders:discount` and outlet limits.
- Idempotency keys prevent duplicate order/payment submission.

### Inventory rules

- `stock_movements` is append-only (DB trigger). Corrections are separate reversal movements.
- Stock increases only from goods receipt, approved adjustments and approved stock counts.
- Manual usage/wastage requires a reason; high-value adjustments need a second approver.
- Transfers consume at ship and increase at receive.

### QR rules

- Tokens are bound to a table, revocable, optionally expiring, and removable when QR ordering is disabled at the outlet.
- Public endpoints expose outlet identity/address/payment note, table metadata, enabled menu items and order status only.
- Guest order lookup requires the phone number used at ordering; rate limits 8 orders per 10 minutes per token+IP and 40 per token.

### Money rules

- INR default; all money is `Decimal(14,2)`, quantities `Decimal(18,4)`, costs `Decimal(18,6)`.
- No hard-coded tax rate; tax comes from menu item / outlet override; discount limits come from outlet settings; round-off from tax config.
- Totals are computed in shared `pricing.ts` with proportional discount allocation and allocation remainder handling.

## 5. Non-functional requirements

- Every mutating endpoint checks permission and outlet scope; audit records capture actor, before/after, reason, IP and session.
- API responses use `{ data, meta? }`; errors use `{ error: { code, message, details? } }`.
- Timestamps are `TIMESTAMPTZ(6)`; calendar dates are `DATE`. UUID PKs everywhere.
- Unit tests for pricing, recipe calculation and order state; integration tests for orders/inventory and procurement/finance/quality.
- No external service is required for local development: PostgreSQL only.

## 6. Acceptance criteria (verified in this repository)

- Migrations apply cleanly on an empty PostgreSQL database; seed is idempotent.
- `pnpm test` (19 unit tests) and `pnpm test:e2e` (58 integration tests) pass.
- API and web both typecheck and build.
- Demo login works; outlet switching changes visible data; unauthorized roles get 403 on protected endpoints.
- A confirmed order reserves stock; marking items ready consumes it; cancelling before readiness releases the reservation.
- A PO receipt increases stock and updates cost; invoices track partial payments.
- QR guest page works without staff credentials and cannot expose other tables' orders.
