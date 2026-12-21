# Development Roadmap

## Status summary

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Monorepo, shared types/validation, Prisma schema and migrations, seed | Done |
| 2 | Auth, sessions, RBAC, outlet scoping, audit log | Done |
| 3 | Menu, outlets/settings, tables, QR tokens | Done |
| 4 | Orders, POS, payments, refunds, cash sessions, order state machine | Done |
| 5 | Kitchen tickets, KDS, WebSocket events | Done |
| 6 | Inventory ledger, reservations, consumption, adjustments, counts, transfers | Done |
| 7 | Recipes, food cost, recipe-driven stock deduction | Done |
| 8 | Procurement, suppliers, GRNs, invoices and payments | Done |
| 9 | Tasks, workforce, attendance, leave | Done |
| 10 | Finance expenses, quality checklists, notifications | Done |
| 11 | Reports, CSV export, dashboard | Done |
| 12 | Web screens for all modules, guest QR ordering | Done (see repository) |
| 13 | Unit + integration tests, builds, docs, infrastructure samples | Done |
| 14 | Production hardening (items below) | Not started / partial |

## Verified quality gates

- API unit tests: 19 passing (pricing, recipe calculator, order state).
- API integration tests: 58 passing across 2 suites (orders + inventory; procurement + finance + quality).
- API `tsc --noEmit` and Nest build: clean.
- Web `tsc --noEmit` and Next build: clean.
- Prisma migration deploy + idempotent seed verified against PostgreSQL 17.2.

## Known limitations (deliberate, not accidental)

1. **No payment gateway** — `CASH/UPI/CARD/OTHER` are recorded manually with reference numbers; there is no authorization/capture/settlement integration.
2. **No email/SMS/push delivery** — notifications are in-app only; password reset returns a dev token/link in development.
3. **Local file uploads** — `StorageService` writes to `UPLOAD_DIR` and serves `/uploads/*`; set `S3_*` to use S3-compatible storage.
4. **In-process scheduler** — `JobsService` uses intervals; running multiple API replicas would duplicate jobs. Redis/BullMQ + leader election is required before horizontal scaling.
5. **In-memory Socket.IO adapter** — realtime works on a single instance; set `REDIS_URL` for multi-instance fan-out.
6. **Inventory valuation** — current cost per base unit; no FIFO/moving average, no expiry-driven write-offs, no supplier return workflow.
7. **No statutory accounting** — no GST returns, statutory ledgers, tax filing, TDS, depreciation or payroll. Finance reports are management information only; the API documentation and UI avoid claiming compliance.
8. **Demo seed data** — seed users/orders exist for evaluation; remove or rotate before any real deployment.
9. **Report timezone** — day grouping uses the outlet/organization timezone (Asia/Kolkata in the demo); mixed-outlet reports are grouped consistently per selected scope.
10. **No automated UI tests** — backend tests are comprehensive; browser smoke tests are manual.

## Next priorities (recommended order)

### P0 — Safe deployment

1. Move all secrets to a secret manager; rotate seed passwords and session cookie settings (`SESSION_COOKIE_SECURE=true`, HTTPS-only).
2. Add a CI pipeline: install → build packages → typecheck → unit tests → integration tests against a disposable PostgreSQL service → build → image publish.
3. Run `prisma migrate deploy` as a release step; never `migrate dev` in production.
4. Add backup/restore automation (see `infrastructure/backup.ps1`) and a restore drill.
5. Add rate limiting at the edge/nginx for auth, QR and export endpoints.

### P1 — Scale-out and reliability

6. Add Redis and BullMQ for jobs, replace interval scheduler; enable Socket.IO Redis adapter.
7. Make S3 mandatory in production; add virus scanning and signed URLs for attachments/receipt photos.
8. Replace local idempotency storage with a shared store if running multiple API replicas (it is already in Postgres, so primary-key contention is the main concern).
9. Add structured logging, metrics and alerting; trace IDs in the error envelope.
10. Split heavy reports into queued jobs with download links for large date ranges.

### P2 — Functional extensions

11. Supplier returns/credit notes and GRN reversal workflow.
12. FIFO/moving-average valuation and expiry-aware batch consumption.
13. Online payments: UPI/card gateway with reconciliation and settlement reports.
14. Email/SMS/push notification channels using the existing `NotificationPreference` model.
15. Receipt printing, barcode labels and kitchen ticket printers.
16. Payroll integration and statutory report exports (would require explicit compliance scope and testing).

### P3 — Quality

17. Playwright e2e coverage for login → POS → kitchen → payment → reports and guest QR flow.
18. Accessibility audit (keyboard navigation, contrast, focus rings) and localization beyond `en-IN`.
19. Load testing for POS peaks and KDS WebSocket fan-out.

## Change management

- Every persisted behavior change ships with a Prisma migration; no destructive migrations without a documented backfill.
- Every mutating endpoint keeps its permission check and audit log.
- Versioned recipes and snapshot order items are immutable by design; new behavior creates new versions/events rather than rewriting history.
