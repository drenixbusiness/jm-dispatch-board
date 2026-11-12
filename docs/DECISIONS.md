# Decisions

Choices made where the brief was silent or ambiguous. Safest reading wins.

## Environment

- **Source material missing (2026-11-12).** `docs/original-sheet.txt` and `design/` were not in the repo when work started. Consequences:
  - Status colors in `packages/shared/src/status-colors.ts` are placeholders. Replace them with `design/status-colors.json` when it is added.
  - Which statuses are "warning" (triangle glyph) is a guess: RE-UPDATE, LOAD ISSUE, NO ANSWER, STOP, TRUCK ISSUE.
  - The 6 Nov counter fixture is built from the numbers in section 6.3 until the export is available; `migrate` parsing is written against the format described in the brief and must be checked against the real file.
- **npm 12** blocks package install scripts by default. Packages with native builds or postinstall (esbuild, better-sqlite3, argon2) are listed in `allowScripts` in the root `package.json`.
- Node 22 is the target (`engines`). Development machine had Node 24; nothing Node-24-only is used.
- TypeScript 5.9 (not 7), ESLint 9, Vitest 3.2: stable, well-known versions.

## Code layout

- `packages/shared` exports its TypeScript source directly. The server and tools are bundled by esbuild (shared is inlined, npm dependencies stay external); the web app is bundled by Vite. No separate build step for shared.
- Domain logic used by both sides (counters, permissions, normalizers, ETA parser, time) lives in `packages/shared/src/domain`.
- Request schemas (zod) check shape and hard caps. Field rules that need a specific error code (VAL-001/002/003) are in `domain/validate.ts` so the server can return the exact code.
- Dispatcher ids are `D1`..`D7` (sort order = the old "Dispatch" number).

## Domain rules (M1)

- **ETA**: a time without a day means today (Central). A bare day-of-month ("06") is resolved to the nearest such date (previous, current or next month). A weekday name means the next occurrence, today included. Text in parentheses is ignored. Anything without a recognizable time is kept as `eta_raw` only (WARN-001).
- **Money**: 0 to 10,000,000, at most 2 decimals; negative amounts are rejected (VAL-003). Thousands separators must be well-formed (`1,100`, not `1,10`).
- **Phone**: an 11-digit number starting with 1 loses the country code.
- **Unit**: `#` and all spaces are removed.
- **DST**: a wall time in the spring-forward gap moves forward one hour; in the fall-back overlap the first (CDT) instant is used.
- **UPCOMING and dispatch users**: dispatch users cannot edit a row whose status is UPCOMING or that has no dispatcher (PERM-002), and cannot set a status to UPCOMING (PERM-001), because that would move the truck out of their group. Update/afterhours/admin/ceo can.
- The state route (`PATCH /trucks/:id/state`) accepts only working fields; identity fields (driver, unit, eq, phone) go through the admin reference routes.

## Sync (M2)

- One flush = one `spreadsheets.batchUpdate` (atomic in Google): `updateCells` for Today (one per coalesced cell, `stringValue`/`numberValue`, never formulas), Gross_Daily row updates/appends, and one `appendCells` on Events. Because it is atomic, after a timeout finding any of the batch's `event_id`s in the Events tail means the whole batch was applied.
- Each changed field is one outbox row and one Events row; the last event of a request also carries the version/updated_by/updated_at cells (P/Q/R).
- `synced_state` holds the canonical value of each working cell as last written or accepted. It is updated only after a successful write, so a pending board change is never mistaken for a manual edit.
- DEGRADED is entered after 3 consecutive non-quota failures (5xx, network, timeout, 401/403/404) of reads or writes. 429 alone only backs off (SYNC-003).
- Reads, flushes and rebuilds share one lock; they never interleave.
- Plan Reach (L) is a formula written by the board at rebuild (`K - Settings.plan_reach`), so it stays correct when people edit Total by hand in SHEET mode.
- A new truck with a dispatcher starts as `RE-UPDATE`; one without a dispatcher starts as `UPCOMING`. (Trucks has no status column; `migrate` does not carry old statuses.)
- Identity fields (driver, unit, eq, phone, dispatcher) always come from the Trucks/Drivers tabs, not from Today columns B-E.
- Reference data and users are written to the Sheet synchronously by admin actions (rare); only truck state and Gross go through the outbox.
- Manual edits in Gross_Daily are not ingested (Gross is not editable by hand).
- A typed formula/hyperlink in a Today text cell is accepted as plain text and rewritten as text (`stringValue`). Rich-text links without a formula are not detected (values API does not expose them).
