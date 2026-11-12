import type { Counters } from '../types.js';
import { getStatus, UPCOMING } from '../statuses.js';

/**
 * Header counters (brief section 6.3).
 * Active = status group READY or ROLLING. Total = all trucks except UPCOMING.
 */
export function computeCounters(rows: ReadonlyArray<{ status: string }>): Counters {
  const c: Counters = {
    ready: 0,
    reserved: 0,
    dispatched: 0,
    enroute: 0,
    shop: 0,
    reupdate: 0,
    home: 0,
    active: 0,
    total: 0,
  };
  for (const r of rows) {
    switch (r.status) {
      case 'READY':
        c.ready++;
        break;
      case 'RESERVED':
        c.reserved++;
        break;
      case 'DISPATCHED':
        c.dispatched++;
        break;
      case 'ENROUTE':
        c.enroute++;
        break;
      case 'SHOP':
        c.shop++;
        break;
      case 'RE-UPDATE':
        c.reupdate++;
        break;
      case 'HOME':
        c.home++;
        break;
    }
    const group = getStatus(r.status)?.group;
    if (group === 'READY' || group === 'ROLLING') c.active++;
    if (r.status !== UPCOMING) c.total++;
  }
  return c;
}

/** Which counter a click filters to: returns the statuses that count toward it. */
export const COUNTER_FILTERS: Record<keyof Counters, (status: string) => boolean> = {
  ready: (s) => s === 'READY',
  reserved: (s) => s === 'RESERVED',
  dispatched: (s) => s === 'DISPATCHED',
  enroute: (s) => s === 'ENROUTE',
  shop: (s) => s === 'SHOP',
  reupdate: (s) => s === 'RE-UPDATE',
  home: (s) => s === 'HOME',
  active: (s) => {
    const g = getStatus(s)?.group;
    return g === 'READY' || g === 'ROLLING';
  },
  total: (s) => s !== UPCOMING,
};

export const COUNTER_LABELS: Record<keyof Counters, string> = {
  ready: 'Ready',
  reserved: 'Reserved',
  dispatched: 'Dispatched',
  enroute: 'Enroute',
  shop: 'Shop',
  reupdate: 'Reupdate',
  home: 'Home',
  active: 'Active',
  total: 'Total',
};
