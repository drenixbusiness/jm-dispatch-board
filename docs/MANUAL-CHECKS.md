# Manual checks for the owner (M8)

Everything below needs the **real** Google Sheets and cannot be covered by the automated tests (they use an in-memory fake). Do them in this order, on the server, after `deploy/install.sh` and the first `deploy/release.sh`. Tick each box.

Shortcut used below (run tools as the service user with the server's configuration):

```bash
cd /opt/jm-board/current
jm() { sudo -u jm-board bash -c "set -a; . /etc/jm-board/env; set +a; node apps/server/dist/tools/$1.js ${*:2}"; }
```

## Before you start

- [ ] `/etc/jm-board/env` has `SHEET_GROSS_ARCHIVE_ID` (the existing Gross history spreadsheet, shared with the service account as Editor) and the three sheet IDs, `ADMIN_EMAIL`, `APP_ORIGIN=https://dispatch.joshua-llc.com`, `DATA_DIR=/var/lib/jm-board`, `NODE_ENV=production`.
- [ ] `/etc/jm-board/sa.json` exists, `chmod 600`, owner `jm-board`. The service account `jm-board-sync@jm-board-514018.iam.gserviceaccount.com` is **Editor** on all three spreadsheets.
- [ ] Add the missing source files to the repo: `docs/original-sheet.txt` and `design/` (see REPORT.md). Run `npm test` again: the real 6 Nov counter test runs automatically once the export is there.

## 1. Board spreadsheet structure

- [ ] `jm setup-sheets --dry-run` → read the plan: it lists the tabs to add and the protections. Nothing is written.
- [ ] `jm setup-sheets` → open the Board spreadsheet:
  - [ ] Tabs in order: Today, Yesterday, Gross, validation, then the technical tabs (hidden, gray).
  - [ ] Statuses has 17 rows, Dispatchers 7 (MAGNUS … SHAWN), Shifts 2, Settings has mode=NORMAL and plan_reach=8000 and the company data.
  - [ ] Today: columns A, P, Q, R hidden; header row 4; Status column has a dropdown; colors per status.
- [ ] Run `jm setup-sheets` a second time: no new tabs, no duplicated colors or protections, data unchanged.
- [ ] Users spreadsheet has the `Users` tab with its header; Logs spreadsheet has `Logs_YYYY-MM`.

## 2. Trucks and drivers

- [ ] Copy `docs/original-sheet.txt` to the server (e.g. `/tmp/original-sheet.txt`).
- [ ] `jm migrate --dry-run --file /tmp/original-sheet.txt` → check the report: number of trucks (55 + upcoming), team trucks, per-dispatcher counts, **the old status counters should read Ready 3, Reserved 3, Dispatched 6, Enroute 17, Shop 5, Reupdate 0, Home 17, Active 31, Total 55**, and the list of rows it could not map.
- [ ] If the counts are wrong, the export format differs from what the parser expects: stop and report (do not write).
- [ ] `jm migrate --file /tmp/original-sheet.txt` → Trucks and Drivers filled; Today still empty.

## 3. First start

- [ ] `jm create-admin --username <you>` (password typed in the terminal).
- [ ] `sudo systemctl start jm-board jm-board-health.timer jm-board-backup.timer`
- [ ] `curl -s http://127.0.0.1:3000/health` → `mode: NORMAL`, `last_read_at` set.
- [ ] Within a minute Today is filled: top block with company data and today's date (Central), counters, a `Main Disp: … Main Upd: … Afterhours: …` row per dispatcher, the UPCOMING section.
- [ ] **Counter formulas** in row 3 show numbers (not errors). The `Active` formula uses `FILTER` on the Statuses tab: check it shows the same number as the board.
- [ ] Logs spreadsheet: a startup line in Uzbek with Central and Tashkent time.

## 4. Board → Sheet

- [ ] Open https://dispatch.joshua-llc.com, sign in. Browser shows a valid certificate; no console errors.
- [ ] Change a status with a hotkey. **The Sheet shows it within ~4 s**, the Events tab gets a row (source BOARD), hidden P/Q/R updated.
- [ ] Type `=HYPERLINK("http://example.com","x")` into Notes on the board → in the Sheet it is plain text, not a link.
- [ ] Total `1100` → the Sheet shows `$1,100.00`, Plan Reach `-$6,900.00`.

## 5. Sheet → Board (manual edit)

- [ ] In the Sheet, change a Load cell in Today by hand (accept the protection warning). Within 60 s the board shows it with the remote-change flash; Events gets a row with source SHEET.
- [ ] Insert an empty row in the middle of Today by hand, then change a status on the board for a truck below it → the right row is updated (the board re-reads column A before writing).

## 6. SHEET mode

- [ ] `jm sheet-mode on` → within 60 s every board shows the SHEET banner, editing is disabled.
- [ ] **Protections:** as a non-owner editor (or in a second Google account with edit access, if you have one), check that Status/Load/ETA/Origin/Destination/Total/Notes can be edited **without** a warning, and that Driver, Unit, EQ, Phone, Plan Reach, Dispatch, the hidden columns and the top rows are **blocked**.
- [ ] Edit a few working cells in the Sheet → they appear on the board.
- [ ] `jm sheet-mode off` → the board reads first (your edits stay), then editing works again; the warning protection on the working columns is back.
- [ ] Same switch from Admin → Mode works.

## 7. Restart with the server stopped

- [ ] `sudo systemctl stop jm-board`. Edit two cells in Today by hand (leave Settings.mode at NORMAL).
- [ ] `sudo systemctl start jm-board` → the board shows your edits; nothing you typed is overwritten.
- [ ] Stop over midnight Central (or simulate by stopping before 00:00 CT and starting after): the Yesterday tab is rendered and an alert "Yesterday's snapshot was taken late" (SYS-003) appears.

## 8. Logs sheet

- [ ] Sign in with a wrong password once → within ~30 s the Logs tab gets an AUTH-001 line in Uzbek (`... amaldan keyin ...`), no password in it.
- [ ] Shutdown (`systemctl restart jm-board`) writes a shutdown and a startup line.

## 9. Protections overall (can only be checked on the real Sheet)

- [ ] Yesterday, validation, Gross and every technical tab: blocked for everyone except the service account and the owner.
- [ ] Staff have no access to the spreadsheets at all (sharing settings: only the service account and the owner email).

## 10. Gross per dispatcher, archive, CEO and admin pages

- [ ] `jm setup-sheets` prints `Gross archive: reachable` and, on an existing install, `header extended` for Users and Gross_Daily.
- [ ] A dispatcher opens Gross: only their own group has input fields; other groups are visible but locked.
- [ ] An updater (with groups ticked in Admin → Users) can change Status, ETA, Notes of those groups only; Gross is view only.
- [ ] A view-only account sees everything and every change is refused (PERM-004).
- [ ] After the first Monday 00:00 CT: the history spreadsheet has a new first tab `MM.DD.YYYY - MM.DD.YYYY` with last week; the old tabs are untouched. The dispatcher can no longer change that week (PERM-005).
- [ ] An admin changes a value in last week: within a minute the archive tab shows it.
- [ ] CEO signs in and lands on the Dashboard; the numbers match the Gross page (week, month, plan counts). Gross history filters and CSV work. Drivers page: add a driver on a new truck for a dispatcher; it appears on the board as RE-UPDATE.
- [ ] Admin → Metrics shows NORMAL, synced, memory under 450 MB.

## 11. Backups and rollback

- [ ] `sudo systemctl start jm-board-backup.service` → a file in `/var/lib/jm-board/backups/`.
- [ ] Do a second release, then `sudo /opt/jm-board/current/deploy/rollback.sh` → the previous release runs and `/health` answers.
