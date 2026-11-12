import type { SheetsClient } from '../../apps/server/src/sheets/client.js';
import { q, TABS } from '../../apps/server/src/sheets/layout.js';
import { applyProtections } from '../../apps/server/src/setup/setup.js';
import type { CellValue } from '../../apps/server/src/sheets/client.js';

/**
 * Turn SHEET mode on or off: set Settings.mode and remove/add the warning-only protection of
 * Today's working columns. The running server picks up the mode at its next read (<= 60 s).
 */
export async function setSheetMode(
  client: SheetsClient,
  boardId: string,
  on: boolean,
  opts: { dryRun: boolean; ownerEmail: string; serviceEmail: string; actor: string },
  out: (l: string) => void,
): Promise<void> {
  const mode = on ? 'SHEET' : 'NORMAL';
  const res = await client.spreadsheets.values.get({
    spreadsheetId: boardId,
    range: `${q(TABS.settings)}!A:A`,
    valueRenderOption: 'FORMULA',
  });
  const keys = (res.data.values ?? []).map((r) => String((r as CellValue[])[0] ?? '').trim());
  const idx = keys.indexOf('mode');
  const row: CellValue[] = ['mode', mode, opts.actor, new Date().toISOString()];
  if (opts.dryRun) {
    out(`[dry-run] Settings.mode = ${mode} (${idx > 0 ? `row ${idx + 1}` : 'new row'})`);
  } else if (idx > 0) {
    await client.spreadsheets.values.batchUpdate({
      spreadsheetId: boardId,
      requestBody: {
        valueInputOption: 'RAW',
        data: [{ range: `${q(TABS.settings)}!A${idx + 1}`, values: [row] }],
      },
    });
    out(`Settings.mode = ${mode}`);
  } else {
    await client.spreadsheets.values.append({
      spreadsheetId: boardId,
      range: `${q(TABS.settings)}!A1`,
      valueInputOption: 'RAW',
      requestBody: { values: [row] },
    });
    out(`Settings.mode = ${mode} (row added)`);
  }
  await applyProtections(client, boardId, null, opts, out, { sheetMode: on });
  out(
    on
      ? 'SHEET mode ON: the board becomes read-only within 60 s. The team edits Today by hand (Status, Load, ETA, Origin, Destination, Total, Notes).'
      : 'SHEET mode OFF: the board reads the Sheet first, then resumes writing (within 60 s).',
  );
}
