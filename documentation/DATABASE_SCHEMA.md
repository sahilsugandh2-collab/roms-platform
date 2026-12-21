# Database Schema

The Prisma schema is split into numbered files under `apps/api/prisma/schema/` (00–11) and compiled as one schema (`prisma.schema = "prisma/schema"` in `apps/api/package.json`). Migrations live in `apps/api/prisma/schema/migrations/`.

## 1. Conventions

- **Keys**: every table has a UUID primary key (`@db.Uuid`).
- **Money**: `Decimal(14,2)`; **quantities**: `Decimal(18,4)`; **unit costs**: `Decimal(18,6)`; **percentages**: plain Decimal fields validated by Zod (0–100).
- **Time**: `TIMESTAMPTZ(6)` for instants; `@db.Date` for calendar dates (leave, run dates, invoice due dates).
- **Tenancy**: every business record has `organizationId`; outlet-scoped records also have `outletId`. Foreign keys use `Restrict` for org/outlet and `Cascade` for owned child rows.
- **Naming**: Prisma models are PascalCase; DB tables are snake_case via `@@map`.
- **Append-only**: `stock_movements` is protected by a database trigger in the initial migration; corrections must be posted as reversals (`reversal_of_id`).
- **Snapshots**: order items and their modifiers store the name, price, tax rate and recipe data at the time of ordering, so historical bills do not change when master data changes.
- **Sequences**: `document_sequences` allocate human-readable numbers per organization/outlet/type (`ORD-`, `PO-`, `GRN-`, `TRF-`, `INV-`). `idempotency_keys` store request fingerprints for order/payment deduplication.

## 2. Model inventory (79 models)

### 01 — Identity & governance (12)

| Model | Purpose |
| --- | --- |
| `Organization` | Tenant root; name, legal name, GSTIN, currency/timezone, settings. |
| `Outlet` | Restaurant location; tax config (`pricesIncludeTax`, `roundOff`, `defaultTaxRate`, service charge), settings (`consumptionTrigger`, QR toggles, discount limit, stock approval threshold). |
| `User` | Login identity; `passwordHash` (scrypt), MFA secret, flags, profile. |
| `Role`, `Permission`, `RolePermission` | 14 role templates and 62 permission codes; roles are configurable. |
| `UserRoleAssignment` | Multi-role, multi-outlet: `(user, role, outlet?)`; `outletId = null` means org-wide. |
| `UserSession` | Opaque session token hash, expiry, IP, revocation. |
| `PasswordResetToken` | Single-use reset tokens with expiry. |
| `AuditLog` | Actor, action, entity, before/after JSON, reason, IP, session, outlet. |
| `DocumentSequence` | Per-org/outlet/type counters for document numbers. |
| `IdempotencyKey` | Request fingerprint + stored response for replays. |

### 02 — Catalog & front of house (11)

`MenuCategory`, `MenuItem` (base price/tax/veg/prep time/tags), `MenuItemOutletSetting` (per-outlet price, availability, QR visibility), `ModifierGroup`, `ModifierOption`, `MenuItemModifierGroup`, `KitchenStation`, `MenuItemStationRoute`, `RestaurantTable`, `QrTableToken` (token hash, expiry, revocation), `PosTerminal`.

### 03 — Orders & payments (8)

`Order` — channel (`DINE_IN|TAKEAWAY|QR`), status, payment status, table, waiter, customer, discount snapshot, totals (`subtotal, discountTotal, taxTotal, roundOff, grandTotal, paidTotal, refundTotal, estimatedCost`), lifecycle timestamps and cancel reason.

`OrderItem` — item name/SKU snapshot, quantity, unit price, modifier amount, discount/tax amounts, line total, item status, `inventoryState` (`UNRESERVED|RESERVED|CONSUMED|RELEASED|CANCELLED`), consume/release movement links, ready/served/cancel timestamps.

`OrderItemModifier` — group/option names and price deltas snapshotted per line.

`OrderStatusEvent` — from/to status, actor, reason, timestamp.

`Payment` — method, amount, reference, status, refunded amount, cash session.

`Refund` — requested amount/reason/method, status (`PENDING|APPROVED|REJECTED`), requester, decision note, approver, decided timestamp.

`CashSession` — opening float, expected/counted cash, variance, open/close timestamps and notes.

`CashMovement` — cash-in/cash-out with reason and amount.

### 04 — Kitchen (3)

`KitchenTicket` — one ticket per order/station, ticket number, status, accept/start/ready timestamps. `KitchenTicketItem` — links order item to station with its own status. `KitchenStatusEvent` — ticket status history.

### 05 — Inventory (14)

