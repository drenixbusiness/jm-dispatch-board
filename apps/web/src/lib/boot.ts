/**
 * The first two requests start the moment the script runs, in parallel: who is signed in, and
 * the board. Without this the board waited for the sign-in check (two round trips in a row).
 * Each result is used once, by the first sign-in check and the first board load.
 */
import type { BoardResponse, MeResponse } from '@jm/shared';

export interface Early<T> {
  status: number;
  body: T | null;
}

function early<T>(url: string): Promise<Early<T> | null> {
  if (typeof fetch === 'undefined' || typeof window === 'undefined') return Promise.resolve(null);
  // Same request as the <link rel="preload" as="fetch"> in index.html (no extra headers, default
  // mode and credentials), so the browser hands over the response it already started loading.
  return fetch(`/api${url}`, { credentials: 'same-origin' })
    .then(async (r) => ({ status: r.status, body: r.ok ? ((await r.json()) as T) : null }))
    .catch(() => null);
}

let me: Promise<Early<MeResponse> | null> | null = early<MeResponse>('/auth/me');
let board: Promise<Early<BoardResponse> | null> | null = early<BoardResponse>('/board');

/** The early sign-in check, once (null afterwards or when it failed to run). */
export function takeEarlyMe(): Promise<Early<MeResponse> | null> | null {
  const p = me;
  me = null;
  return p;
}

/** The early board, once; only a successful answer is used. */
export async function takeEarlyBoard(): Promise<BoardResponse | null> {
  const p = board;
  board = null;
  const r = p ? await p : null;
  return r?.body ?? null;
}
