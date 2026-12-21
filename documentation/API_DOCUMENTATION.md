# API Documentation

Base URL: `http://localhost:4000/api/v1` (development). All bodies are JSON. Timestamps are ISO 8601 UTC strings; dates are `YYYY-MM-DD`. Money and quantities are JSON numbers (server uses `Decimal`).

## 1. Conventions

### Authentication

Log in with `POST /auth/login` and either:

- send the returned `token` as `Authorization: Bearer <token>`, or
- rely on the httpOnly `roms_session` cookie set by the login response (same-origin via the Next.js rewrite).

`GET /auth/me` returns the same payload shape as login without the token:

```jsonc
{
  "data": {
    "user": { "id": "...", "email": "...", "fullName": "...", "mfaEnabled": false },
    "organization": { "id": "...", "name": "Spice Route Hospitality", "currency": "INR" },
    "outlets": [{ "id": "...", "name": "...", "code": "HYD-JUB" }],
    "orgWide": false,
    "assignments": [{ "roleId": "...", "roleCode": "cashier", "roleName": "...", "outletId": "...", "permissions": ["pos:operate", "..."] }],
    "employee": null
  }
}
```

### Response envelope

```jsonc
{ "data": <payload>, "meta": { "page": 1, "pageSize": 20, "total": 84, "totalPages": 5 } }
```

Errors:

```jsonc
{ "error": { "code": "PERMISSION_DENIED", "message": "...", "details": { } } }
```

Common statuses: `400 VALIDATION_ERROR` (Zod), `401 UNAUTHENTICATED`, `403 PERMISSION_DENIED` / `OUTLET_FORBIDDEN`, `404 NOT_FOUND`, `409 <DOMAIN_CODE>`, `429 RATE_LIMITED`. `POST` returns `201` by default; auth endpoints return `200`.

### Outlet scoping

Read endpoints accept `?outletId=<uuid>`. The web client sends the active outlet as the `x-outlet-id` header; the API merges it into `outletId` for authenticated GETs. A foreign outlet is always rejected. Org-wide roles (e.g. owner) can read all outlets; outlet-scoped roles see only their assignments.

### Pagination, filters and search

List endpoints that paginate accept `page`, `pageSize`, `search`, plus module-specific filters (documented below) and return `meta`. Some reference lists (UOMs, categories, suppliers, employees, recipes, menu items) return a plain array.

## 2. Auth — `/auth`

| Method | Path | Body / notes |
| --- | --- | --- |
| POST | `/auth/login` | `{ email, password, mfaCode? }`. `MFA_REQUIRED` error when a code is needed. Sets cookie. |
| GET | `/auth/me` | Current session payload. |
| PATCH | `/auth/me` | `{ fullName?, phone?, avatarUrl? }`. |
| POST | `/auth/logout` | Revokes the session. |
| POST | `/auth/forgot-password` | `{ email }`. Generic message; in development returns `devResetToken` and `devResetUrl`. |
| POST | `/auth/reset-password` | `{ token, newPassword }`. |
| POST | `/auth/change-password` | `{ currentPassword, newPassword }`. |
| POST | `/auth/mfa/setup` | Returns secret + otpauth URI. |
| POST | `/auth/mfa/enable` | `{ code }`. |
| POST | `/auth/mfa/disable` | `{ password }`. |
| GET | `/auth/sessions` | Active sessions. |
| DELETE | `/auth/sessions/:id` | Revoke one session. |

## 3. Organisation, users and settings

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET/PATCH | `/organization` | `settings:read` / `settings:manage` | Name, legal name, contact, currency, timezone, settings. |
| GET/POST | `/outlets` | `settings:read` / `outlets:manage` | Outlet list / creation. |
| GET/PATCH | `/outlets/:id` | `settings:read` / `outlets:manage` | Outlet detail / update. |
| PATCH | `/outlets/:id/settings` | `settings:manage` | `{ qrPayBeforeSubmit, receiptFooter, consumptionTrigger, lowStockAlerts, delayedOrderMinutes, discountLimitPercent, stockAdjustmentApprovalThreshold, enableQrOrdering, enableQrPayment, qrPaymentNote }`. |
| GET/POST/PATCH | `/users`, `/users/:id` | `users:read` / `users:manage` | User administration; assignments are per outlet. |
| POST | `/users/:id/reset-password` | `users:manage` | Admin password reset. |
| GET/POST/PATCH/DELETE | `/roles`, `/roles/:id` | `roles:read` / `roles:manage` | Configurable roles; system roles cannot be deleted. |
| GET | `/permissions` | authenticated | Catalog of permission codes. |
| GET | `/audit-logs` | `audit:read` | Filters `outletId, entityType, action, userId, entityId, from, to`; paginated. |

