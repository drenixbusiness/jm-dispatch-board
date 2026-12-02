/**
 * import-style: copy the look of the original sheet's Today tab into the Board as the hidden tab
 * "Today style" (its values cleared, its merges, filter and conditional formats removed). The
 * server and setup-sheets paste the formats and the dropdowns, with their colors, from it, so
 * Today and Yesterday look exactly like the original (the API cannot write dropdown colors).
 *
 * A new release applies it on its first rebuild. On a board already in the new layout, run
 * setup-sheets afterwards to apply it.
 *
 *   node --env-file=.env --import tsx tools/import-style/index.ts --from <spreadsheetId> \
 *     [--tab Today] [--dry-run]
 *
 * Only the "Today style" tab of the Board is written. The service account needs Viewer on the
 * source and Editor on the Board. Never prints the key.
 */
import { flagValue, hasFlag } from '../common.js';
import { TABS } from '../../apps/server/src/sheets/layout.js';

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const keyFile =
    process.env.GOOGLE_SA_KEY_FILE ?? fail('GOOGLE_SA_KEY_FILE is not set (load .env).');
  const board = process.env.SHEET_BOARD_ID ?? fail('SHEET_BOARD_ID is not set (load .env).');
  const from = flagValue(argv, '--from') ?? fail('Give --from <original spreadsheet id>.');
  const tab = flagValue(argv, '--tab') ?? 'Today';
  const dryRun = hasFlag(argv, '--dry-run');

  const { sheets, auth } = await import('@googleapis/sheets');
  const api = sheets({
    version: 'v4',
    auth: new auth.GoogleAuth({
      keyFile,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    }),
  });

  const src = await api.spreadsheets.get({
    spreadsheetId: from,
    fields: 'properties.title,sheets.properties(sheetId,title)',
  });
  const source = src.data.sheets?.find((s) => s.properties?.title === tab)?.properties;
  if (source?.sheetId === undefined || source.sheetId === null)
    fail(`No tab "${tab}" in the source spreadsheet.`);
  const dst = await api.spreadsheets.get({
    spreadsheetId: board,
    fields: 'sheets.properties(sheetId,title)',
  });
  const old = dst.data.sheets?.find((s) => s.properties?.title === TABS.todayStyle)?.properties;
  console.log(
    `Source: "${src.data.properties?.title ?? ''}" / ${tab}. ` +
      `Board: ${old ? 'replace' : 'add'} the hidden tab "${TABS.todayStyle}".`,
  );
  if (dryRun) {
    console.log('Dry run: nothing was written.');
    return;
  }

  const copied = await api.spreadsheets.sheets.copyTo({
    spreadsheetId: from,
    sheetId: source.sheetId,
    requestBody: { destinationSpreadsheetId: board },
  });
  const id = copied.data.sheetId;
  if (id === undefined || id === null) fail('Google did not return the copied tab.');
  const info = await api.spreadsheets.get({
    spreadsheetId: board,
    fields: 'sheets(properties(sheetId),conditionalFormats(ranges(sheetId)))',
  });
  const cf =
    info.data.sheets?.find((s) => s.properties?.sheetId === id)?.conditionalFormats?.length ?? 0;

  const requests: object[] = [];
  if (old?.sheetId !== undefined && old.sheetId !== null)
    requests.push({ deleteSheet: { sheetId: old.sheetId } });
  requests.push(
    {
      updateSheetProperties: {
        properties: { sheetId: id, title: TABS.todayStyle, hidden: true },
        fields: 'title,hidden',
      },
    },
    { clearBasicFilter: { sheetId: id } },
    // Merges are made by the board itself; a merged source would get in the way of pasting.
    { unmergeCells: { range: { sheetId: id } } },
  );
  // The original carries many leftover rules; the look does not use them.
  for (let i = cf - 1; i >= 0; i--)
    requests.push({ deleteConditionalFormatRule: { sheetId: id, index: i } });
  // The values (names, phones, formulas) are not needed: formats and dropdowns stay.
  requests.push({ updateCells: { range: { sheetId: id }, fields: 'userEnteredValue' } });
  for (let i = 0; i < requests.length; i += 1000)
    await api.spreadsheets.batchUpdate({
      spreadsheetId: board,
      requestBody: { requests: requests.slice(i, i + 1000) },
    });

  // Check: the dropdowns of a truck row came along.
  const check = await api.spreadsheets.get({
    spreadsheetId: board,
    ranges: [`'${TABS.todayStyle}'!F14:N14`],
    includeGridData: true,
    fields: 'sheets(data(rowData(values(dataValidation(condition(type))))))',
  });
  const cells = check.data.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values ?? [];
  const status = cells[0]?.dataValidation?.condition?.type ?? 'none';
  const dispatch = cells[8]?.dataValidation?.condition?.type ?? 'none';
  console.log(
    `"${TABS.todayStyle}" ready: ${cf} old rule(s) removed; Status dropdown ${status}, ` +
      `Dispatch dropdown ${dispatch}.`,
  );
  const list = await api.spreadsheets.values.get({
    spreadsheetId: board,
    range: `'${TABS.validation}'!A1`,
  });
  if (list.data.values?.[0]?.[0] !== 'RE-UPDATE')
    console.log(
      'Note: the Status dropdown reads validation!A1:A20. The new server (first rebuild) and ' +
        'setup-sheets write the status list from A1.',
    );
  console.log('Done.');
}

main().catch((err: unknown) => {
  const e = err as { message?: string; code?: number };
  console.error(`import-style failed${e.code ? ` (${e.code})` : ''}: ${e.message ?? String(err)}`);
  process.exit(1);
});
