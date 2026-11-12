/**
 * Login lockout: 5 failures in 15 minutes per IP and per username -> AUTH-002.
 * In memory (a restart clears it; acceptable for a single small instance).
 */
export const WINDOW_MS = 15 * 60_000;
export const MAX_FAILURES = 5;

export class Lockout {
  private failures = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  private recent(key: string): number[] {
    const cutoff = this.now() - WINDOW_MS;
    const list = (this.failures.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length === 0) this.failures.delete(key);
    else this.failures.set(key, list);
    return list;
  }

  isLocked(ip: string, username: string): boolean {
    return (
      this.recent(`ip:${ip}`).length >= MAX_FAILURES ||
      this.recent(`u:${username}`).length >= MAX_FAILURES
    );
  }

  fail(ip: string, username: string): void {
    for (const k of [`ip:${ip}`, `u:${username}`]) {
      const l = this.recent(k);
      l.push(this.now());
      this.failures.set(k, l);
    }
  }

  success(ip: string, username: string): void {
    this.failures.delete(`u:${username}`);
    this.failures.delete(`ip:${ip}`);
  }
}
