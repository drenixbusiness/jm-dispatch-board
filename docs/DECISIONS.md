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

## Server (M3)

- CSRF: every mutating `/api` request needs `Origin` equal to `APP_ORIGIN` (including login) and, when signed in, `X-CSRF` equal to the session's token. Failures answer `PERM-003` (no dedicated code in 6.7).
- Zod shape errors map to the closest code: unknown field in `changes` -> PERM-001; `status` -> VAL-001; money/miles -> VAL-003; anything else -> VAL-002.
- A too-short new password answers `AUTH-005` with a clear message (6.7 has no "too short" code).
- Changing a password, creating/editing users, reference data and the mode are written to the Sheets synchronously; if Google is unavailable they fail with `SYS-002` and a clear message. Login never calls Sheets.
- Alerts are acknowledged by admin/ceo (global ack). SYNC-001 and SYNC-002 resolve themselves when the condition clears.
- Yesterday snapshot: checked every 20 s and after each read. Taken "late" (SYS-003) if more than 5 minutes after 00:00 Central or if a whole day was missed. On a fresh install the first day is only recorded (no snapshot).
- Events rotation: at the first day change of a new month, `Events` is renamed `Events_YYYY-MM` and a new `Events` tab is created.
- Gross tab is re-rendered from Gross_Daily at most once a minute when something changed. Statistics: see `packages/shared/src/domain/gross.ts` (active truck-day = amount > 0 or ENROUTE/LOAD_ISSUE/STUCK).
- The Logs uploader keeps 5 budget slots free for the writer, buffers up to 5000 rows in SQLite when Google is down.
- `JM_FAKE_SHEETS=1` (development/e2e only, refused in production) starts the server with a seeded in-memory fake and test-only `/__test/*` routes. Test users are in `apps/server/src/dev/fake-users.ts`.

## Tools (M4)

- `setup-sheets` writes the Today title row and the look of Today and Yesterday (see 2026-12-02); their content (top block, counters, groups, UPCOMING) is written by the server's `rebuildToday()` once Trucks exist.
- Re-running `setup-sheets` re-applies formatting, conditional formatting (one rule per status color on Today) and protections; our protections are recognized by the `jm-board:` description prefix, others are left alone.
- `migrate` fills only empty Trucks/Drivers tabs and refuses to run twice. Old statuses, loads and gross are not migrated (brief 9); the report prints the old status counters so they can be checked against 6 Nov. Trucks it cannot map to a dispatcher get no dispatcher (UPCOMING section) and are listed.
- The migrate parser was written without the real export: it expects a `Today` title line, a header row containing Driver/Unit/Status and `|`- or tab-separated cells. **Check `npm run migrate -- --dry-run` output against the real file before writing.** A test runs automatically against `docs/original-sheet.txt` once that file exists.
- `create-admin` sets `must_change_password=false` (the owner typed the password).
- `backup` (SQLite online backup via better-sqlite3) is used by `deploy/backup.sh`, so the `sqlite3` CLI is not needed on the server.

## Frontend (M5)

- **Design files were not available.** The Glass look (frosted sidebar and top panel with `backdrop-filter`, near-opaque table, Geist / Geist Mono / PT Serif Caption, light + dark) is an interpretation; tokens live in `apps/web/src/styles.css` (`:root` and `[data-theme='dark']`) and must be replaced by the exact values from `design/*.dc.html`, `jm-data.js` and `status-colors.json`.
- Theme preference (system / light / dark) is the only thing stored in `localStorage` (not data, not a token).
- One SSE stream per tab for the whole app. After a reconnect the client sends `?lastEventId=` (a new EventSource cannot set the header); the server accepts both.
- Edits to the same truck are queued one at a time, each with the latest confirmed `version`, so two quick edits by the same person never conflict with each other. Unconfirmed values stay visible on top of server updates.
- A dispatch user's status menu has 16 entries (no UPCOMING, see M1); everyone else sees all 17.
- Static files are registered at server start (`@fastify/static`, `wildcard: false`): restart the server after a new web build (release.sh does).
- React is pinned to 18.3.1 with npm `overrides` (some packages pulled React 19 as a peer and produced two copies).
- Gross day-status used a native `<select>`; since 2026-12-02 every dropdown is the Glass `Select` (see below).
- The JS bundle is ~590 KB (190 KB gzip), mostly React + zod; acceptable for an internal desktop app on the same origin.

## Owner's changes of 2026-11-12 (Gross per dispatcher, archive, CEO and admin pages)

Requested by the owner after M7. These replace the brief where they differ (the data contract is updated too).