## 4. Menu & kitchen setup — `/menu`

- `GET/POST/PATCH/DELETE /menu/categories`
- `GET/POST/PATCH/DELETE /menu/items`; `GET /menu/items/:id`
- `POST /menu/items/:id/outlet-settings` — `{ outletId, price?, taxRate?, isAvailable?, isQrEnabled? }`
- `GET/POST/PATCH/DELETE /menu/modifier-groups` — groups with `options[]` (`priceDelta` may be negative)
- `GET/POST/PATCH/DELETE /menu/stations` — kitchen stations scoped to an outlet
- `GET/POST /menu/station-routes` — `?outletId=` returns `{ [menuItemId]: stationId[] }`; POST replaces with `{ outletId, menuItemId, stationIds }`

Menu item responses include `basePrice`, `taxRate`, `modifierGroups[]`, `outletSettings[]` and `stationRoutes[]`. `GET /menu/items?outletId=` filters to items that have an outlet setting for that outlet.

## 5. Orders, payments and refunds

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| POST | `/orders` | `pos:operate` | See body below. Returns order detail. Idempotent on `idempotencyKey`. |
| GET | `/orders` | `orders:read` | Filters `status, paymentStatus, channel, tableId, active, from, to, search`; paginated. |
| GET | `/orders/:id` | `orders:read` | Detail with items, modifiers, status events, payments, refunds and kitchen tickets. |
| POST | `/orders/:id/confirm` | `orders:manage` | Reserves ingredients, creates kitchen tickets. `autoConfirm` in create bypasses this for POS. |
| PATCH | `/orders/:id/status` | `orders:manage` | `{ status, note? }`; `orders:cancel` required for `CANCELLED`. |
| POST | `/orders/:id/cancel` | `orders:cancel` | `{ reason }` (min 3 chars). |
| POST | `/orders/:id/discount` | `orders:discount` | `{ type: PERCENT\|AMOUNT, value, reason }`; blocked after payment/terminal. |
| POST | `/orders/:id/items/:itemId/cancel` | `orders:cancel` | `{ reason }`; recalculates totals; last active item cancels the order. |
| POST | `/orders/:id/payments` | `payments:create` | Body below. Idempotent. |
| POST | `/refunds` | `payments:refund_request` | `{ orderId, paymentId?, amount, reason, method? }` → `PENDING`. |
| GET | `/refunds` | `payments:refund_request` | Paginated. |
| POST | `/refunds/:id/decision` | `payments:refund_approve` | `{ decision: APPROVE\|REJECT, note? }`; requester cannot approve. |

`POST /orders` body:

```jsonc
{
  "outletId": "uuid", "channel": "DINE_IN|TAKEAWAY|QR", "tableId": "uuid|null",
  "customerName": "...", "customerPhone": "...", "guestCount": 2, "waiterId": "uuid|null",
  "orderNote": "...", "discount": { "type": "PERCENT", "value": 10, "reason": "..." } | null,
  "idempotencyKey": "pos-...", "autoConfirm": true,
  "items": [{ "menuItemId": "uuid", "quantity": 2, "modifierOptionIds": ["uuid"], "instructions": "..." }]
}
```

`POST /orders/:id/payments` body:

```jsonc
{ "payments": [{ "method": "CASH|UPI|CARD|OTHER", "amount": 250.5, "referenceNo": "...", "notes": "..." }], "idempotencyKey": "pay-..." }
```

Cash requires an open cash session for the current user at that outlet (`CASH_SESSION_REQUIRED`). Overpayment returns `PAYMENT_EXCEEDS_BALANCE`; cancelled/completed orders return `ORDER_CANCELLED` / `ORDER_COMPLETED`.

Order status rules enforced server-side: `READY` requires every active item ready/served (`ITEMS_NOT_READY`), `SERVED` requires all served (`ITEMS_NOT_SERVED`), `COMPLETED` requires payment (`PAYMENT_DUE`).

### Cash sessions — `/cash-sessions`

`POST /` open `{ outletId, openingFloat, notes? }`; `GET /` list; `GET /current?outletId=` open session with `liveExpectedCash` and breakdown or `null`; `GET /:id`; `POST /:id/movements` `{ type: CASH_IN|CASH_OUT, amount, reason }`; `POST /:id/close` `{ countedCash, notes? }`. Requires `cash:operate`. One open session per user/outlet.

## 6. Kitchen — `/kitchen`

