# Data contract (authoritative)

Copy of section 6 of the build brief, **with the owner's changes of 2026-11-12** (Gross per dispatcher, weekly archive, updater groups, view-only accounts, CEO/admin pages). Implementation notes and choices are in `DECISIONS.md`.

## 6.1 General rules

- Key of a truck row is `truck_id` (T001, T002, ...), immutable. `unit` is NOT unique (01, 04, 7748, 1212 repeat in the real data).
- Money: number, USD, 2 decimals; empty or "-" means null. Phone: digits only stored, shown as (XXX) XXX-XXXX. Text: trim, collapse repeated spaces, length limits, written to Sheets with RAW input (never as formulas). Unit: remove leading `#` and spaces.
- ETA: free text is always stored as `eta_raw`. Try to parse (examples: `06 5 PM eta`, `del1 06 9 AM`, `sunday 11 PM`, `06 till 4:30 PM (3,5 hrs)`) into `eta_utc` and `eta_stop` (del1, pu1, last del); if it cannot be parsed, keep only `eta_raw` and return the non-error warning WARN-001. Never reject an ETA.
- `version` is an integer per Today row, +1 on every change.
- Week for Gross is Monday to Sunday in Central time.

## 6.2 Board spreadsheet tabs (SHEET_BOARD_ID)

Visible: `Today`, `Yesterday`, `Gross`, `validation`. Technical: `Trucks`, `Drivers`, `Dispatchers`, `Shifts`, `Statuses`, `Settings`, `Events` (+ monthly `Events_YYYY-MM` rotation), `Snapshots`, `Gross_Daily`.

**Today** (keeps the old layout): top block (company name, MC, USDOT, emails, phones, address from Settings; Date in Central; counters), column header row, then dispatcher groups (each preceded by a row `Main Disp: X   Main Upd: Y   Afterhours: Z` built from Dispatchers and Shifts), then the section `UPCOMING`. Columns:

| Col        | Name           | Notes                                                                  |
| ---------- | -------------- | ---------------------------------------------------------------------- |
| A          | Teal strip     | no values                                                              |
| B          | Driver         | team drivers joined with " & "                                         |
| C          | Unit           | text                                                                   |
| D          | EQ             | text                                                                   |
| E          | Phone Number   |                                                                        |
| F          | Status         | dropdown from Statuses, colored                                        |
| G          | Load           | Load ID as text, max 60                                                |
| H          | ETA            | text, max 80                                                           |
| I          | Origin         | max 80                                                                 |
| J          | Destination    | max 80                                                                 |
| K          | Total          | USD or empty                                                           |
| L          | Plan Reach     | computed: Total minus Settings.plan_reach (8000); empty if Total empty |
| M          | Notes          | max 200                                                                |
| N          | Dispatch       | dispatcher sort number 1-7                                             |
| O (hidden) | truck_id       | immutable key                                                          |
| P (hidden) | version        |                                                                        |
| Q (hidden) | updated_by     | username or `sheet`                                                    |
| R (hidden) | updated_at_utc | ISO                                                                    |
| S          | Trailer ID     | text, max 60, required for a new or changed Load ID                    |
| T          | Deadhead Miles | positive whole number for new entries                                  |
| U          | Loaded Miles   | whole number, requires positive Deadhead Miles when edited             |
| V          | LOT PU date    | ISO calendar date (YYYY-MM-DD)                                         |
| W          | LOT Del date   | ISO calendar date, on or after pickup                                  |

Header counters are **formulas** over column F. Rows with status `UPCOMING` belong to the UPCOMING section. A truck row's group is decided by `dispatcher_id`. When the two load dates are more than seven calendar days apart, the Trailer ID turns red. The web app also shows a warning and accepts the load details.

**Yesterday**: same columns A–W, read-only, rendered from the last snapshot. **Snapshots**: `snap_day, truck_id, status, row_json, taken_late`, append-only.