**Who may change what**

|                                        | dispatch                                  | update                                              | afterhours | admin               | ceo                 |
| -------------------------------------- | ----------------------------------------- | --------------------------------------------------- | ---------- | ------------------- | ------------------- |
| Board working fields                   | own group, all 7 fields                   | **assigned groups only, Status / ETA / Notes only** | all trucks | all                 | all                 |
| Gross: view                            | all groups                                | all groups                                          | all groups | all                 | all                 |
| Gross: edit                            | **own group's trucks, current week only** | no                                                  | no         | any truck, any week | any truck, any week |
| Dashboard, Gross history, Drivers page | no                                        | no                                                  | no         | yes                 | yes                 |
| Metrics                                | no                                        | no                                                  | no         | yes                 | no                  |

- An updater's groups are stored on the user (`dispatcher_ids` column in `Users`, comma-separated). An updater with no group can only look. The owner named "status, note, ETA"; Load / Origin / Destination / Total stay with the dispatcher. One line to change in `UPDATE_FIELDS` (`packages/shared/src/domain/permissions.ts`) if updaters need more.
- Afterhours is unchanged (all trucks, all working fields): the owner did not mention it.
- **View-only (restricted) account** (`read_only` column): may sign in, look and change their own password; every other change is refused with the new code **PERM-004**. "Block" is the existing `active=false` (cannot sign in). "Delete" clears the user's row in the Users sheet and ends their sessions; prefer Block, which keeps the account.
- Guards: nobody blocks, restricts, demotes or deletes their own account; only a CEO changes a CEO account or makes someone CEO; the last active admin/CEO cannot be removed.
- A dispatcher's past weeks are closed (**PERM-005**) because the finished week is archived on Monday 00:00 CT. Admin/CEO may still correct a past week; the archive tab of that week is written again.
- Gross belongs to the truck's group **now** for permissions (a truck moved to another dispatcher is edited by the new one). For history, each Gross entry keeps the dispatcher and driver of the time it was first entered (`dispatcher_id`, `driver` columns added at the end of `Gross_Daily`); history, the dashboard and archived weeks group by those.
- Metrics are for the admin role (the owner listed them under Admin); the CEO gets the business pages.

**Weekly archive**

- **Since 2026-12-02 the writer is off behind `GROSS_ARCHIVE_WRITE`** (see "Gross archive read into history" below): the archive is read, not written, until the owner confirms. **Since 2026-12-10 it writes the team's own template and tab names into a copy of the archive** (see "Weekly Gross tabs in the team's template" below); the notes below describe the writer as first built.

- Target: the owner's existing spreadsheet with ~2 years of Gross (`SHEET_GROSS_ARCHIVE_ID`, optional; archive is off without it). A service account cannot create new spreadsheet files on a plain Google account (no Drive storage), so the board adds a **tab** per week instead.
- Tab name: `MM.DD.YYYY - MM.DD.YYYY` (Monday - Sunday, US order), inserted as the first tab. Same layout as the board's Gross tab (driver, truck, Mon-Sun amount / miles or day status / load, total, plan reach, statistics).
- The board never changes a tab it did not create. If a tab with that name already exists the first time, the board writes to `<name> (board)` instead.
- Only weeks that finish after the board's first start are archived (older weeks are already in that spreadsheet). One week per 30 s tick, inside the shared write budget; a failure retries later (logged SYNC-003).
- If SQLite is lost, Gross history is restored from the `Gross_Daily` tab at startup (it was not before this change).

**Dashboard rules**

- Weekly plan per truck = Settings `plan_reach` (8000). A period's plan is prorated by days: a full week = 8000; "this week" and "this month" compare with the plan **to date** (days elapsed, Monday or the 1st through today).
- Below plan: under the plan. Met: plan up to +10%. Above: +10% or more (`PLAN_ABOVE_RATIO`). The 10% band is our choice; the owner said "met" and "met with extra" without a number.
- Trucks counted: every truck on the board now (not UPCOMING) plus any truck with Gross in the period. A truck with no Gross counts as below plan.
- Fleet tiles: Moving = status group READY or ROLLING (same as the Active counter); Truck issue = TRUCK ISSUE (repair); Rest = group REST; Drivers = active drivers assigned to trucks on the board.
- Top 5 lists show trucks with Gross > 0; "below plan" lists the 5 furthest below.
- History before the board started comes from the Gross archive spreadsheet, read into the board since 2026-12-02 (see below). The dashboard does not use it yet.

**Other**

