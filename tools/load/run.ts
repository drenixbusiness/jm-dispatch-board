/**
 * Load test (npm run test:load): the server on the fake Sheets, 10 concurrent users,
 * 58 trucks (55 + upcoming), board reads and status updates running at the same time.
 * Reports p50/p95 latency and server RSS; fails if a target is missed.
 * Targets (local): board read p95 < 100 ms, status update p95 < 150 ms, RSS < 350 MB.
 */
import autocannon from 'autocannon';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { STATUSES } from '@jm/shared';

const PORT = 3300;
const BASE = `http://localhost:${PORT}`;
const ORIGIN = BASE;
const PW = 'JmBoard-test-2026';
const DURATION = Number(process.env.LOAD_SECONDS ?? 20);

async function waitHealth(): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok && ((await r.json()) as { last_read_at?: string }).last_read_at) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not start');
}

async function login(username: string): Promise<{ cookie: string; csrf: string }> {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ username, password: PW }),
  });
  if (!r.ok) throw new Error(`login ${username}: ${r.status}`);
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0] as string;
  return { cookie, csrf: ((await r.json()) as { csrf: string }).csrf };
}

function pct(r: autocannon.Result) {
  return {
    p50: r.latency.p50,
    p95: (r.latency as unknown as Record<string, number>).p97_5 ?? r.latency.p99,
    p99: r.latency.p99,
  };
}

async function main() {
  const server = spawn(process.execPath, ['tools/dev/fake-server.mjs', String(PORT)], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, JM_MUTATING_PER_MINUTE: '100000', JM_DIST: '1' },
  });
  try {
    await waitHealth();
    const sessions = await Promise.all(['admin', 'ceo', 'avazbek', 'admin'].map(login));
    const board = (await (
      await fetch(`${BASE}/api/board`, { headers: { cookie: sessions[0]?.cookie ?? '' } })
    ).json()) as { trucks: { truck_id: string; version: number }[] };
    const versions = new Map(board.trucks.map((t) => [t.truck_id, t.version]));
    const ids = board.trucks.map((t) => t.truck_id);
    const codes = STATUSES.filter((s) => s.code !== 'UPCOMING').map((s) => s.code);
    let n = 0;

    const reads = autocannon({
      url: `${BASE}/api/board`,
      connections: 5,
      duration: DURATION,
      headers: { cookie: sessions[0]?.cookie ?? '' },
    });
    const writes = autocannon({
      url: BASE,
      connections: 5,
      duration: DURATION,
      requests: [
        {
          method: 'PATCH',
          setupRequest: (req: Record<string, unknown>, context: Record<string, unknown>) => {
            // Round-robin over all trucks: with only 5 requests in flight, two never hit the
            // same truck at once, so the tracked versions stay correct (no VER-001).
            const k = n++;
            const id = ids[k % ids.length] as string;
            context.truck = id;
            const s = sessions[k % sessions.length] as { cookie: string; csrf: string };
            return {
              ...req,
              path: `/api/trucks/${id}/state`,
              headers: {
                'content-type': 'application/json',
                cookie: s.cookie,
                'x-csrf': s.csrf,
                origin: ORIGIN,
              },
              body: JSON.stringify({
                request_id: crypto.randomUUID(),
                expected_version: versions.get(id) ?? 0,
                // Every request is a real change: each round moves the status on.
                changes: { status: codes[(Math.floor(k / ids.length) + k) % codes.length] },
              }),
            };
          },
          onResponse: (status: number, body: string, context: Record<string, unknown>) => {
            try {
              const j = JSON.parse(body) as {
                row?: { version: number };
                error?: { current?: { version: number } };
              };
              const v = j.row?.version ?? j.error?.current?.version;
              if (v !== undefined) versions.set(context.truck as string, v);
            } catch {
              // ignore
            }
          },
        },
      ],
    } as unknown as autocannon.Options);

    // Sample RSS during the run.
    let maxRss = 0;
    const sampler = setInterval(async () => {
      try {
        const h = (await (await fetch(`${BASE}/health`)).json()) as { rss_mb: number };
        maxRss = Math.max(maxRss, h.rss_mb);
      } catch {
        // ignore
      }
    }, 1000);
    const [r, w] = await Promise.all([reads, writes]);
    clearInterval(sampler);
    const health = (await (await fetch(`${BASE}/health`)).json()) as {
      rss_mb: number;
      outbox_pending: number;
    };
    maxRss = Math.max(maxRss, health.rss_mb);

    const rp = pct(r);
    const wp = pct(w);
    const non2xx = { reads: r.non2xx, writes: w.non2xx };
    const lines = [
      `# Load test results`,
      ``,
      `Run: ${new Date().toISOString()} on ${process.platform}/${process.arch}, Node ${process.version}, server bundle (dist, --max-old-space-size=256) on the fake Sheets, ${DURATION}s.`,
      `10 concurrent connections (5 board readers + 5 status writers), ${ids.length} trucks.`,
      ``,
      `| Request | Requests | p50 ms | p97.5 ms | p99 ms | non-2xx |`,
      `|---|---|---|---|---|---|`,
      `| GET /api/board | ${r.requests.total} | ${rp.p50} | ${rp.p95} | ${rp.p99} | ${non2xx.reads} |`,
      `| PATCH /api/trucks/:id/state | ${w.requests.total} | ${wp.p50} | ${wp.p95} | ${wp.p99} | ${non2xx.writes} |`,
      ``,
      `Server RSS (max sampled): ${maxRss} MB. Outbox pending at end: ${health.outbox_pending} (the writer drains up to 200 events per flush every 2 s, within 30 writes/min; the backlog empties after the run).`,
      ``,
      `Targets: board read p95 < 100 ms, status update p95 < 150 ms, RSS < 350 MB.`,
      `(autocannon reports p97.5, used here as a stricter stand-in for p95.)`,
    ];
    const ok = rp.p95 < 100 && wp.p95 < 150 && maxRss < 350 && w.requests.total > 0;
    lines.push('', ok ? '**All targets met.**' : '**A target was missed.**');
    writeFileSync('docs/LOAD-RESULTS.md', lines.join('\n') + '\n');
    console.log(lines.join('\n'));
    if (!ok) process.exitCode = 1;
  } finally {
    server.kill('SIGTERM');
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
