# Development infrastructure (local / sample only)

These files are examples for local development and deployment planning. They are not hardened production configuration.

## docker-compose.yml

```yaml
services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: roms
      POSTGRES_PASSWORD: roms_dev_password
      POSTGRES_DB: roms
    ports:
      - "5432:5432"
    volumes:
      - roms_pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U roms -d roms"]
      interval: 5s
      timeout: 3s
      retries: 10

  # Optional: enables BullMQ + the Socket.IO Redis adapter.
  # Set REDIS_URL=redis://127.0.0.1:6379 in apps/api/.env when enabled.
  redis:
    image: redis:7-alpine
    profiles: ["queue"]
    ports:
      - "6379:6379"
    volumes:
      - roms_redisdata:/data

volumes:
  roms_pgdata:
  roms_redisdata:
```

Usage:

```powershell
cd infrastructure
docker compose up -d db
# optional: docker compose --profile queue up -d redis
```

Then run `pnpm db:deploy && pnpm db:seed` from the repository root.

## nginx.conf.example

```nginx
server {
    listen 80;
    server_name roms.example.test;

    client_max_body_size 12m;

    location /api/v1/ {
        proxy_pass http://127.0.0.1:4000/api/v1/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /socket.io/ {
        proxy_pass http://127.0.0.1:4000/socket.io/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }

    location /uploads/ {
        proxy_pass http://127.0.0.1:4000/uploads/;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

In production terminate TLS in front of this server, restrict `/api/v1/reports/export` by rate limit, and set `WEB_ORIGIN` to the public HTTPS origin.

## Backup and restore

`backup.ps1` creates a compressed custom-format pg_dump; `restore.ps1` restores it into an existing empty database. Both target the local development PostgreSQL by default; override via environment variables.

```powershell
./infrastructure/backup.ps1
# $env:ROM_DB_URL = 'postgresql://user:pass@host:5432/roms'
./infrastructure/restore.ps1 -DumpFile '.\backups\roms-20261220-120000.dump'
```

Never take a restore lightly: `restore.ps1` uses `--clean --if-exists` and will drop existing objects. Prefer restoring into a new database first, verify counts, then swap connections.

## Production checklist (summary)

- HTTPS everywhere; secure cookie flag; rotated secrets; restricted DB role.
- Run migrations with `prisma migrate deploy`; keep the DB on a managed backup schedule.
- Configure S3 storage, Redis (jobs + sockets), centralized logs and metrics.
- Remove demo accounts/seed data or force password change on first login.
- Load-test POS and KDS paths; monitor slow queries and ledger growth.
