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
