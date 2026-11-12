/**
 * In-process metrics for the Admin "Metrics" page: HTTP requests (count, errors, latency per
 * route and per minute), error codes, Google Sheets calls (count, failures, latency) and the
 * event loop delay. Memory-bounded: latencies are kept as fixed-size samples, minutes as a
 * 60-entry ring. Nothing here is persisted; a restart starts from zero.
 */
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import type { SheetsClient } from '../sheets/client.js';

const SAMPLE = 512;

/** Fixed-size reservoir of samples (uniform over everything seen). */
class Reservoir {
  private readonly buf: number[] = [];
  private seen = 0;
  max = 0;
  constructor(private readonly size = SAMPLE) {}
  add(v: number): void {
    this.seen++;
    if (v > this.max) this.max = v;
    if (this.buf.length < this.size) this.buf.push(v);
    else {
      const i = Math.floor(Math.random() * this.seen);
      if (i < this.size) this.buf[i] = v;
    }
  }
  pct(p: number): number {
    if (this.buf.length === 0) return 0;
    const s = [...this.buf].sort((a, b) => a - b);
    const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
    return Math.round((s[idx] as number) * 10) / 10;
  }
}

interface RouteStat {
  count: number;
  errors: number;
  lat: Reservoir;
}

interface MinuteStat {
  minute: number;
  requests: number;
  errors: number;
  lat: Reservoir;
}

export class Metrics {
  readonly since = new Date();
  private requests = 0;
  private e4 = 0;
  private e5 = 0;
  private readonly lat = new Reservoir(2048);
  private readonly routes = new Map<string, RouteStat>();
  private readonly codes = new Map<string, number>();
  private readonly minutes: MinuteStat[] = [];
  private sheetsCalls = 0;
  private sheetsFailures = 0;
  private readonly sheetsLat = new Reservoir();
  private readonly loop: IntervalHistogram | null;

  constructor(private readonly now: () => number = () => Date.now()) {
    let h: IntervalHistogram | null = null;
    try {
      h = monitorEventLoopDelay({ resolution: 20 });
      h.enable();
    } catch {
      h = null;
    }
    this.loop = h;
  }

  stop(): void {
    this.loop?.disable();
  }

  private minute(): MinuteStat {
    const m = Math.floor(this.now() / 60_000);
    const last = this.minutes[this.minutes.length - 1];
    if (last && last.minute === m) return last;
    const cur: MinuteStat = { minute: m, requests: 0, errors: 0, lat: new Reservoir(256) };
    this.minutes.push(cur);
    while (this.minutes.length > 60) this.minutes.shift();
    return cur;
  }

  /** One finished HTTP request. `route` is the route pattern, e.g. "PATCH /api/trucks/:id/state". */
  request(route: string, status: number, ms: number, code?: string): void {
    this.requests++;
    const err = status >= 400;
    if (status >= 500) this.e5++;
    else if (err) this.e4++;
    this.lat.add(ms);
    let r = this.routes.get(route);
    if (!r) {
      if (this.routes.size >= 200) return; // bounded
      r = { count: 0, errors: 0, lat: new Reservoir(256) };
      this.routes.set(route, r);
    }
    r.count++;
    if (err) r.errors++;
    r.lat.add(ms);
    const m = this.minute();
    m.requests++;
    if (err) m.errors++;
    m.lat.add(ms);
    if (code) this.codes.set(code, (this.codes.get(code) ?? 0) + 1);
  }

  sheetsCall(ms: number, ok: boolean): void {
    this.sheetsCalls++;
    if (!ok) this.sheetsFailures++;
    this.sheetsLat.add(ms);
  }

  snapshot() {
    const mins = Math.max(1, (this.now() - this.since.getTime()) / 60_000);
    const recent = this.minutes.slice(-15);
    const lastFull = this.minutes.filter((m) => m.minute >= Math.floor(this.now() / 60_000) - 5);
    const perMinute =
      lastFull.length > 0
        ? Math.round((lastFull.reduce((s, m) => s + m.requests, 0) / Math.min(5, mins)) * 10) / 10
        : 0;
    return {
      since: this.since.toISOString(),
      requests: this.requests,
      per_minute: perMinute,
      errors_4xx: this.e4,
      errors_5xx: this.e5,
      latency_ms: {
        p50: this.lat.pct(50),
        p95: this.lat.pct(95),
        p99: this.lat.pct(99),
        max: Math.round(this.lat.max * 10) / 10,
      },
      by_route: [...this.routes.entries()]
        .map(([route, r]) => ({
          route,
          count: r.count,
          errors: r.errors,
          p50: r.lat.pct(50),
          p95: r.lat.pct(95),
          max: Math.round(r.lat.max * 10) / 10,
        }))
        .sort((a, b) => b.count - a.count),
      by_code: [...this.codes.entries()]
        .map(([code, count]) => ({ code, count }))
        .sort((a, b) => b.count - a.count),
      last_minutes: recent.map((m) => ({
        minute: new Date(m.minute * 60_000).toISOString(),
        requests: m.requests,
        errors: m.errors,
        p95: m.lat.pct(95),
      })),
      sheets: {
        calls: this.sheetsCalls,
        failures: this.sheetsFailures,
        latency_ms: {
          p50: this.sheetsLat.pct(50),
          p95: this.sheetsLat.pct(95),
          max: Math.round(this.sheetsLat.max),
        },
      },
      event_loop_lag_ms: this.loop ? Math.round((this.loop.mean / 1e6) * 10) / 10 : 0,
    };
  }
}

/** Wrap a Sheets client so every API call is timed (count, failures, latency). */
export function instrumentSheets(client: SheetsClient, m: Metrics): SheetsClient {
  const time =
    <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      const t0 = performance.now();
      try {
        const r = await fn(...a);
        m.sheetsCall(performance.now() - t0, true);
        return r;
      } catch (err) {
        m.sheetsCall(performance.now() - t0, false);
        throw err;
      }
    };
  const s = client.spreadsheets;
  const v = s.values;
  return {
    spreadsheets: {
      get: time(s.get.bind(s)),
      batchUpdate: time(s.batchUpdate.bind(s)),
      values: {
        get: time(v.get.bind(v)),
        batchGet: time(v.batchGet.bind(v)),
        batchUpdate: time(v.batchUpdate.bind(v)),
        append: time(v.append.bind(v)),
      },
    },
  } as SheetsClient;
}
