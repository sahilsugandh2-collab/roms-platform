# Architecture

## 1. System shape

```
Browser (Next.js 15 App Router, React 19)
   ├── same-origin REST /api/v1/* ──rewrite──> NestJS API :4000/api/v1
   ├── WebSocket (socket.io) ───────────────> NestJS API :4000
   └── public QR page /qr/[token] ──────────> /api/v1/public/qr/* (no staff auth)
                                                    │
                                      Prisma 6 ─────┤
                                                    ▼
                                          PostgreSQL 14+ (roms)
```

This is a **modular monolith**, not a set of independently deployable services. The API is split into modules (auth, organisation, menu, orders, kitchen, tables/qr, inventory, recipes, procurement, tasks, workforce, finance, reports, quality, notifications/audit) that share a Prisma service, an authorization service and shared packages. Modules communicate through service calls and database transactions, not network hops.

## 2. Packages

| Package | Responsibility |
| --- | --- |
| `packages/shared-types` | Enums, permission catalog (62 codes), 14 role templates, demo accounts, `pricing.ts` calculation engine |
| `packages/validation` | Zod schemas for every request body — imported by the API and safe to import on the web |
| `apps/api` | NestJS REST + WebSocket, Prisma schema/migrations/seed, audit, authz, jobs |
| `apps/web` | Next.js web app, fetch client,-auth context, UI kit, screens |

Both apps consume the **built** `dist` of the shared packages. Run `pnpm build:packages` after changing them.

## 3. API layers

1. **Controllers** — route definitions and `@CurrentAuth()` context injection. They do not contain business rules.
2. **Services** — transactions, state machines, validation of domain rules, audit logging. All multi-step writes use `prisma.$transaction`.
3. **Common** — `AuthGuard`, `AuthzService`, `TransformInterceptor`, `parse()` (Zod), error helpers, decimal serializer, date helpers.
4. **Infrastructure** — `PrismaService`, `StorageService` (local disk or S3), `JobsService` (in-process intervals), WebSocket gateway.

### Authorization model

- `AuthGuard` resolves a DB-backed opaque session from the `roms_session` httpOnly cookie or `Authorization: Bearer`. It attaches `AuthContext { userId, organizationId, assignments, isOrgWide, ... }`.
- `AuthzService.hasPermission(ctx, code, outletId?)` evaluates all of the user's role assignments. An assignment with `outletId: null` is org-wide. `requirePermission` throws a 403 with code `PERMISSION_DENIED`.
- `resolveOutletScope(ctx, code, requestedOutletId)` returns the list of outlets the caller may access for a read. For non-GET requests a foreign outlet is rejected. For authenticated GETs the web client may send `x-outlet-id`; the guard merges it into `query.outletId`, so the web outlet switcher is enforced server-side rather than being cosmetic.
- `requireOutlet`, `requireOutletExists`, `assertNotRequester` and `assertDiscountAllowed` cover cross-outlet, self-approval and discount-limit checks.
- Mutating endpoints write `AuditLog` rows with action, entity, before/after, reason, IP and session ID.

### Response contract

Success: `{ "data": ..., "meta": ... }` (paginated list endpoints include `page, pageSize, total, totalPages`). Errors: `{ "error": { "code": "...", "message": "...", "details": ... } }` with conventional HTTP statuses (400 validation, 401 unauthenticated, 403 permission/outlet, 404 not found, 409 conflict, 429 rate limit). `POST` returns 201 except auth endpoints. `Decimal` values are serialized as JSON numbers via a shared serializer that detects `Prisma.Decimal`.

## 4. Web architecture

- `src/lib/api.ts` — thin fetch wrapper; unwraps `data`, exposes `api.page()` for pagination, sends `x-outlet-id`, Bearer token and credentials, handles 401 by clearing session. `noOutlet` opts out of outlet scoping for public endpoints.
- `src/lib/auth.tsx` — `AuthProvider` loads `/auth/me` on mount, stores active outlet in `localStorage`, exposes `can()`/`canAny()` for UI gating. UI gating is a convenience; backend checks are authoritative.
- `src/components/ui.tsx` — small shadcn-style kit (Button, Input, Select, Field, Badge, StatusBadge, Card, Modal, Tabs, Table, states...) built on Radix primitives, Tailwind 4, `clsx`, `tailwind-merge` and `cva`.
- `src/components/app-shell.tsx` — sidebar filtered by permissions, outlet switcher, unread notification badge, change-password and logout.
- Pages use TanStack Query with query-key invalidation after mutations; charts use Recharts; forms use controlled inputs plus server-side Zod validation. Guest QR page is outside the authenticated shell.

## 5. Data design highlights

- 79 Prisma models, UUID PKs, `Decimal` money and quantities, `TIMESTAMPTZ` timestamps, enums for all workflows.
- Multi-file schema under `apps/api/prisma/schema/` (numbered files 00–11), compiled as one Prisma schema; migrations under `schema/migrations/`.
- `stock_movements` is append-only via a DB trigger; reversals are new rows referencing `reversal_of_id`.
- Order items snapshot `itemName`, `unitPrice`, `taxRate`, modifiers and recipe versions; historical orders never change silently.
- Document sequences (`DocumentSequence`) allocate human-readable numbers (`ORD-`, `PO-`, `GRN-`, `TRF-`, `INV-`).
- `IdempotencyKey` stores request fingerprints and responses for order/payment creation.

See [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) for the full model inventory.

## 6. Operational model

- **Jobs**: `JobsService` runs in-process intervals (task overdue notifications, notification cleanup, etc.). Multiple API replicas would each run jobs; a leader election is needed before scaling out.
- **Uploads**: `StorageService` writes to `UPLOAD_DIR` and serves `/uploads/*` through the Next.js rewrite. Configure `S3_*` to switch to S3-compatible storage.
- **Realtime**: Socket.IO in-memory adapter; rooms are per outlet and kitchen station. Setting `REDIS_URL` enables the Redis adapter and BullMQ queue in a scaled deployment.
- **CORS**: `WEB_ORIGIN` is the allowed browser origin; credentials are enabled and `x-outlet-id` is allowed.
- **Sessions**: opaque token hashed with SHA-256 at rest; httpOnly cookie when browser-based, Bearer for API clients; logout revokes the session row.

## 7. Security posture

- Passwords hashed with Node `scrypt` (random 16-byte salt, timing-safe comparison), MFA via TOTP, reset tokens single-use and short-lived.
- Public QR endpoints are strictly separated from staff endpoints and never accept role credentials.
- Zod validation on all bodies; Prisma parameterized queries only; no raw SQL built from user input.
- Discount limits, stock approval thresholds and tax config are data-driven, not code constants.

## 8. Deployment notes

`infrastructure/docker-compose.yml` provides PostgreSQL (and optional Redis) for local/dev parity; `infrastructure/nginx.conf.example` shows reverse-proxy settings for API and web. TLS termination, secret management, backups and log shipping are deployment responsibilities; see [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).
