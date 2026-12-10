/**
 * SSE client for /api/stream: reconnects with backoff and sends the last event id
 * (as ?lastEventId=, because a new EventSource cannot set the Last-Event-ID header).
 */
export type StreamHandler = (type: string, data: unknown, id: number) => void;

const TYPES = [
  'truck.updated',
  'gross.updated',
  'ref.updated',
  'sync.status',
  'alert',
  'mode',
  'resync',
  // Without it a load added by someone else showed on the Save board only after a page reload.
  'save.updated',
];

export class StreamClient {
  private es: EventSource | null = null;
  private lastId: number | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    private readonly onEvent: StreamHandler,
    private readonly onState: (connected: boolean) => void,
  ) {}

  start(fromId: number | null): void {
    this.lastId = fromId;
    this.stopped = false;
    this.open();
  }

  private open(): void {
    if (this.stopped) return;
    const url = this.lastId !== null ? `/api/stream?lastEventId=${this.lastId}` : '/api/stream';
    const es = new EventSource(url, { withCredentials: true });
    this.es = es;
    es.onopen = () => {
      this.attempt = 0;
      this.onState(true);
    };
    for (const t of TYPES) {
      es.addEventListener(t, (ev) => {
        const me = ev as MessageEvent<string>;
        const id = Number(me.lastEventId);
        if (Number.isFinite(id)) this.lastId = id;
        let data: unknown = null;
        try {
          data = JSON.parse(me.data);
        } catch {
          data = null;
        }
        this.onEvent(t, data, id);
      });
    }
    es.onerror = () => {
      es.close();
      this.onState(false);
      if (this.stopped) return;
      const delay = Math.min(30_000, 1000 * 2 ** this.attempt) + Math.floor(Math.random() * 500);
      this.attempt++;
      this.timer = setTimeout(() => this.open(), delay);
    };
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.es?.close();
    this.es = null;
  }
}
