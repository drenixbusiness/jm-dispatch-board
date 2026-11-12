# Load test results

Run: 2026-11-12T14:28:58.019Z on win32/x64, Node v24.16.0, server bundle (dist, --max-old-space-size=256) on the fake Sheets, 20s.
10 concurrent connections (5 board readers + 5 status writers), 58 trucks.

| Request                     | Requests | p50 ms | p97.5 ms | p99 ms | non-2xx |
| --------------------------- | -------- | ------ | -------- | ------ | ------- |
| GET /api/board              | 5578     | 17     | 29       | 32     | 0       |
| PATCH /api/trucks/:id/state | 5543     | 16     | 29       | 32     | 0       |

Server RSS (max sampled): 237 MB. Outbox pending at end: 3546 (the writer drains up to 200 events per flush every 2 s, within 30 writes/min; the backlog empties after the run).

Targets: board read p95 < 100 ms, status update p95 < 150 ms, RSS < 350 MB.
(autocannon reports p97.5, used here as a stricter stand-in for p95.)

**All targets met.**
