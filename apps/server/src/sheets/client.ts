/**
 * The small part of the Google Sheets v4 API the board uses.
 * The real client (@googleapis/sheets) and the in-memory fake (fake.ts) both satisfy it,
 * with the same request and response shapes.
 */
import { readFileSync } from 'node:fs';
import type { sheets_v4 } from '@googleapis/sheets';

export type Schema$Request = sheets_v4.Schema$Request;
export type Schema$Spreadsheet = sheets_v4.Schema$Spreadsheet;
export type Schema$ValueRange = sheets_v4.Schema$ValueRange;
export type Schema$CellData = sheets_v4.Schema$CellData;
export type Schema$RowData = sheets_v4.Schema$RowData;

export type ValueRenderOption = 'FORMATTED_VALUE' | 'UNFORMATTED_VALUE' | 'FORMULA';
export type CellValue = string | number | boolean;

export interface CallOptions {
  /** Abort after this many ms. The request may still have been applied by Google. */
  timeout?: number;
}

export interface SheetsClient {
  spreadsheets: {
    get(
      params: { spreadsheetId: string; fields?: string; includeGridData?: boolean },
      opts?: CallOptions,
    ): Promise<{ data: Schema$Spreadsheet }>;
    batchUpdate(
      params: {
        spreadsheetId: string;
        requestBody: { requests: Schema$Request[]; includeSpreadsheetInResponse?: boolean };
      },
      opts?: CallOptions,
    ): Promise<{ data: sheets_v4.Schema$BatchUpdateSpreadsheetResponse }>;
    values: {
      batchGet(
        params: {
          spreadsheetId: string;
          ranges: string[];
          valueRenderOption?: ValueRenderOption;
          majorDimension?: 'ROWS' | 'COLUMNS';
        },
        opts?: CallOptions,
      ): Promise<{ data: sheets_v4.Schema$BatchGetValuesResponse }>;
      get(
        params: { spreadsheetId: string; range: string; valueRenderOption?: ValueRenderOption },
        opts?: CallOptions,
      ): Promise<{ data: Schema$ValueRange }>;
      batchUpdate(
        params: {
          spreadsheetId: string;
          requestBody: {
            valueInputOption: 'RAW' | 'USER_ENTERED';
            data: { range: string; values: CellValue[][] }[];
          };
        },
        opts?: CallOptions,
      ): Promise<{ data: sheets_v4.Schema$BatchUpdateValuesResponse }>;
      append(
        params: {
          spreadsheetId: string;
          range: string;
          valueInputOption: 'RAW' | 'USER_ENTERED';
          insertDataOption?: 'INSERT_ROWS' | 'OVERWRITE';
          requestBody: { values: CellValue[][] };
        },
        opts?: CallOptions,
      ): Promise<{ data: sheets_v4.Schema$AppendValuesResponse }>;
    };
  };
}

/** Build the real client from the service-account key file. */
export async function createRealClient(keyFile: string): Promise<SheetsClient> {
  const { sheets, auth } = await import('@googleapis/sheets');
  // Parse once to fail fast on a broken key file; the key is never logged.
  const key = JSON.parse(readFileSync(keyFile, 'utf8')) as { client_email?: string };
  if (!key.client_email) throw new Error('Service account key file has no client_email');
  const googleAuth = new auth.GoogleAuth({
    keyFile,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  const api = sheets({ version: 'v4', auth: googleAuth });
  // The generated client has overloads with callbacks; we only use the promise form.
  return api as unknown as SheetsClient;
}

/** HTTP status of a Google API error, if any. */
export function errorStatus(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null;
  const e = err as { status?: unknown; code?: unknown; response?: { status?: unknown } };
  for (const v of [e.response?.status, e.status, e.code]) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && /^\d{3}$/.test(v)) return Number(v);
  }
  return null;
}

export class TimeoutError extends Error {
  constructor(what: string) {
    super(`Timeout: ${what}`);
    this.name = 'TimeoutError';
  }
}

export type ErrorKind = 'quota' | 'server' | 'timeout' | 'bad_request' | 'auth' | 'network';

export function classifyError(err: unknown): ErrorKind {
  if (err instanceof TimeoutError) return 'timeout';
  const status = errorStatus(err);
  if (status === 429) return 'quota';
  if (status !== null && status >= 500) return 'server';
  if (status === 400) return 'bad_request';
  if (status === 401 || status === 403 || status === 404) return 'auth';
  return 'network';
}

/** Run a call with a hard timeout. The underlying request is not cancelled by the fake. */
export async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(what)), ms);
  });
  try {
    return await Promise.race([p, t]);
  } finally {
    clearTimeout(timer);
  }
}
