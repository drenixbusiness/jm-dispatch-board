import { z } from 'zod';
import { WriteBudget } from '../sync/budget.js';

export const DATATRUCK_COMPANY_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DATATRUCK_APP_ORIGIN = 'https://app.datatruck.io';
const DEFAULT_LOAD_URL = `${DATATRUCK_APP_ORIGIN}/load-management/load-detail/{orderId}`;

export function isDatatruckLoadPath(path: string): boolean {
  // The customer supplies the path from an authenticated Datatruck load page.
  return (
    ((path.startsWith('/') && !path.startsWith('//')) ||
      path.startsWith(`${DATATRUCK_APP_ORIGIN}/`)) &&
    !/[\\\s]/.test(path) &&
    (path.includes('{orderId}') || path.includes('{loadId}'))
  );
}

type Lookup = { kind: 'found'; url: string } | { kind: 'missing' | 'ambiguous' | 'unavailable' };

const orders = z.object({
  count: z.number().int().nonnegative(),
  results: z.array(z.object({ id: z.number().int().positive(), load_id: z.string().nullable() })),
});

/** Server-side, read-only lookup of a saved Load ID against the company's Datatruck workspace. */
export class Datatruck {
  private readonly origin: string;
  private readonly budget = new WriteBudget(20);
  private readonly pending = new Map<string, Promise<Lookup>>();
  private readonly links = new Map<string, { url: string; expiresAt: number }>();

  constructor(
    company: string,
    private readonly token: string,
    private readonly loadPath = DEFAULT_LOAD_URL,
    private readonly request: typeof fetch = fetch,
  ) {
    if (!DATATRUCK_COMPANY_RE.test(company) || !isDatatruckLoadPath(loadPath))
      throw new Error('Invalid Datatruck workspace or load path');
    this.origin = `https://${company}.datatruck.io`;
  }

  lookup(loadId: string): Promise<Lookup> {
    const cached = this.links.get(loadId);
    if (cached && cached.expiresAt > Date.now())
      return Promise.resolve({ kind: 'found', url: cached.url });
    const pending = this.pending.get(loadId);
    if (pending) return pending;
    if (!this.budget.tryTake()) return Promise.resolve({ kind: 'unavailable' });
    const lookup = this.findOrder(loadId).finally(() => this.pending.delete(loadId));
    this.pending.set(loadId, lookup);
    return lookup;
  }

  private async findOrder(loadId: string): Promise<Lookup> {
    const url = new URL('/api/v1/openapi/orders/', this.origin);
    url.searchParams.set(
      'filter',
      JSON.stringify([{ column: 'load_id', value: loadId, contains: 'is' }]),
    );
    url.searchParams.set('page_size', '2');
    try {
      const response = await this.request(url, {
        headers: { accept: 'application/json', authorization: `Token ${this.token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) return { kind: 'unavailable' };
      const result = orders.parse(await response.json());
      if (!result.count) return { kind: 'missing' };
      if (result.count > 1) return { kind: 'ambiguous' };
      const order = result.results[0];
      if (result.results.length !== 1 || !order || order.load_id !== loadId)
        return { kind: 'missing' };
      const path = this.loadPath
        .replaceAll('{orderId}', String(order.id))
        .replaceAll('{loadId}', encodeURIComponent(loadId));
      const target = new URL(path, this.origin);
      if (target.origin !== this.origin && target.origin !== DATATRUCK_APP_ORIGIN)
        return { kind: 'unavailable' };
      if (this.links.size >= 256) {
        const oldest = this.links.keys().next().value;
        if (oldest !== undefined) this.links.delete(oldest);
      }
      this.links.set(loadId, { url: target.href, expiresAt: Date.now() + 300_000 });
      return { kind: 'found', url: target.href };
    } catch {
      // The board never exposes Datatruck's response, headers or token.
      return { kind: 'unavailable' };
    }
  }
}
