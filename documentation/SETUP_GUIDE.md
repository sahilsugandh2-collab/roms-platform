# Setup Guide

## 1. Prerequisites

| Tool | Version used | Notes |
| --- | --- | --- |
| Node.js | v24.24.0 | `engines` requires ≥ 22; avoid Node 22-experimental features |
| pnpm | 10.34.10 | `corepack enable` if needed |
| PostgreSQL | 17.2 (14+ works) | Database `roms`, role `roms` with `CREATEDB` |
| Git | any | Repository root is `D:\E-Commerce` in the dev environment |

Optional: Redis (queue + Socket.IO adapter), S3-compatible storage (uploads). Both are disabled locally and the app falls back to in-process jobs and local disk storage.

## 2. Install

```powershell
cd D:\E-Commerce
pnpm install
pnpm build:packages
```

Always rebuild `packages/*` after changing their source — both apps consume the built `dist` output.

## 3. Environment files

Copy the relevant sections of `.env.example` into:

- `apps/api/.env`
- `apps/web/.env.local`

Minimal API configuration:

```dotenv
NODE_ENV=development
PORT=4000
API_PREFIX=api/v1
DATABASE_URL="postgresql://roms:roms_dev_password@127.0.0.1:5432/roms?schema=public"
WEB_ORIGIN=http://localhost:3000
SESSION_COOKIE_NAME=roms_session
SESSION_TTL_HOURS=168
```

Minimal web configuration:

```dotenv
NEXT_PUBLIC_API_ORIGIN=http://localhost:4000
API_INTERNAL_URL=http://localhost:4000
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

REST calls from the browser go to the same origin (`/api/v1/*`) and are rewritten by Next.js to `API_INTERNAL_URL`, so cookies work without CORS. WebSockets use `NEXT_PUBLIC_API_ORIGIN` directly.

## 4. PostgreSQL

### Using an existing PostgreSQL server

```sql
CREATE ROLE roms LOGIN PASSWORD 'roms_dev_password' CREATEDB;
CREATE DATABASE roms OWNER roms;
```

### Portable local PostgreSQL (Windows dev machine used for this project)

A portable PostgreSQL 17.2 distribution was installed at `C:\tools\pgsql` with data in `C:\tools\pgdata`, listening on `127.0.0.1:5432`. Start it with:

```powershell
Start-Process 'C:\tools\pgsql\bin\pg_ctl.exe' `
  -ArgumentList @('start','-D','C:\tools\pgdata','-l','C:\tools\pgdata\server.log') `
  -WindowStyle Hidden -Wait
& 'C:\tools\pgsql\bin\pg_isready.exe' -h 127.0.0.1 -p 5432
```

Do **not** delete `postmaster.pid` manually. Stop with `pg_ctl stop -D C:\tools\pgdata`.

Alternatively, `docker compose up -d db` from `infrastructure/` starts PostgreSQL 17 with the same credentials.

## 5. Migrate and seed

```powershell
pnpm db:deploy     # applies apps/api/prisma/schema/migrations
pnpm db:seed       # idempotent demo organisation, outlets, users, menu, inventory, orders
```

Migrations live in `apps/api/prisma/schema/migrations/` because `apps/api/package.json` sets `prisma.schema = "prisma/schema"`. The initial migration includes trigger(s) that make `stock_movements` append-only. A second migration adds the `CANCELLED` task status used by the task cancellation workflow.

`db:reset` is destructive: it drops the schema, re-applies migrations and re-seeds.

## 6. Run

```powershell
pnpm dev
```

- Web: <http://localhost:3000>
- API: <http://localhost:4000/api/v1>
- Socket.IO: <http://localhost:4000>

Production-style run:

```powershell
pnpm build
pnpm start
```

## 7. Demo accounts

Password for all demo accounts: **`Password@123`**.

| Email | Role focus |
| --- | --- |
| `owner@spiceroute.test` | Owner (all permissions) |
| `gm@spiceroute.test` | General manager (approvals) |
| `outlet.manager@spiceroute.test` | Outlet manager (orders, discounts, reports) |
| `outlet2.manager@spiceroute.test` | Second outlet manager |
| `cashier@spiceroute.test` | POS + payments + cash, no order management |
| `waiter@spiceroute.test` | POS + payments |
| `floor@spiceroute.test` | Floor manager: serve/cancel, kitchen read |
| `chef.main@spiceroute.test`, `chef.tandoor@spiceroute.test`, `chef.chinese@spiceroute.test`, `chef.beverages@spiceroute.test` | Station kitchen staff |
| `kitchen.manager@spiceroute.test` | Kitchen supervision |
| `inventory@spiceroute.test` | Inventory adjustments and counts |
| `purchase@spiceroute.test` | Procurement |
| `accounts@spiceroute.test` | Finance/expenses (no POS) |
| `sales@spiceroute.test` | Analytics and reports |
| `quality@spiceroute.test` | Quality checklists |
| `hr@spiceroute.test` | Employees, attendance, leave |

Seed data: organisation "Spice Route Hospitality"; outlets `HYD-JUB` (Jubilee Hills), `HYD-BAN` (Banjara Hills), `HYD-GAC` (Gachibowli); 25 inventory items, 17 recipes, 27 menu items, 18 users, 84+ demo orders, QR tokens, notifications and a hygiene checklist. Re-running `pnpm db:seed` is safe.

## 8. Tests

```powershell
pnpm test          # unit tests, no DB required
pnpm test:e2e      # integration tests; needs migrated database + API env
```

The e2e suites create their own records with unique idempotency keys; run them against a disposable database if you want a pristine demo afterwards.

## 9. Troubleshooting

- **`P1001` / cannot connect**: start PostgreSQL, verify `DATABASE_URL`, check `pg_isready`.
- **WSL/Docker DNS**: use `127.0.0.1` instead of `localhost` for the database host.
- **401 after login**: confirm `WEB_ORIGIN` matches the browser origin and that the API rewrite is configured; the web app also stores a Bearer token for non-cookie clients.
- **`x-outlet-id` 403**: switch outlet in the web header or remove the header; the API rejects foreign outlet scoping.
- **Empty QR page**: re-generate the table QR token on the Tables page and ensure QR ordering is enabled in outlet settings.
- **Cash payment rejected with `CASH_SESSION_REQUIRED`**: open a cash session from Finance → Cash first.
- **Need a password reset locally**: `POST /auth/forgot-password` returns `devResetToken` and `devResetUrl` in development (no email is sent).
