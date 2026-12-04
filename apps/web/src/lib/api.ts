/**
 * Fetch wrapper: same-origin, cookie auth, X-CSRF on mutating requests, one error shape.
 * Tokens are kept in memory only (never localStorage).
 */
import type { ApiErrorBody, ErrorCode } from '@jm/shared';

let csrfToken = '';
export function setCsrf(token: string): void {
  csrfToken = token;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK',
    message: string,
    readonly requestId: string | null,
    readonly body: ApiErrorBody['error'] | null,
  ) {
    super(message);
  }
}

type Listener = (e: ApiError) => void;
const authListeners = new Set<Listener>();
/** Called on AUTH-003 / AUTH-005 anywhere, so the app can redirect. */
export function onAuthError(l: Listener): () => void {
  authListeners.add(l);
  return () => authListeners.delete(l);
}

export async function api<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['x-csrf'] = csrfToken;
  let res: Response;
  try {
    res = await fetch(`/api${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'NETWORK', "You're offline. Editing is paused.", null, null);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const err = (json as ApiErrorBody | null)?.error;
    const e = new ApiError(
      res.status,
      err?.code ?? 'SYS-001',
      err?.message ?? 'Something went wrong. Try again shortly.',
      err?.request_id ?? res.headers.get('x-request-id'),
      err ?? null,
    );
    if (e.code === 'AUTH-003' || e.code === 'AUTH-005' || e.code === 'AUTH-004')
      authListeners.forEach((l) => l(e));
    throw e;
  }
  return json as T;
}

export function errorText(e: unknown, diagnostics = false): string {
  if (e instanceof ApiError) {
    if (!diagnostics && e.status >= 500) return 'Something went wrong. Try again shortly.';
    if (!diagnostics || e.code === 'NETWORK') return e.message;
    return `${e.message} (${e.code})`;
  }
  return 'Something went wrong.';
}
