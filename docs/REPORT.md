# JM Board: build report

Status on 2026-11-12. Milestones M0-M7 and the owner's Gross/CEO/admin additions are done and `npm run verify:all` is green. M8 (checks on the real Google Sheets) is written as a checklist in `MANUAL-CHECKS.md` and has **not** been done.

## Read this first: source material was missing

`docs/original-sheet.txt` and the `design/` folder (Glass design files, `status-colors.json`, `jm-data.js`) were **not in the repository**. Everything that depends on them was built from the brief alone:

| Depends on                       | What was done instead                                                                                                                                                                                | What to do when the files are added                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `design/*.dc.html`, `jm-data.js` | A "Glass" interpretation: frosted sidebar and top panel, near-opaque table, Geist / Geist Mono / PT Serif Caption, light and dark. Tokens in `apps/web/src/styles.css`.                              | Replace the CSS variables with the real tokens; compare Board and Login screen by screen. |
| `design/status-colors.json`      | Placeholder colors in `packages/shared/src/status-colors.ts` (used by the UI and the Sheet's conditional formatting). Warning statuses guessed: RE-UPDATE, LOAD ISSUE, NO ANSWER, STOP, TRUCK ISSUE. | Copy the 17 light/dark values; re-run `setup-sheets` to update the Sheet colors.          |
| `docs/original-sheet.txt`        | The 6 Nov counter test uses a fixture built from the numbers in the brief; the migrate parser expects a `Today` title line, a header with Driver/Unit/Status, and `                                  | `- or tab-separated cells.                                                                | Add the file: a test then checks the real counters automatically. Run `migrate --dry-run` and compare before writing. |

## What is done

- **M0** npm-workspaces monorepo, strict TypeScript, ESLint, Prettier, Vitest, `.env.example`, gitleaks config, shared package (statuses, roles, modes, 28 error codes with English UI text and Uzbek log text, zod schemas).
- **M1** Domain logic shared by server and UI: counters (6 Nov numbers), permission matrix (every cell of 6.6 tested), ETA parser (all brief examples), money/phone/unit/text normalizers, Central time with DST (day change at 00:00 CT, 23- and 25-hour days), field validation with exact codes.
- **M2** SQLite (WAL, `synchronous=FULL`): outbox, synced_state, last-known state, sessions, alerts, snapshots, log buffer. Sheets writer: one `batchUpdate` per flush, coalescing, RAW values only, 30 writes/min budget, backoff 2-60 s with jitter, timeout check of the Events tail (no duplicates), 400 → bisect and quarantine (SYNC-004), row map verified every 60 s (SYNC-008). Reader: one batchGet per minute, invalid rows rejected (SYNC-007), manual edits ingested (SYNC-005), Sheet wins over pending board changes (SYNC-006), formulas stored as text, SQLite loss → rebuild from the Sheet. Modes NORMAL / DEGRADED (automatic) / SHEET. In-memory fake Sheets API with failure injection.
- **M3** Fastify server: argon2id (19456 KiB, t=2, p=1, max 2 concurrent), opaque hashed session tokens (12 h idle, 7 days absolute, revocable), lockout 5 failures / 15 min, CSRF (SameSite=Strict + Origin + `X-CSRF`), helmet with strict CSP, rate limits, one error shape with `request_id`. Board, PATCH with idempotent `request_id` and `expected_version`, SSE with ring buffer / `Last-Event-ID` / `resync` / heartbeat / stream cap, Gross, reference data, users, mode switch, alerts, health. Yesterday snapshot at 00:00 CT (late → SYS-003), monthly Events rotation, Gross tab render, Logs uploader (Uzbek messages, Central + Tashkent time, no secrets). Graceful shutdown flushes the outbox (max 10 s).
- **M4** `setup-sheets` (idempotent, `--dry-run`, `--reset` with confirmation), `migrate` (`--dry-run`, report of unmapped rows, refuses to overwrite), `sheet-mode on|off` (`--dry-run`), `create-admin` (password typed in the terminal only), `backup`.
- **M5** React 18 SPA: Login, forced password change, session expired, Board (grouped grid, sticky/collapsible groups, counters filter, search with `/`, full keyboard use, status menu with the 17 hotkeys, every cell state: saving, saved tick, failed with code, conflict flash + toast, remote change flash + dot + tooltip), Yesterday, Gross (weekly, 3 rows per truck, statistics), Alerts center, Admin (Users, Reference data, Sync and logs, Mode), SHEET banner, offline bar, critical red banner, light/dark/system theme. Plain-text rendering only, no inline scripts, fonts self-hosted.
- **M6** Playwright (9 flows) and autocannon load test (`docs/LOAD-RESULTS.md`).
- **M7** systemd unit (hardened, `MemoryMax=450M`, `--max-old-space-size=256`), health watchdog timer, daily backup timer, Caddyfile, `install.sh`, `release.sh` (builds, installs native modules on the server, health check, automatic rollback), `rollback.sh`, `backup.sh`, `RUNBOOK.md`.

## Added after M7 (owner request, 2026-11-12)

- **Gross per dispatcher.** Everyone sees every group; a dispatcher changes only their own drivers, only in the current week. Update and afterhours only look; admin and CEO change any week.
- **Weekly archive.** Monday 00:00 CT the finished week goes to a new tab `MM.DD.YYYY - MM.DD.YYYY` in the existing Gross history spreadsheet (`SHEET_GROSS_ARCHIVE_ID`). Other tabs are never touched; corrections by admin/CEO rewrite the tab. Gross history now also comes back from `Gross_Daily` if SQLite is lost.
- **Updaters** change Status, ETA, Notes of the groups ticked on their account only.
- **Admin → Users:** create, edit (username, name, role, groups), view-only (restricted), block, reset password, delete, with guards (not yourself, only a CEO changes a CEO, last admin stays). **Admin → Metrics:** server status, memory, requests/min, latency per route, errors by code, Sheets calls and budget, sessions, database, archive.
- **CEO:** Dashboard as first page (fleet now: trucks, drivers, moving, shop, home, truck issue; gross week/last week/month; below/met/above plan; top 5 and below-plan 5 for the week and month; gross by dispatcher), **Gross history** (date presets, dispatcher, driver, text search, summarize by day/week/month/driver/dispatcher, CSV), **Drivers** (add a driver on a new or existing truck, attach to a dispatcher, move, archive).
- New codes PERM-004 (view-only) and PERM-005 (closed week). Rules and the plan bands (met = up to +10%) are in `DECISIONS.md`.

## Test results (local, Windows 10, Node 24)

| Suite                                                 | Result                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Unit + integration + API + component (Vitest)         | 195 passed, 1 skipped (the real-export test, waiting for `docs/original-sheet.txt`)   |
| E2E (Playwright, Chromium, server on the fake Sheets) | 10 passed (3 consecutive green runs)                                                  |
| Load (autocannon, 10 connections, production bundle)  | board read p97.5 ≈ 26 ms, status update p97.5 ≈ 27 ms, RSS ≈ 251 MB → all targets met |
| `npm audit --omit=dev`                                | 0 vulnerabilities                                                                     |

## How to run

```bash
npm ci
npm run verify          # format, lint, typecheck, tests, audit
npm run verify:all      # + build, e2e, load
npm run dev:fake        # server + fake Sheets + built SPA on http://localhost:3100 (npm run build first)
```

Fake-mode users are in `apps/server/src/dev/fake-users.ts` (development only; refused when `NODE_ENV=production`). Production: `deploy/install.sh` once, then `deploy/release.sh user@server`; then follow `MANUAL-CHECKS.md`.

## Not verified against the real Google Sheets

The automated tests use an in-memory fake with the same request/response shapes. These parts can only be confirmed on the real Sheets (all are in `MANUAL-CHECKS.md`):

- Sheet protections (hard and warning-only), and that `sheet-mode` adds/removes the warning protection as intended.
- The counter formulas in Today (especially `Active`, which uses `FILTER` over the Statuses tab) and the Plan Reach formula.
- Conditional formatting colors, data validation dropdown, hidden columns, column widths, number formats.
- Real quota behaviour (429), real latency, real timeouts.
- That `updateCells` with a range clears the rest of the range the way the fake does (used by Today rebuild, Yesterday and Gross rendering).
- Hidden technical tabs being invisible to anyone but the owner (sharing settings are outside the app).
- The migrate parser on the real export.

## Known risks

1. **Design not matched.** The UI is a reasonable Glass look, not the Claude Design files.
2. **Migrate format guess.** If the real export differs, `migrate --dry-run` will report problems; the parser may need a small change.
3. **Rich-text links** typed in Sheet cells without a formula are not detected (the values API does not expose them); formulas are.
4. **Sheet-wins drops a board change** silently for the user who made it (logged as SYNC-006, recorded as superseded in SQLite, not in the Events tab).
5. **Admin actions need Google**: creating users, changing passwords, reference data and mode switches write to the Sheet synchronously and fail with SYS-002 when Google is down (truck edits and Gross keep working through the outbox).
6. **Lockout state is in memory**: a restart clears the 15-minute counters.
7. **Single instance by design**: SSE ring buffer, lockout and the write budget live in one process.
8. **Gross statistics definitions** ("active truck-day", averages) are our reading of the old sheet; check them against how the team computed them.
9. Development was on Node 24; production targets Node 22 (nothing Node-24-specific is used, but the server itself was not run on Node 22 here).