`UnitOfMeasure` + `UnitConversion` — base units (G, ML, PC) and purchase units with `factorToBase`.

`InventoryCategory`, `InventoryItem` (SKU, base/purchase unit, reorder level/qty, cost per base unit, storage type), `InventoryLocation` (per-outlet store/kitchen/bar/fridge).

`StockBalance` — `(location, item)` on-hand and reserved quantities.

`StockBatch` — batch number, expiry, received quantity, unit cost, purchase document references.

`StockMovement` — **append-only ledger**: movement type, signed quantity, reservation delta, on-hand/reserved after, unit cost, source type/id/reference, reason, notes, reversal link.

`StockAdjustment` — signed quantity delta, reason, status, requester/approver/decision note, linked movement.

`WastageRecord` — wastage/manual issue with reason and movement link.

`StockCount` + `StockCountLine` — snapshot system quantities, counted quantities, variances, approval and posted movements.

`StockTransfer` + `StockTransferLine` — source/destination outlet/location, status (`DRAFT|IN_TRANSIT|RECEIVED|CANCELLED`) and per-line quantities/movements.

### 06 — Recipes (3)

`Recipe` → `RecipeVersion` (immutable version, yield, cost per serving, effective dates) → `RecipeIngredient` (inventory item or sub-recipe, entered quantity, base quantity, unit, wastage %, notes). Order items snapshot the active version at confirmation.

### 07 — Procurement (10)

`Supplier`, `SupplierItem` (supplier SKU, last price, lead time, preferred), `PurchaseRequest` + `PurchaseRequestLine`, `PurchaseOrder` + `PurchaseOrderLine` (received/pending quantities), `GoodsReceipt` + `GoodsReceiptLine` (base quantity, cost, batch/expiry), `SupplierInvoice`, `SupplierPayment`. Invoice status: `UNPAID|PARTIAL|PAID`.

### 08 — Workforce & tasks (10)

`Department`, `Employee` (code, designation, outlet, station, joining date, employment status/type, optional linked user), `Shift`, `EmployeeShift` (schedule), `AttendanceRecord` (check-in/out, status, source), `LeaveRequest` (dates, type, reason, decision).

`Task` (priority, status, assignee, department, due date, recurrence, parent occurrence) + `TaskComment`, `TaskAttachment`, `TaskStatusEvent`. Task status includes `PENDING, ACCEPTED, IN_PROGRESS, SUBMITTED, COMPLETED, REJECTED, CANCELLED`.

### 09 — Finance (2)

`ExpenseCategory`, `Expense` (outlet, category, amount, date, payment method, vendor, description, receipt URL, status, requester/approver/decision note, optional cash session).

### 10 — Quality (4)

`ChecklistTemplate` + `ChecklistTemplateItem` (label, requires photo/value, unit), `ChecklistRun` + `ChecklistRunItem` (result `OK|NOT_OK|NA`, value, remarks, photo URL). Runs have statuses `PENDING|IN_PROGRESS|SUBMITTED|VERIFIED|REJECTED`, with submitter and verifier tracked separately.

### 11 — Notifications (2)

`Notification` (user, type, title, body, link, entity, severity, read state) and `NotificationPreference` (in-app/email toggles per type).

## 3. Important status enums

| Enum | Values |
| --- | --- |
| `OrderStatus` | NEW, CONFIRMED, IN_PROGRESS, READY, SERVED, COMPLETED, CANCELLED |
| `OrderItemStatus` | PENDING, ACCEPTED, IN_PROGRESS, READY, SERVED, CANCELLED |
| `OrderPaymentStatus` | UNPAID, PARTIAL, PAID, PARTIALLY_REFUNDED, REFUNDED |
| `StockMovementType` | OPENING, PURCHASE_RECEIPT, RESERVATION, RESERVATION_RELEASE, CONSUMPTION, WASTAGE, MANUAL_ISSUE, ADJUSTMENT_IN, ADJUSTMENT_OUT, TRANSFER_OUT, TRANSFER_IN, COUNT_ADJUSTMENT, REVERSAL |
| `AdjustmentStatus` | PENDING, APPROVED, REJECTED |
| `PurchaseOrderStatus` | ISSUED, PARTIALLY_RECEIVED, RECEIVED, CANCELLED |
| `TaskStatus` | PENDING, ACCEPTED, IN_PROGRESS, SUBMITTED, COMPLETED, REJECTED, CANCELLED |
| `ChecklistRunStatus` | PENDING, IN_PROGRESS, SUBMITTED, VERIFIED, REJECTED |
| `CashSessionStatus` | OPEN, CLOSED |

The full enum list and field-level definitions are in `apps/api/prisma/schema/*.prisma`; that directory is the source of truth.
