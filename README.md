# JM Board

Internal dispatch board for Joshua Meuzelaar LLC. Google Sheets is the database; the board is a fast, safe front end. If the board is down, the team keeps working in the Sheet (SHEET mode) and the board catches up when it returns.

- `apps/server` Fastify server (auth, board API, SSE, Sheets sync with SQLite outbox)
- `apps/web` React SPA (Glass design)
- `packages/shared` statuses, error codes, schemas and domain rules used by both
- `tools/` setup-sheets, migrate, sheet-mode, create-admin, backup, load test, fake server
- `deploy/` systemd, Caddy, install/release/rollback/backup scripts
- `docs/` [REPORT](docs/REPORT.md), [RUNBOOK](docs/RUNBOOK.md), [MANUAL-CHECKS](docs/MANUAL-CHECKS.md), [DECISIONS](docs/DECISIONS.md), [data contract](docs/data-contract.md)

```bash
npm ci
npm run verify       # format, lint, typecheck, tests, audit
npm run build
npm run dev:fake     # http://localhost:3100 with an in-memory fake Sheets (dev only)
npm run verify:all   # + e2e and load test
```

Requires Node.js 22+ and npm. Never commit `.env` files or the service-account key.
