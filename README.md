# ROMS — Restaurant Operations Management & POS

ROMS is a full-stack, multi-outlet restaurant operations platform: point of sale, order lifecycle, kitchen display, table QR ordering, inventory with recipe-driven stock deductions, procurement, tasks, workforce, finance, quality checklists, analytics, notifications and audit logging. It is built as a modular monolith with real PostgreSQL persistence and permission-based authorization on every mutating endpoint.

## Highlights

- **Multi-outlet**: every business record is scoped to an organization and (where applicable) an outlet. Users can hold multiple roles across different outlets; the web app has an outlet switcher that scopes reads and writes.
- **POS & orders**: one page checkout with modifier groups, discounts, split payments and idempotency. Orders move `NEW → CONFIRMED → IN_PROGRESS → READY → SERVED → COMPLETED`, with `CANCELLED` terminal. Item-level statuses drive inventory consumption.
- **Kitchen display**: per-station tickets, accept/start/ready, live auto-refresh via REST polling and WebSocket events.
- **QR ordering**: table-specific revocable tokens; guests see only the public menu and their own order; no staff or management data is exposed.
- **Inventory**: append-only stock ledger with reservations, consumption on readiness, wastage, approvals for high-value adjustments, physical counts, stock transfers and goods-receipt-only stock increases.
- **Recipes & food cost**: versioned bills of materials, unit conversion, wastage percentages, per-serving cost and gross margin.
- **Procurement**: purchase requests (with separation of duties), purchase orders, partial goods receipts with batches, supplier invoices and payments.
- **Workforce & tasks**: departments, employees, shifts, schedules, attendance, leave requests; assignee-only task execution with a different reviewer for verification.
- **Finance**: expenses with approval workflow, cash sessions with counted cash and variance, refund requests with independent approval.
- **Reports**: dashboard KPIs, sales, inventory, finance and CSV export.
- **Governance**: 62 permissions, 14 role templates, configurable roles, audit log, MFA, password reset, DB-backed sessions.

## Repository layout

```
apps/web/                 Next.js 15 App Router web application (React 19, Tailwind 4)
apps/api/                 NestJS 11 REST + WebSocket API
packages/shared-types/    Shared enums, permissions, pricing engine, role templates
packages/validation/      Shared Zod request schemas
apps/api/prisma/schema/   Multi-file Prisma schema + migrations
apps/api/prisma/seed*.ts  Idempotent demo seed
infrastructure/           Docker Compose / nginx / backup scripts
documentation/            PRD, architecture, database, API, roadmap, setup guide
```

## Quick start

Requirements: **Node ≥ 22** (Node 24 verified), **pnpm 10**, **PostgreSQL 14+**.

```powershell
pnpm install
pnpm build:packages
# set apps/api/.env and apps/web/.env.local (see documentation/SETUP_GUIDE.md)
pnpm db:deploy
pnpm db:seed
pnpm dev            # API on :4000, web on :3000
```

Open <http://localhost:3000> and log in as `owner@spiceroute.test` / `Password@123`. See `documentation/SETUP_GUIDE.md` for all demo accounts and for a portable local PostgreSQL setup.

## Common commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Watch mode for API and web |
| `pnpm build` | Production build of all packages/apps |
| `pnpm start` | Run built API and web |
| `pnpm typecheck` | TypeScript check across the workspace |
| `pnpm test` | API unit tests (pricing, recipe calculator, order state) |
| `pnpm test:e2e` | API integration tests against a live test database |
| `pnpm db:migrate` | Create a migration during development |
| `pnpm db:deploy` | Apply migrations |
| `pnpm db:seed` | Load idempotent demo data |
| `pnpm db:reset` | Reset the database and re-seed (destructive) |

## Default assumptions

- Currency is **INR** by default; tax rates are data, never hard-coded in application logic.
- Prices are configured per outlet/menu item; `pricesIncludeTax` and `roundOff` come from outlet tax settings.
- Report day grouping uses the outlet/organization timezone (Asia/Kolkata in the demo data) unless a single outlet is selected.
- Inventory valuation uses current cost per base unit (not a full moving-average/FIFO engine).
- The app does **not** claim statutory accounting/tax compliance.

## Deliberate limitations (see DEVELOPMENT_ROADMAP.md)

No online payment gateway integration; no email/SMS delivery (password reset token shown in dev); local-disk uploads unless S3 is configured; in-process scheduler instead of BullMQ; in-memory Socket.IO adapter instead of Redis; no statutory ledger/GRIR/tax filing; demo seed data is included for evaluation. These are documented, not hidden.

## Documentation

- [Product requirements](documentation/PRD.md)
- [Architecture](documentation/ARCHITECTURE.md)
- [Database schema](documentation/DATABASE_SCHEMA.md)
- [API documentation](documentation/API_DOCUMENTATION.md)
- [Setup guide](documentation/SETUP_GUIDE.md)
- [Development roadmap](documentation/DEVELOPMENT_ROADMAP.md)