- `GET /kitchen/tickets?outletId=&stationId=&includeCompleted=` → `{ data, meta: { stations, counts } }`
- `GET /kitchen/tickets/:id`
- `POST /kitchen/tickets/:id/accept|start|ready`
- `POST /kitchen/ticket-items/:id/ready`

Ticket actions require `kitchen:update`; reading requires `kitchen:read`. Events `kitchen.ticket.updated` are emitted to the outlet room over Socket.IO.

## 7. Tables and public QR

Staff endpoints:

- `GET/POST /tables`, `PATCH/DELETE /tables/:id`, `PATCH /tables/:id/status`
- `GET/POST /tables/:id/qr-tokens`, `POST /qr-tokens/:id/revoke`

Public endpoints (no staff auth):

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/public/qr/:token` | `{ outlet, table, menu: [{ categories with items + modifierGroups }], taxNote }`. Invalid/revoked token → 404 `QR_INVALID`/`QR_UNAVAILABLE`. |
| POST | `/public/qr/:token/orders` | `{ items, customerName, customerPhone, guestCount?, orderNote?, idempotencyKey }`; 8 per 10 min per token+IP, 40 per token. |
| GET | `/public/qr/:token/orders/:orderId?phone=` | Guest order tracker; wrong phone → 404 `ORDER_NOT_FOUND`. |

Guest order view contains only order identity/status/totals and its own items; no employee or management fields.

## 8. Inventory

Reference data: `GET/POST /inventory/uoms`, `/inventory/categories`, `GET/POST/PATCH /inventory/items`, `GET/POST /inventory/locations`.

Stock operations:

- `GET /inventory/stock-levels?outletId=&locationId=` — `{ onHand, reserved, available, reorderLevel, lowStock, stockValue }` per item/location.
- `GET /inventory/movements?outletId=&page=&pageSize=&movementType=` — append-only ledger, paginated.
- `POST /inventory/opening-stock` — `{ outletId, locationId, inventoryItemId, quantity, unitCost?, note? }`.
- `POST /inventory/manual-movements` — `{ outletId, locationId, inventoryItemId, movementType: MANUAL_ISSUE|WASTAGE, quantity, reason, notes? }`.
- `GET/POST /inventory/adjustments` — `{ outletId, locationId, inventoryItemId, direction: IN|OUT, quantity, reason }`; auto-approves below the outlet threshold, otherwise `PENDING`.
- `POST /inventory/adjustments/:id/decision` — `{ decision: APPROVE|REJECT, note? }`; requires `inventory:approve_adjustment`, not the requester.
- `GET/POST /inventory/counts`, `GET /inventory/counts/:id`, `POST /inventory/counts/:id/submit` `{ lines: [{ inventoryItemId, countedQty }] }`, `POST /inventory/counts/:id/approve`.
- `GET/POST /inventory/transfers`, `POST /inventory/transfers/:id/ship|receive|cancel` — ship deducts source, receive increases destination.

Permissions: `inventory:read`, `inventory:manage`, `inventory:adjust`, `inventory:count`, `inventory:approve_adjustment`.

## 9. Recipes — `/recipes`

`GET /recipes` list; `POST /recipes` create (body below); `GET /recipes/:id`; `GET /recipes/by-menu-item/:menuItemId`; `POST /recipes/:id/versions` (same body) creates an immutable new version.

```jsonc
{
  "menuItemId": "uuid", "name": "Biryani — Standard", "yieldQty": 1, "yieldUnit": "portion",
  "portionSize": "...", "instructions": "...",
  "ingredients": [{ "inventoryItemId": "uuid", "subRecipeId": null, "quantity": 220,
                    "unitId": "uuid", "wastagePercent": 0, "notes": null }]
}
```

Detail responses include `currentVersion.ingredients[]` with `quantityBase`, `enteredQuantity`, `wastagePercent`, nested inventory item/unit data, plus `computed.costPerServing`, `computed.requirements` and `computed.details`.

## 10. Procurement — `/procurement`

- `GET/POST /suppliers`, `PATCH /suppliers/:id`, `POST /supplier-items`.
- `GET/POST /purchase-requests`, `POST /purchase-requests/:id/decision` (`procurement:approve`, not requester).
- `GET/POST /purchase-orders`, `GET /purchase-orders/:id`, `POST /purchase-orders/:id/cancel`.
- `GET/POST /goods-receipts`, `GET /goods-receipts/:id`.
- `GET/POST /invoices`, `POST /invoices/:id/payments`.

Bodies are defined by Zod schemas in `packages/validation/src/index.ts` (`supplierSchema`, `purchaseRequestSchema`, `purchaseOrderSchema`, `goodsReceiptSchema`, `supplierInvoiceSchema`, `supplierPaymentSchema`). Receipt lines use `purchaseOrderLineId`, `quantity`, optional `unitCost`, `batchNo`, `expiryDate`; over-receipt is rejected (`OVER_RECEIPT`). Invoice payments return the created payment object and set status `PARTIAL`/`PAID`.

## 11. Tasks — `/tasks`

`GET` (paginated filters `status, open=true, priority, assignee=me, assignedToEmployeeId, overdue=true, search`), `POST`, `GET /:id`, `PATCH /:id`, `DELETE /:id`, `POST /:id/actions` `{ action: ACCEPT|START|SUBMIT|VERIFY|REJECT|REOPEN|CANCEL, note? }`, `POST /:id/comments` `{ body }`, `POST /:id/attachments` `{ fileName, fileUrl, mimeType?, sizeBytes? }`.

Assignee-only accept/start/submit; verifier (not assignee/creator) verifies/rejects; manager cancels. Detail includes comments, attachments and `statusEvents`.

## 12. Workforce (root paths)

`/departments`, `/employees`, `/employees/:id`, `/shifts`, `/schedule`, `/schedule/:id`, `/attendance`, `/attendance/check-in`, `/attendance/check-out`, `/attendance/mark`, `/leave-requests`, `/leave-requests/:id/decision`. Bodies follow `departmentSchema`, `employeeSchema`, `shiftSchema`, `scheduleShiftSchema`, `attendanceCheckSchema`, `attendanceMarkSchema`, `leaveRequestSchema`, `leaveDecisionSchema`. Permissions `employees:read/manage`, `attendance:read/mark/manage`.

## 13. Finance — `/finance`

`GET/POST /expense-categories`, `GET/POST /expenses`, `POST /expenses/:id/decision` `{ decision: APPROVE|REJECT, note? }`. Expenses require `expenses:create`; decisions require `expenses:approve` and cannot be self-approved. Cash sessions are documented in §5.

## 14. Quality — `/quality`

`GET/POST/PATCH/DELETE /templates`, `GET/POST /runs`, `GET /runs/:id`, `POST /runs/:id/start`, `POST /runs/:id/submit`, `POST /runs/:id/verify`.

Run submit body: `{ notes?, items: [{ runItemId, result: OK|NOT_OK|NA, value?, remarks?, photoUrl? }] }`; items requiring values/photos are validated server-side (`VALUE_REQUIRED`, `PHOTO_REQUIRED`, `INCOMPLETE_CHECKLIST`). Verification uses `{ decision: VERIFY|REJECT, note? }` and requires `quality:verify` plus a different user from the submitter.

## 15. Reports — `/reports`

| Endpoint | Query | Response highlights |
| --- | --- | --- |
| `/reports/dashboard` | `outletId?, from?, to?` | `today`, `rangeSummary`, `counts`, `inventory`, `salesTrend`, `topItems`, `paymentMix`, `outletSummary`, `recentOrders`, `openOrders`. |
| `/reports/sales` | `groupBy=day\|hour\|item\|category\|channel\|outlet\|payment`, `from, to` | `summary`, `rows[]`, `outlets`. |
| `/reports/inventory` | `outletId?, from?, to?` | `totals`, `byOutlet`, `lowStock`, `valuation`, `movementSummary`, `consumption`, `wastage`. |
| `/reports/finance` | `outletId?, from?, to?` | `summary` (net sales, COGS, gross profit, approved expenses, operating profit, cash variance, payables), `refundsByMethod`, `expensesByCategory`, `collectionByMethod`, `outletSummary`, `note`. |
| `/reports/export` | `type=sales\|orders\|inventory\|movements\|finance\|expenses` | Raw CSV with `Content-Disposition: attachment`; requires `reports:export` and an authenticated request (Bearer header preferred). |

## 16. Notifications — `/notifications`

`GET /` paginated with `meta.unreadCount` (filters `unread=true, type, severity`), `GET /unread-count` → `{ count }`, `POST /read-all`, `POST /:id/read`, `GET/PUT /preferences` `{ preferences: [{ type, inApp, email }] }`.

## 17. Realtime events

Connect to Socket.IO at `http://localhost:4000` with `Authorization: Bearer <token>` (or the session cookie). The server joins sockets to `user:<userId>` and `outlet:<outletId>` rooms. Emitted events include `connected`, `order.updated`, `order.delayed`, `kitchen.ticket.updated` and `notification.created`. If Redis is configured, the Socket.IO Redis adapter enables multi-instance fan-out.

## 18. Request schemas

Every request body is validated by the Zod schemas exported from `@roms/validation` (`packages/validation/src/index.ts`). That file is the authoritative, executable reference for field types, defaults and limits.
