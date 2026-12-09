/**
 * Event bus for Server-Sent Events. Keeps a ring buffer of the last N events so a client
 * that reconnects with Last-Event-ID can catch up; if it is too far behind it gets `resync`.
 */
export type StreamEventType =
  | 'truck.updated'
  | 'gross.updated'
  | 'save.updated'
  | 'ref.updated'
  | 'sync.status'
  | 'alert'
  | 'mode'
  | 'resync';

export interface StreamEvent {
  id: number;
  type: StreamEventType;
  data: unknown;
}

type Listener = (e: StreamEvent) => void;

export class EventBus {
  private buf: StreamEvent[] = [];
  private seq = 0;
  private listeners = new Set<Listener>();

  constructor(private readonly size = 1000) {}

  get lastId(): number {
    return this.seq;
  }

  publish(type: StreamEventType, data: unknown): StreamEvent {
    const e = { id: ++this.seq, type, data };
    this.buf.push(e);
    if (this.buf.length > this.size) this.buf.shift();
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        // a broken listener must not stop the others
      }
    }
    return e;
  }

  /** Events after `lastId`, or null if the buffer no longer reaches back that far. */
  since(lastId: number): StreamEvent[] | null {
    if (lastId >= this.seq) return [];
    const first = this.buf[0];
    if (!first || lastId < first.id - 1) return null;
    return this.buf.filter((e) => e.id > lastId);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  get subscriberCount(): number {
    return this.listeners.size;
  }
}