**Gross**: weekly view. Per dispatcher group, per truck 3 rows: amount, total miles or day status, load ref; columns Driver Name, Truck #, Mon-Sun, Total, Plan Reach; right side statistics block (Avg active trks, Total miles, Gross per active trks, RPM, No loads, home, Shop, Stuck, Load issue, Enroute, Vacation, Rest). Written by the board from `Gross_Daily`; never show #DIV/0! or #REF! (leave empty). Not editable by hand in SHEET mode. `Gross_Daily` stores the load details in K–O (`trailer_id`, `deadhead_miles`, `loaded_miles`, `pickup_date`, `delivery_date`). Total miles sum the mileage split when it exists, or retain the recorded total for older entries.

**validation**: generated lists (statuses, dispatchers, months). Not edited by hand.

Technical tabs (first row is the header, snake_case):

| Tab         | Columns                                                                                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trucks      | truck_id, unit, eq, dispatcher_id, sort_order, active                                                                                                                                                                                                                     |
| Drivers     | driver_id, name, phone, truck_id, active                                                                                                                                                                                                                                  |
| Dispatchers | dispatcher_id, name, label, sort_order, shift_id                                                                                                                                                                                                                          |
| Shifts      | shift_id, name, team (dispatch/update/afterhours), members, start_local, end_local, days                                                                                                                                                                                  |
| Statuses    | code, hotkey, color_name, group, sort_order, active                                                                                                                                                                                                                       |
| Settings    | setting_key, setting_value, updated_by, updated_at (keys: mode, plan_reach, tz, company_name, mc, usdot, emails, phones, address)                                                                                                                                         |
| Events      | event_id, request_id, at_utc, at_central, changed_by, entity_type, entity_id, field_name, old_value, new_value, source (BOARD/SHEET/SYSTEM), version                                                                                                                      |
| Gross_Daily | work_day, truck_id, amount, miles, day_status, load_ref, updated_by, updated_at, dispatcher_id, driver (key: work_day+truck_id; day_status: ENROUTE, HOME, SHOP, REST, VACATION, STUCK, NO_LOAD, LOAD_ISSUE; dispatcher_id and driver are those of the time of the entry) |

Seed values: Dispatchers: MAGNUS(1), FRANK(2), THEO(3), BOB/GEORGE(4), JOHN(5), DAVE(6), SHAWN(7). Shifts: Update team = DAVE/Oqiljon, Afterhours team = Avazbek/Nodirbek/Saidakbar (times filled later by Admin). Settings: mode=NORMAL, plan_reach=8000, tz=America/Chicago, company data from the old Today header (Joshua Meuzelaar LLC, MC 1031523, USDOT 3268702, emails operations@jdmcofreight.com and jdmcofreightllc@gmail.com, phones (630) 270-6419 and (331) 264-5850, address 21W311 AHLSTRAND RD LOMBARD, IL 60148).

## 6.3 Statuses (all 17 are used)

| #   | code          | hotkey | group   |
| --- | ------------- | ------ | ------- |
| 1   | RE-UPDATE     | a      | ROLLING |
| 2   | LOAD ISSUE    | b      | ROLLING |
| 3   | RESERVED      | c      | ROLLING |
| 4   | READY         | d      | READY   |
| 5   | HOLD FOR LOAD | e      | READY   |
| 6   | COVERED       | f      | ROLLING |
| 7   | DISPATCHED    | g      | ROLLING |
| 8   | AT THE PU     | h      | ROLLING |
| 9   | ENROUTE       | i      | ROLLING |
| 10  | AT THE DEL    | j      | ROLLING |
| 11  | NO ANSWER     | k      | ROLLING |
| 12  | STOP          | l      | ROLLING |
| 13  | REST          | m      | REST    |
| 14  | TRUCK ISSUE   | n      | OFF     |
| 15  | SHOP          | o      | OFF     |
| 16  | HOME          | q      | OFF     |
| 17  | UPCOMING      | y      | NONE    |

