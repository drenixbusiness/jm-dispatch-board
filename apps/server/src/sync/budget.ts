/**
 * Write budget shared by everything that writes to Google Sheets (writer, logs uploader,
 * snapshots, rebuilds). Sheets allows 60 writes/min per user per project; we keep 30 for headroom.
 */
export class WriteBudget {
  private stamps: number[] = [];

  constructor(
    readonly max = 30,
    readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  private prune(): void {
    const cutoff = this.now() - this.windowMs;
    while (this.stamps.length > 0 && (this.stamps[0] as number) <= cutoff) this.stamps.shift();
  }

  used(): number {
    this.prune();
    return this.stamps.length;
  }

  /** Take one slot if available, keeping `reserve` slots free for higher-priority writers. */
  tryTake(reserve = 0): boolean {
    this.prune();
    if (this.stamps.length + reserve >= this.max) return false;
    this.stamps.push(this.now());
    return true;
  }

  /** Milliseconds until a slot frees up (0 if one is free). */
  msUntilFree(): number {
    this.prune();
    if (this.stamps.length < this.max) return 0;
    return (this.stamps[0] as number) + this.windowMs - this.now() + 1;
  }
}
