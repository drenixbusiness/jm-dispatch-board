# JM Board runbook

For the owner and whoever looks after the server. English, with Uzbek notes (🇺🇿).

Server layout:

| What                         | Where                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Running release              | `/opt/jm-board/current` (symlink to `/opt/jm-board/releases/<timestamp>`)                                   |
| Configuration                | `/etc/jm-board/env` (mode 640), service account key `/etc/jm-board/sa.json` (mode 600, owner jm-board)      |
| Data (SQLite, logs, backups) | `/var/lib/jm-board/` (`jm-board.db`, `logs/`, `backups/`)                                                   |
| Service                      | `systemctl status jm-board` · watchdog timer `jm-board-health.timer` · backup timer `jm-board-backup.timer` |
| Web server                   | Caddy, `/etc/caddy/Caddyfile`, access log `/var/log/caddy/jm-board.log`                                     |

## 1. Is it working?

```bash
curl -s http://127.0.0.1:3000/health
```

`mode` (NORMAL / DEGRADED / SHEET), `last_read_at`, `last_write_at`, `outbox_pending`, `rss_mb`.
`outbox_pending` that keeps growing while `mode` is NORMAL means Google is refusing writes: look at the logs.

🇺🇿 _`/health` javob bermasa: `systemctl status jm-board` va `journalctl -u jm-board -n 100`. Watchdog 3 marta javob bo'lmasa xizmatni o'zi qayta ishga tushiradi._

## 2. Logs

- Full logs (primary): `/var/lib/jm-board/logs/jm-board.*.log`, one JSON line per event, rotated daily or at 20 MB, 14 files kept.
- Service start/crash messages: `journalctl -u jm-board`.
- WARN/ERROR, startup/shutdown and mode changes are also copied to the **Logs Google Sheet**, tab `Logs_YYYY-MM`, with Central and Tashkent time and an Uzbek explanation.
- Admin screen → _Sync and logs_ shows the last lines.

Every line has `request_id`, `actor`, `action`, and `code` when there is an error. The `uz` field is the Uzbek explanation; `code_uz` explains the code.

```bash
# Last errors and warnings, readable
sudo tail -n 2000 /var/lib/jm-board/logs/jm-board.*.log | grep -E '"level":(40|50)' | jq -r '[.time, .code, .action, .actor, .uz] | @tsv'
# Everything about one request (the "Reference" shown to a user on a 500 error)
sudo grep -h 'REQUEST_ID_HERE' /var/lib/jm-board/logs/jm-board.*.log | jq .
```

🇺🇿 _Foydalanuvchi "Something went wrong. Reference: …" ko'rsa, o'sha reference (request_id) bo'yicha logni qidiring. Loglarda parol, hash, cookie va kalitlar hech qachon yozilmaydi._

### What the codes mean (most common)

| Code     | Meaning                                       | What to do                                                                                                  |
| -------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| SYNC-001 | Changes waiting more than 60 s                | Usually quota (SYNC-003) or Google slow; it catches up by itself.                                           |
| SYNC-002 | Google Sheets unavailable → DEGRADED          | Board keeps working, changes are queued. Check internet / Google status / key file. Recovers automatically. |
| SYNC-003 | 429 or 5xx, retrying with backoff             | Nothing, unless it repeats for many minutes.                                                                |
| SYNC-004 | One change could not be written (quarantined) | Admin → Sync and logs → _Quarantined events_. Fix the cell by hand in the Sheet if needed.                  |
| SYNC-005 | A manual edit in Today was accepted           | Normal in SHEET mode. In NORMAL mode it means someone typed in the Sheet.                                   |
| SYNC-006 | Sheet and a board change collided; Sheet won  | Tell the user whose change was dropped.                                                                     |
| SYNC-007 | Invalid row in the Sheet ignored              | Fix the row (unknown status, duplicate/unknown truck_id).                                                   |
| SYNC-008 | Rows moved in Today; corrected                | Someone inserted/sorted rows by hand. Harmless.                                                             |
| SYS-002  | SQLite/disk error                             | Check disk space (`df -h`), permissions of `/var/lib/jm-board`.                                             |
| SYS-003  | Yesterday snapshot taken late                 | The server was down at midnight Central. Yesterday shows the state at startup.                              |

🇺🇿 _Kodlarning to'liq ro'yxati va o'zbekcha izohi: `packages/shared/src/errors.ts`._

## 3. SHEET mode (the team works in the Google Sheet)

Use it when the board cannot be used (server problem, release, emergency).

- **From the board:** Admin → _Mode_ → _Switch to SHEET mode_. Back: _Back to NORMAL_.
- **From the server** (also works if the board UI is broken):
  ```bash
  cd /opt/jm-board/current
  sudo -u jm-board bash -c 'set -a; . /etc/jm-board/env; set +a; node apps/server/dist/tools/sheet-mode.js on'   # or: off
  ```
- **By hand** (if even the server is down): in the Board spreadsheet, tab _Settings_ (hidden, owner only), set `mode` to `SHEET`. The board reads it at the next start.