Colors: `design/status-colors.json` (light variant for the Sheet's conditional formatting, both variants in the UI).

Counters: Ready = status READY; Reserved; Dispatched; Enroute; Shop; Reupdate = RE-UPDATE; Home; **Active = group READY or ROLLING**; Total = all trucks except UPCOMING. With the real data of 6 Nov 2026: Ready 3, Reserved 3, Dispatched 6, Enroute 17, Shop 5, Reupdate 0, Home 17, Active 31, Total 55.

## 6.4 Users file (SHEET_USERS_ID, tab `Users`)

`user_id, username (unique, lowercase, 3-32), display_name, password_hash (argon2id only), role (dispatch|update|afterhours|admin|ceo), dispatcher_id (only for dispatch), active, must_change_password, created_at, updated_at, dispatcher_ids (only for update: comma-separated groups the updater looks after), read_only (view-only account)`. The last two columns were added later; `setup-sheets` appends them to an existing header. Loaded into memory at startup and every 60 s: login never calls Sheets. Admin/CEO create users in the board: a temporary password is shown once, only the hash is written, `must_change_password=true`. Last login time and sessions live in SQLite. Password rule: at least 10 characters.

## 6.5 Logs file (SHEET_LOGS_ID)

Full logs are local files (primary). The uploader appends only WARN/ERROR, startup/shutdown and mode changes to monthly tabs `Logs_YYYY-MM` with columns: `at_central, at_tashkent, level, code, actor, action, request_id, message, detail`. `message` is a clear Uzbek explanation of what went wrong and after which action. Never log passwords, hashes, cookies or keys. The uploader respects the write budget and buffers when Google is down.

## 6.6 Permissions (enforced on the server for every request)

| Action                                                        | dispatch                         | update               | afterhours | admin               | ceo                 |
| ------------------------------------------------------------- | -------------------------------- | -------------------- | ---------- | ------------------- | ------------------- |
| View Board, Yesterday                                         | yes                              | yes                  | yes        | yes                 | yes                 |
| View or set Upcoming                                          | no                               | no                   | no         | yes                 | yes                 |
| Edit Status, ETA, Notes                                       | own group only                   | assigned groups only | all        | all                 | all                 |
| Edit Load, Origin, Destination, Total                         | own group only                   | no                   | all        | all                 | all                 |
| Edit Driver, Unit, EQ, Phone                                  | no                               | no                   | no         | yes                 | yes                 |
| Move truck to another dispatcher; add/archive truck or driver | no                               | no                   | no         | yes                 | yes                 |
| Edit Yesterday                                                | nobody                           | nobody               | nobody     | nobody              | nobody              |
| View Gross (all groups)                                       | yes                              | yes                  | yes        | yes                 | yes                 |
| Edit Gross (amount, miles, day status, load number)           | own group's trucks, current week | no                   | no         | any truck, any week | any truck, any week |
| Dashboard, Gross history, Drivers page                        | no                               | no                   | no         | yes                 | yes                 |
| Reference data (dispatchers, shifts, statuses, settings)      | no                               | no                   | no         | yes                 | yes                 |
| Users: create, edit, restrict, block, reset password, delete  | no                               | no                   | no         | yes                 | yes                 |
| Switch mode NORMAL/SHEET                                      | no                               | no                   | no         | yes                 | yes                 |
| System alerts, Sync diagnostics, Events and Logs              | no                               | no                   | no         | yes                 | no                  |
| Metrics (requests, latency, errors, Sheets calls)             | no                               | no                   | no         | yes                 | no                  |

A dispatcher belongs to exactly one dispatcher group. An updater looks after the assigned groups (`dispatcher_ids`). The Upcoming section includes rows marked `UPCOMING` and rows without a recognized dispatcher. Only Admin and CEO receive those rows on Board, Yesterday and live updates. A view-only (`read_only`) account of any role cannot change working fields (PERM-004).

## 6.6b Weekly Gross archive (SHEET_GROSS_ARCHIVE_ID)

The owner's existing spreadsheet with all past Gross weeks. Every Monday 00:00 Central the board adds a tab `MM.DD.YYYY - MM.DD.YYYY` (the finished Monday - Sunday) with the same layout as the Gross tab, and from then on a dispatcher can no longer change that week (PERM-005). The board never changes tabs it did not create. Optional: without the variable the archive is off.

## 6.7 Error codes

`packages/shared/src/errors.ts` defines API codes, user-facing text, and Uzbek log text. Admin sees diagnostic codes, system alerts and request references. Other roles see plain language for actions they need to take, including signing in again, retrying a failed save, or waiting for editing to resume. System alerts persist in SQLite until acknowledged by Admin.
