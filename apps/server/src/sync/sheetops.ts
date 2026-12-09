/**
 * Synchronous row writes for rare admin actions (reference data, users, settings, mode).
 * Runs under the engine lock and inside the shared write budget. Writes RAW values.
 */
import type { CellValue, SheetsClient } from '../sheets/client.js';
import { withTimeout } from '../sheets/client.js';
import { q } from '../sheets/layout.js';
import type { SyncEngine } from './engine.js';
import { str } from './parse.js';

export class SheetsUnavailable extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'SheetsUnavailable';
  }
}

export class SheetOps {
  constructor(
    private readonly engine: SyncEngine,
    private readonly client: SheetsClient,
    private readonly timeoutMs = 30_000,
  ) {}

  private async waitBudget(): Promise<void> {
    const deadline = Date.now() + 15_000;
    while (!this.engine.budget.tryTake()) {
      const wait = this.engine.budget.msUntilFree();
      if (Date.now() + wait > deadline) throw new SheetsUnavailable('write budget exhausted');
      await new Promise((r) => setTimeout(r, Math.min(wait, 1000)));
    }
  }

  /**
   * Insert or replace a whole row identified by the value in column A.
   * `values` is the full row in header order. With `header`, a header row that is the start of
   * it (an older tab, before columns were added at the end) is extended first.
   */
  async upsertRow(
    spreadsheetId: string,
    tab: string,
    key: string,
    values: CellValue[],
    header?: readonly string[],
  ): Promise<void> {
    if (this.engine.state.degraded) throw new SheetsUnavailable('Google Sheets is unavailable');
    await this.engine.lock.run(async () => {
      try {
        const col = await withTimeout(
          this.client.spreadsheets.values.get({
            spreadsheetId,
            range: `${q(tab)}!A:A`,
            valueRenderOption: 'FORMULA',
          }),
          this.timeoutMs,
          'read key column',
        );
        const keys = (col.data.values ?? []).map((r) => str((r as CellValue[])[0]).trim());
        const idx = keys.findIndex((k, i) => i > 0 && k === key);
        if (header) await this.extendHeader(spreadsheetId, tab, header);
        await this.waitBudget();
        if (idx > 0) {
          await withTimeout(
            this.client.spreadsheets.values.batchUpdate({
              spreadsheetId,
              requestBody: {
                valueInputOption: 'RAW',
                data: [{ range: `${q(tab)}!A${idx + 1}`, values: [values] }],
              },
            }),
            this.timeoutMs,
            'update row',
          );
        } else {
          await withTimeout(
            this.client.spreadsheets.values.append({
              spreadsheetId,
              range: `${q(tab)}!A1`,
              valueInputOption: 'RAW',
              insertDataOption: 'INSERT_ROWS',
              requestBody: { values: [values] },
            }),
            this.timeoutMs,
            'append row',
          );
        }
      } catch (err) {
        if (err instanceof SheetsUnavailable) throw err;
        throw new SheetsUnavailable(err instanceof Error ? err.message : String(err));
      }
    });
  }

  /** Append missing trailing header cells. A header in another order is left as it is. */
  private async extendHeader(
    spreadsheetId: string,
    tab: string,
    header: readonly string[],
  ): Promise<void> {
    const res = await withTimeout(
      this.client.spreadsheets.values.get({
        spreadsheetId,
        range: `${q(tab)}!1:1`,
        valueRenderOption: 'FORMULA',
      }),
      this.timeoutMs,
      'read header',
    );
    const have = ((res.data.values ?? [])[0] ?? []).map((c) => str(c as CellValue).trim());
    if (have.length >= header.length || have.some((h, i) => h !== header[i])) return;
    await this.waitBudget();
    await withTimeout(
      this.client.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: {
          valueInputOption: 'RAW',
          data: [{ range: `${q(tab)}!A1`, values: [[...header]] }],
        },
      }),
      this.timeoutMs,
      'extend header',
    );
  }
}