In SHEET mode people may edit only Status, Load, ETA, Origin, Destination, Total, Notes in _Today_. The board is read-only, keeps reading the Sheet every 60 s and records each manual edit (source=SHEET). Back to NORMAL: the board first reads the Sheet, then writes again. Nothing typed in the Sheet is overwritten.

🇺🇿 _SHEET rejimida jamoa Today varag'ida faqat ishchi ustunlarni o'zgartiradi. NORMAL ga qaytganda board avval Sheetni o'qiydi, keyin yozadi — qo'lda kiritilgan hech narsa o'chib ketmaydi._

## 4. Restore from a backup

Backups: `/var/lib/jm-board/backups/jm-board-YYYY-MM-DD.db` (daily 03:30, 14 days).

```bash
sudo systemctl stop jm-board
sudo -u jm-board cp /var/lib/jm-board/jm-board.db /var/lib/jm-board/jm-board.db.broken
sudo -u jm-board rm -f /var/lib/jm-board/jm-board.db-wal /var/lib/jm-board/jm-board.db-shm
sudo -u jm-board cp /var/lib/jm-board/backups/jm-board-2026-11-10.db /var/lib/jm-board/jm-board.db
sudo systemctl start jm-board
```

**If there is no usable backup:** stop the service, move `jm-board.db` away, start again. The board rebuilds its state from the Google Sheet (the Sheet is the full truth). Lost: sessions (everyone signs in again), unacknowledged alerts, and changes that were still in the outbox and never reached the Sheet.

🇺🇿 _SQLite yo'qolsa ham ma'lumot Sheetda bor: board ishga tushganda hammasini Sheetdan qayta quradi._

## 5. Release and roll back

From the development machine:

```bash
deploy/release.sh deploy@your-server
```

It builds, runs the checks, uploads, installs production dependencies on the server (native modules are built there), switches `current`, restarts, and rolls back automatically if `/health` fails within 30 s.

Manual rollback on the server:

```bash
sudo /opt/jm-board/current/deploy/rollback.sh
```

🇺🇿 _Yangi versiya ishlamasa, release.sh avtomatik oldingi versiyaga qaytaradi. Qo'lda: rollback.sh._

## 6. Users

- Create, disable, reset password: Admin → _Users_. The temporary password is shown once; the user must change it at first sign-in.
- First admin (or lost admin access), on the server:
  ```bash
  cd /opt/jm-board/current
  sudo -u jm-board bash -c 'set -a; . /etc/jm-board/env; set +a; node apps/server/dist/tools/create-admin.js --username owner'
  ```
  The password is typed in the terminal, never on the command line.

## 7. Day change, Yesterday, Events tabs

- At 00:00 Central the board copies Today to _Snapshots_ and renders _Yesterday_.
- At the first day of a month, _Events_ is renamed `Events_YYYY-MM` and a new _Events_ starts.
- Times in the Sheet are ISO dates; the board shows MM/DD/YYYY and "3:45 PM CT".

## 8. Google quota

The board makes at most 30 write calls per minute (Google allows 60), shared by the writer, logs, snapshots and rebuilds. One write call carries up to 200 changes.

## 9. Weekly Gross archive

- Every Monday 00:00 Central the board writes last week's Gross to a new tab `MM.DD.YYYY - MM.DD.YYYY` in the history spreadsheet (`SHEET_GROSS_ARCHIVE_ID` in `/etc/jm-board/env`; share that file with the service account as **Editor**). Without the variable the archive is off.
- After that, dispatchers can no longer change the closed week (PERM-005). An admin or the CEO can; the archive tab of that week is written again within a minute.
- Admin → _Metrics_ → _Gross archive_ shows the last archived week. A failed write is retried automatically and logged as SYNC-003 (`gross.archive`).
- The board never edits tabs it did not create. If someone made a tab with the same name by hand, the board writes `<name> (board)`.

🇺🇿 _Har dushanba 00:00 (Central) o'tgan haftaning Gross ma'lumoti tarix fayliga yangi varaq bo'lib yoziladi. Shundan keyin dispetcher o'tgan haftani o'zgartira olmaydi; admin yoki CEO o'zgartirsa, arxiv varag'i qayta yoziladi._

## 10. Roles, view-only and blocked accounts

| Code     | Meaning                                                     | What to do                                                   |
| -------- | ----------------------------------------------------------- | ------------------------------------------------------------ |
| PERM-004 | The account is view-only (restricted)                       | Admin → Users → Edit → untick "View-only" if it should edit. |
| PERM-005 | A dispatcher tried to change a closed (archived) Gross week | An admin or the CEO makes the correction.                    |

- **Block** = cannot sign in (sessions end at once). **View-only** = can sign in and look. **Delete** = the row is removed from the Users sheet; prefer Block.
- Updaters change Status, ETA and Notes only, and only for the groups ticked on their account.

## 11. Metrics

Admin → _Metrics_ (admin role): server mode and sync, memory against the 450 MB limit, requests per minute, latency (p50/p95/p99, per route), 4xx/5xx and error codes, Google Sheets calls and their latency, the write budget, users online, live streams, event loop delay, database size. Counters reset when the server restarts; details stay in the logs (section 2).