- The CEO's first page is the Dashboard (`/dashboard`); everyone else starts on the Board (`/board`; `/` redirects).
- Admin metrics are in memory (requests, latency per route and per minute, error codes, Sheets calls and latency, write budget, sessions, event loop, database size, archive status); they reset on restart. Nothing secret is included.
- Component CSS classes (`.btn`, `.input`, …) now live in `@layer components`, so Tailwind size utilities can override them (before, `.input { width: 100% }` always won).

## Glass design applied (2026-11-13)

- The design files were found in the owner's Claude artifact **"JM Board dizayn sistema"** (`project/JM-Board-Glass.dc.html` light, `JM-Board-Glass-Dark.dc.html` dark, `JM-Login.dc.html`, `NOTES.md`). They had never been copied into `design/`, which is why the first UI was an interpretation. The UI now follows them: theme tokens (`apps/web/src/styles.css`), blurred color fields, glass sidebar and main panel, the board (hero with attention count and "on the road" ring with dispatcher bubbles, Waiting for load, four stat cards, Trucks list with tabs, floating truck panel with the status picker and hotkeys) and the login card.
- Status colors are the design's 17 hues with its pill rules (`packages/shared/src/status-colors.ts`); the Sheet's conditional formatting used the computed light pill background (since 2026-12-02 the Sheet uses the original sheet's own status colors).
- The design's list shows Status, Route, ETA and Notes; dispatchers also need Load, Origin, Destination, ETA and Total, so the truck panel has those fields too (same look as the panel tiles). The spreadsheet grid is kept as **Sheet view** (button in the Trucks card, `/board?view=sheet`) for fast keyboard editing.
- The JM logo image (`assets/jm-mark.png`) is not in the repo yet; a "JM" mark stands in until it is added to `apps/web/public`.
- "Waiting for load" wait time is the time since the truck's row last changed (the design read it from a "since" note).

## UI polish, phones and load speed (2026-12-02)

- **No "Synced" chip.** Sync is silent while it works; a bar on top of the page appears only when Google Sheets is slow (changes waiting) or not answering (`SyncBanner`). The SHEET mode and offline bars stay.
- **Scrollbars** follow the Glass look: a thin rounded thumb in the ink color, no arrows, kept away from rounded corners (`::-webkit-scrollbar` in Chrome/Edge/Safari; Firefox gets its thin scrollbar in the same color). Tables in cards scroll sideways inside the card, never the page.
- **Phones and tablets** (below 1024 px): the sidebar opens as a drawer from the menu button in the page header (the page behind is `inert`); the truck list shows two-line cards when it is narrower than 860 px; a truck opens as a bottom sheet (phone number is a tap-to-call link); Gross shows one day at a time with large fields and the day-status list as a bottom sheet; fields are 16 px on touch screens so iOS does not zoom in.
- **Gross (desktop)**: the week statistics moved from the right column to a strip above the grid, so the whole week, Total and Plan reach fit at 1440 px; the driver and truck columns stay in place when the grid scrolls sideways.
- **Logo (owner's file, 2026-12-03):** the mark, favicon and app icons are cut from the company logo (`docs/brand/jm-logo.png`). Its letters are transparent holes, so they are filled white inside the green shape only: the mark looks the same in light and dark themes, and the parts of the letters outside the shape (invisible on the white original) are not drawn.
- **Favicon and app icons** are made from the JM logo (`favicon.ico` 16/32/48, `apple-touch-icon.png`, `icon-192/512.png`, `manifest.webmanifest`: the board can be added to a phone's home screen). The full-size logo is in `docs/brand/`; `public/jm-mark.png` is a 2.5x copy (6 KB instead of 21 KB).
- **Speed**: every page except the board is its own chunk, fetched in the background after the board is drawn; the sheet grid (and its table library) loads only in Sheet view; the sign-in form no longer uses react-hook-form and zod; the user menu, toasts and phone drawer use no UI library. First download went from 657 KB of script (205 KB gzip) to 85 KB (Brotli). The build writes `.br` and `.gz` copies of every text file and the server sends them as they are (`@fastify/static` `preCompressed`; Caddy does not compress them again). The sign-in check and the board data are requested from `index.html` (`<link rel="preload" as="fetch">`), in parallel with the script; an inline theme script (allowed by its CSP hash, computed by the server from the built `index.html`) applies dark mode before the first paint; off-screen truck rows skip layout (`content-visibility`).
- Measured on the built board (local server, Chrome with network and CPU throttling): largest content painted at 0.56 s (desktop, broadband) / 0.66 s (desktop, 4G) / 0.95 s (phone, 4G, 4x slower CPU) on a first visit, 0.26-0.54 s on later visits. On a slow 4G phone (1.6 Mbps) a first visit takes about 1.7 s, later visits 0.54 s. Real numbers also depend on the distance to the server; Caddy uses HTTP/3, which needs **UDP 443** forwarded to the server as well as TCP 443.

## Sheet look and Glass controls (2026-12-02)

- **Today and Yesterday look like the original "JM LLC Dispatch board"** (read from the owner's copy, never changed): teal block in rows 1-11 (company, MC, USDOT, emails, phones, address, the date and the unit counters as `COUNTIF` formulas), dark title row 12, trucks from row 13, a teal strip in column A, dispatcher and UPCOMING title rows merged across B..N in grey, the original column widths and fonts, filter buttons on the title row, no frozen rows. Status colors are the original dropdown's (15 statuses; RE-UPDATE and UPCOMING have none). The API can neither read nor write a dropdown's colors: they come with the original's dropdown, pasted from the "Today style" tab (next point); without that tab, the colors sampled from a PDF export of the original are applied as conditional formatting. Code: `apps/server/src/sheets/today-style.ts`, shared by the server and `setup-sheets`.
- **The look is the original's own, pasted from a copy.** `tools/import-style` copies the original's Today into the Board as the hidden, read-only tab "Today style" (values cleared, its leftover rules and merges removed). The server and `setup-sheets` paste from it: rows 1-12 as they are, its truck row on every truck row, its dispatcher row on each title row. They paste twice, formats then dropdowns: through the API a format paste carries no dropdown, while a dropdown paste keeps the dropdown's colors (checked on the real Board). So Status is the original's colored dropdown, open list included, and Dispatch is its 1-8 dropdown; the board writes the group number as text to match. Without the tab (tests, a new install) the same look is built by hand, with the status colors as conditional formats.
- **The counters in the teal block are the original's formulas.** Active units counts READY, DISPATCHED, ENROUTE, AT THE PU, AT THE DEL, COVERED and RESERVED; Total units counts every truck row with a status (`COUNTA`, UPCOMING included). The board's own dashboard still counts by status group (READY or ROLLING).
- **The validation tab has no title row**: as in the original, the statuses start at A1, where the Status dropdown reads them (validation!A1:A20). `setup-sheets` writes the lists, and the server writes the status list when it switches the layout.
- **The truck key moved from A to hidden column O** (layout v2). Version, updated_by and updated_at stay in P..R. The server still reads a sheet in the earlier layout (key in A, trucks from row 5), so a running board keeps working until it is converted. On the first rebuild after the new release (SQLite meta `sheet_layout` is not `today-v2`), the server applies the new look to Today and Yesterday once and logs `sheets.layout`. Yesterday is then written again from the last snapshot (meta `yesterday_rerender`, no new Snapshots row). If keys show up in column A again after that (an older release wrote the tab after a rollback), the server applies the look again on its next rebuild.
- **Formulas are explicit in the rebuild.** A formula cell is an `fx()` object, and every string is written as text, so a name or note that starts with "=" can never become a formula.
- **`setup-sheets` and the switch.** The look unmerges everything, so `setup-sheets` merges the title rows now on the tab again right after (otherwise they stayed plain until the server's next rebuild). It changes nothing while Today is still in the earlier layout, because the new title row (row 12) would overwrite a truck row there. A Yesterday in the earlier layout is skipped. Run it once after the new server has started, to move the protections to the new rows and columns (rows 1-12, strip A, key O).
- `tools/layout-preview.ts` draws the real board in the new look on a temporary tab, exports it as PDF and deletes the tab (the board's data is only read).
- **Glass controls instead of the browser's.** Dropdowns (`Select`) and the date field (`DateField`, weeks from Monday) open a Glass panel (`Floating`) under the control, above it when there is no room, or as a bottom sheet on phones. The keyboard works as on native controls: arrows, Home/End, Page Up/Down, typing to jump, Enter, Esc. Inside a dialog, Esc closes only the open list. Used on Gross (day status, group), Gross history (dates, filters), Drivers, Admin users and the reference lists.
- **Tables.** Column headers are frosted (blurred), rows get a hover band, and the Gross amount fields stay quiet until hover or focus. The driver and truck columns turn frosted only while the grid is scrolled sideways. Checkboxes and radios are drawn in the Glass style.
- **Gross grid header (owner's request).** The header and the frozen driver/truck columns use the floating Glass surface (`--sticky`, made opaque), not a blur: a blurred cell escaped the card's rounded clip in Chrome (a square showed under the curve), and the strip beside it could not match a blur. The vertical scrollbar starts under the header; beside the header its strip is painted as the header, curve included, so the header runs to the card's edge. Firefox has no scrollbar styling: its thin scrollbar still runs beside the header.
- **Group titles read like the sheet (owner's request).** In the board's sheet view, on Gross and on Drivers a dispatcher group is titled as the Board sheet titles it: Main Disp, Main Upd, Afterhours (teams joined with /), centered; a title stays centered on screen while its grid scrolls sideways. No truck counts (the sheet has none); a lock marks a group the user cannot edit.
- **Drivers page shows the sheet's columns (owner's request):** Driver (a team's names joined with & as the sheet writes them), Unit (no #), EQ, Phone Number (the truck's first phone, as on the board). Internal truck ids are not shown. Each driver's controls stay on the right; for a team they carry the driver's name.
- **Plan reach on Gross (owner's request)** is week total minus the weekly plan for every truck: -$8,000 until gross is entered, then rising (+$1,500 once the week passes the plan), on the page and in the Gross tab, as the original sheet does. The page computes it from the entries on screen, so it moves as soon as an amount is saved.

## Gross archive read into history (owner's request, 2026-12-02)

- **The dispatch team's archive spreadsheet** ("Gross archive Joshua Meuzelaar LLC", `SHEET_GROSS_ARCHIVE_ID`, a tab per week named like "23-Nov - 29-Nov") is read into the board every 15 minutes, read-only. The board keeps a copy in SQLite (`archive_weeks`, `archive_entries`), replaced at each read; a failed read keeps the last copy. Admin → Metrics shows how many weeks were read and when.
- **The team's template:** a group starts with a row holding only its name ("Magnus", "Bob & George"); each driver takes three rows (name, truck # and the day amounts; miles or a day status; loads). Empty driver slots, the "C@lc" group summaries and the totals at the bottom are skipped. Tab names carry no year: it is the year in which the first day is a Monday. Each week's plan is read from the tab (Total minus Plan Reach): $7,000 until May 2026, $8,000 since June.
- **Days count as typed.** In 12 of the 60 weeks (read on 2026-12-02) the sheet's own totals differ from its day amounts, because of errors in the sheet: an amount typed as text that `SUM` skips (CEDRICK PATTERSON, 06-Oct-2025: $6,950 entered, Total $4,750), a Total formula pointing at another row (CHISENALL LLOYD, 15-Jun-2026: `=SUM(D117:K117)` on row 126), the bottom "Daily gross" formula missing a driver (POLYNICE ULRICK, 06-Oct-2025; RENALDO CARTER, 12-Oct-2026) or adding other cells. History follows the day amounts.
- **Gross history:** for every week the archive has, the archive is the record and the board's own entries of that week are left out, so nothing counts twice. Later weeks are the board's. An archive day's group is mapped to a board dispatcher by name ("Bob & George" is BOB/GEORGE), its unit to a board truck only when exactly one truck has that number; otherwise it stays its own unit. Archive days are marked "Archive"; other text of the day ("load canceled", "new driver") is shown as a note. "Summarize by: Driver" groups by the driver's name across trucks and weeks; "Truck" by truck. "Whole archive" sets the range from the archive's first week.
- **Writing is a separate switch:** `GROSS_ARCHIVE_WRITE=1` lets the board write a tab per finished week. Since 2026-12-10 the writer uses the team's template and tab names. It writes only to a copy, never to the original (see "Weekly Gross tabs in the team's template").

## Who sees Gross; admin is the top role (owner's request, 2026-12-03)

- **Gross:** a dispatcher sees and enters Gross for own group's trucks only (other groups are not sent at all; edits stay limited to the current week). Updaters and afterhours see no Gross: no Gross page or link, the API refuses (PERM-003), afterhours can no longer change the board's Total, and the board's Total and Plan reach columns and the "Gross booked" card are hidden; the server blanks the week's Total in every truck row it sends them (board, live updates, Yesterday). A dispatcher gets other groups' Total blanked the same way. Gross history: admin and CEO only (unchanged).
- **Users:** admin is the top role. An admin changes every account, CEO accounts included, and can make CEOs. A CEO manages every account except admin accounts: no edit, password reset, block or delete on an admin, and no giving the admin role. The last active admin cannot be blocked, restricted, demoted or deleted.

## Drivers page: who changes drivers (owner's request, 2026-12-09)

- **Admin and CEO** manage every driver on the Drivers page. They can edit the name, phone and truck, and use **Remove from <group>**. Remove takes the driver off the truck, which stays in its group, and lists them under "Drivers without a truck". They can archive a driver, which can be restored, or delete one for good. Delete blanks the row in the Drivers tab. Gross history keeps the name because entries are stored by truck with the driver's name at that time.
- **Dispatchers and updaters** see the Drivers page for their own groups only: a dispatcher sees the own group and an updater sees the assigned groups. They change only a driver's name and phone. The server refuses truck, active and delete changes (PERM-003), and refuses other groups (PERM-002). Afterhours and view-only accounts change no drivers.
- **Team and solo.** A team is two or more active drivers on one truck. Admin and CEO manage it in **Edit**:
  - **Add driver (team)** puts a new driver, or one from "Drivers without a truck", on the unit.
  - **Remove from team** or **Leave the team** takes one driver off the unit. The other driver keeps the unit and drives solo. The removed driver waits in "Drivers without a truck" until Edit → Truck gives them a unit of their own.
- **Additional information.** Each driver has free-text notes, up to 300 characters, kept in a new `notes` column at the end of the Drivers tab. An older tab gets that header on the first driver save, so no setup run is needed. Dispatchers and updaters may also edit the notes of their own drivers.
- **New dispatcher groups.** A new dispatcher group can be made in the New user form (**+ New group**). It goes at the end of the list. Two groups cannot share a name, in any letter case.

## Drivers page: EQ and deleting from the archive (owner's request, 2026-12-10)

- **EQ.** Admin and CEO change a truck's EQ after it was added. They click the EQ cell, type, and press Enter or click away; Esc cancels. The value goes to the Trucks tab, and the board's EQ column follows. Earlier EQ was set only when the truck was added.
- **Deleting what no longer works.** Under **Show archived**, an archived truck has **Restore** and **Delete**. Delete removes the truck, and the drivers still on it, from the Drivers page for good. An active truck must be archived first (VAL-002).
  - The drivers' rows in the Drivers tab are blanked.
  - The truck's row stays in the Trucks tab with `DELETED` in the active column, for two reasons. Gross history stores entries by truck id, so it still finds the unit. A new truck never gets the same id.
  - An older server reads `DELETED` as an archived truck. A deleted truck cannot be restored, changed or given a driver (VAL-004).
- **Archived drivers without a truck.** These were hidden everywhere before. Under **Show archived** they now appear in "Drivers without a truck", with Restore and Delete.

## Board list in status order; Save board filters and speed (owner's request, 2026-12-10)

- **Board list order.** The board list (Glass board) is ordered by status, top to bottom, in the order the owner gave: Reserved, Ready, Covered, Dispatched, At the PU, Enroute, At the DEL, Load issue, Truck issue, Shop, Rest, Home, Stop, No answer, Upcoming (`BOARD_ORDER` in `packages/shared/src/statuses.ts`).
  - The owner's list leaves out two statuses. RE-UPDATE (not updated yet today) stays on top until the dispatcher sets the real status, and HOLD FOR LOAD stands with READY.
  - Trucks with the same status keep the dispatcher's truck order.
  - A truck moves as soon as its status changes, and the selection stays on it.
  - This replaces "attention first".
- **Sheet view is not reordered.** It keeps the Today tab's order, the same row numbers as the Google sheet. Its keyboard editing works by row position, so rows moving under a dispatcher would send an edit to the wrong truck.
- **Save board filters.** The Driver name list has a search box. The fields share the whole width of the filter bar.
  - With a dispatcher chosen (and on a dispatcher's own Save board), the list holds only the drivers on that dispatcher's trucks today. It does not hold every name in that dispatcher's old loads: the first version did, and the owner saw drivers of other teams under Magnus.
  - A dispatcher with no trucks now (archived) lists the names in its loads. With all dispatchers, the list has every driver on the board and every name in the Save board.
  - A team load ("A & B") shows under either driver.
  - Choosing another dispatcher clears a driver who is not in that dispatcher's list.
- **Save board updates live.** The browser now listens for `save.updated`. Before, a load added by someone else appeared only after a page reload.
- **Truck panel: location and Save (same day).** Current location (Pickup when the truck has a delivery), Delivery and ETA each have their own labelled box, so it is clear where to type. A Save button under Notes writes what changed and closes the panel, and the board shows the new values at once.
  - Enter saves; in Notes, Ctrl+Enter saves. Esc in a field puts it back as it was.
  - If the server refuses a value, the panel stays open with the typed text, and the field says why.
  - Closing the panel without Save (X, Esc, another truck) still saves what was typed, as the fields did before, so nothing typed is lost.
  - Status still changes at once, by a click or a letter.
- **Speed on slow devices.** Rows are drawn 100 at a time ("Show 100 more"). Only one layout is drawn: the table, or the cards on phones. The page no longer redraws on every board change, because it does not read the live board. Dropdown lists draw at most 150 matches and have a solid background with no blur.

## Weekly Gross tabs in the team's template, into a copy of the archive (owner's request, 2026-12-10)

- **Why nothing was written.** The owner made a copy of the Gross archive for the board. The weekly writer was off (`GROSS_ARCHIVE_WRITE` not set), so the copy stopped at "23-Nov - 29-Nov". Production read the original archive, not the copy. The writer also still used the board's own layout and "MM.DD.YYYY - MM.DD.YYYY" names.
- **What the board writes now.** On Monday 00:00 Central the board writes the finished week to a new tab, within 30 seconds. It goes into `SHEET_GROSS_ARCHIVE_ID`, which is now the copy.
  - The tab name is the team's, for example "30-Nov - 06-Dec". The tab is added after the last tab.
  - The content follows the team's template (`apps/server/src/sync/archive-write.ts`). Each group has a title row and at least five driver slots, so the group summary fits beside them. Each driver takes three rows:
    - name, truck #, day amounts, the checkbox, Total, Plan Reach, and the week sum
    - miles, or the day status in the team's word ("home", "Shop")
    - loads, with RPM in N
  - After the slots come the C@lc row, the O..P summary and the totals at the bottom.
  - Totals are formulas, as in the team's tabs. One change: RPM shows "-" instead of #DIV/0! when there are no miles.
- **Formats.** The new tab is a copy of the newest weekly tab in that spreadsheet. Below row 3 it is cleared and rebuilt, so every row type takes that tab's own formats: colors, the checkbox, and the merged name, truck and total cells. Conditional colors are stretched over the new rows. With no weekly tab to copy, the board adds a plain tab with the same header and rows.
- **Which weeks.** The first run continues after the newest weekly tab already in the spreadsheet (meta `archive_from`), and never before the board's first Gross day. For the copy that is "30-Nov - 06-Dec", written from the board's own Gross of that week.
- **Tabs the board leaves alone.** A week the spreadsheet already has (a tab made by hand) is never written over, and no "(board)" copy is added. The board never changes a tab it did not create. When an admin corrects a past week, the board's own tab for that week is written again.
- **Reading.** Gross history still reads the spreadsheet's weekly tabs, except the tabs the board wrote: those weeks stay the board's own record.
- **The original is safe.** `GROSS_ARCHIVE_WRITE=1` with the original archive's id is refused. The writer stays off, and the startup log says why (`TEAM_ARCHIVE_ORIGINAL` in `config.ts`).

## Gross when a truck moves to another dispatcher mid-week (owner's request, 2026-12-09)

- **Moving a truck.** When Admin or the CEO changes a truck's dispatcher on the Drivers page, a dialog asks for the first day with the new dispatcher. The choice is Monday of this week up to today, and today is the default. The API takes `effective_day` with `dispatcher_id`. Without it the move starts today, and the server refuses another week or a future day (VAL-002).
- **Each day belongs to one group.** The move is saved in SQLite (`truck_moves`: truck, day, from, to). The days before the move stay with the old group and the rest go to the new one. Only that group's dispatcher can enter a day. Any other dispatcher gets PERM-002. Amounts already entered from the move day on move to the new group (`dispatcher_id` is restamped, and the Gross_Daily rows are written again). Top dispatchers therefore count each day for its own group.
- **Gross page.** The truck has a row in each group:
  - In the old group, the days after the move show "N/A, moved to X".
  - In the new group, the earlier days show "Counted under X".
  - A note under the driver says where the truck went or where it came from.
- **What dispatchers see.** A dispatcher sees only their own days of a moved truck. Their row's Plan reach counts their own days only, because the other group's Gross stays hidden. Admin and the CEO see each row's Total, the other group's amount ("+$ other") and a Plan reach for the whole truck. The Gross tab in the sheet shows "Other group" on the days that are not the row's own.
- **Moving the truck again.** A second move in the same week from an earlier or the same day replaces the later moves. Moving the truck back to its first group, starting on the original move day, removes the move.

## Save board (owner's request, 2026-12-09)

- **What it is.** Each row records one load:
  - **Booked Rate**: what the load pays.
  - **Driver's rate**: what the driver gets.
  - **Amount** = Booked − Driver's rate.
  - **Save/Add**: "Saved" when the amount is 0 or more, "Added" when it is less.
  - A **Note**.
  - The columns match the dispatch team's old board.
- **Who sees what.**
  - A dispatcher has a **Save board** page that shows only their own group's rows. They add, edit and delete their rows. Other groups' rows are not shown or sent to them.
  - Admin and the CEO have the same page with every dispatcher in one table, plus a Dispatcher filter. They can add a row for any group (choosing the dispatcher) and edit or delete any row.
  - Updaters, afterhours and view-only accounts have no Save board.
- **Filters.** Load ID, driver name, date from/to, and Saved/Added. The totals (Saved, Added, Net) follow the filters.
- **Rows.** A load ID can be used only once per group, in any letter case. Load ID, driver and booked rate are required. The driver name field suggests the group's active drivers, but any name can be typed, for example a team.
- **The spreadsheet** (`SHEET_SAVE_BOARD_ID`, shared with the service account as Editor):
  - SQLite (`save_entries`) is the source of truth.
  - Each group has its own tab, named after the group (for example "Magnus"). A tab is made on the group's first row, with the header, money and date formats, and green/red Save/Add cells. The empty "Sheet1" is removed.
  - After a change, the group's tab is rewritten from SQLite within 30 s, in the order the rows were entered. This uses the shared write budget, and a failed write is retried. A renamed group's tab is renamed too.
  - The tabs are written by the board, so edit rows in the app, not in the sheet.
  - Without the variable the Save board works in the app only.
- **History.** Every add, edit and delete is an Events row (`entity_type` `save`). A deleted row is kept in SQLite, marked deleted.
- **The old board comes in once (2026-12-10).** Admin and CEO use "Import old board" on the Save board page. The source is the link of the team's old spreadsheet, read through the service account (Viewer access), or its "Save Board" tab downloaded as CSV.
  - "Check" only reports: rows per dispatcher, rows left out and rows brought in with a fix. "Import" writes them to SQLite, and the tabs follow within 30 s.
  - Each row goes to the group whose label is the Dispatcher name, ignoring case. A name can also match one part of a shared label: "Bob" matches "BOB/GEORGE". Rows of an unknown dispatcher are left out and listed.
  - The old tab was typed by hand, so the import keeps every row that has a rate:
    - An empty Dispatcher is taken from the nearest row of the same driver.
    - A date that cannot be read is left empty, and its text is kept in the Note.
    - An empty rate counts as 0.
    - Amount and Save/Add are computed again as Booked − Driver's rate.
  - Empty rows and rows with no rate are left out.
  - Each row keeps a key (`save_entries.import_key`, migration 7), so importing again adds only new rows.
  - The old board repeats some Load IDs in a group, so imported rows may share a Load ID. A row's Load ID is checked for repeats only when it is new or changed. Editing a row with no date asks for one.
- **Rows already in a dispatcher tab come in first (2026-12-10).** The board may be connected to a Save board spreadsheet whose dispatcher tabs already hold rows, for example the old board's rows copied there before the board was connected. The first time the board writes a group's tab, it does three things first:
  - reads that tab's rows into SQLite, with the same keys as the import, so nothing is added twice;
  - takes the tab over;
  - rewrites the tab with those rows first and the rows entered in the app after them.
    This happens once per group. After that the board owns the tab, and edits made in the sheet are overwritten.
    A tab named after a group that has rows but no Save board header stops the sync with an error, so the board never writes over it.

## Load details (2026-12-04)

- **Board and Gross keep separate records.** Board load details live on the current truck row (`trucks_state.row_json`, synchronized to Today via the outbox). Gross records load details for each truck and day (`gross_daily`, synchronized to `Gross_Daily`). Both use the same Glass form and server validation. Editing one record leaves the other as entered.
- **Load entry.** A new or changed Load ID requires a Trailer ID. Both IDs are text, so leading zeros survive. New deadhead entries must be positive whole numbers. Loaded miles require a positive deadhead when the mileage is edited. Historical values are retained. A new or changed Board load entered in the form starts with empty trailer, mileage and dates.
- **Dates.** Pickup and delivery are stored as ISO calendar dates. Delivery on or after pickup is valid. An interval above seven days is saved and shown in red. The form announces the warning, the saved record keeps the indicator and the Today and Yesterday date cells get the corresponding Sheet format.
- **Storage upgrade.** Layout `today-v3` appends the five fields in S–W on Today and Yesterday. The original A–R layout and hidden O–R identifiers stay in place. SQLite migration 4 adds the same five fields to Gross. `Gross_Daily` gets their headers on the first Gross write or when `setup-sheets` runs. Old Gross miles remain a total until a split is entered. The weekly Gross and archive template use total miles for RPM.
