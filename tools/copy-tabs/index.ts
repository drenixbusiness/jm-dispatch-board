/**
 * copy-tabs: copy whole tabs (values, formulas, formatting, merges, conditional formats, data
 * validation, column widths) from one spreadsheet to another with the Sheets API `copyTo`
 * (the same as "Copy to > Existing spreadsheet" in the Sheets UI), then give them their
 * original names and order. Tabs that already exist in the target are left alone unless
 * --replace is given. An empty default tab ("Sheet1") in the target is removed.
 *
 *   node --env-file=.env --import tsx tools/copy-tabs/index.ts \
 *     --from <spreadsheetId> [--to <spreadsheetId>] [--tabs Today,Yesterday,Gross] [--dry-run] [--replace]
 *
 * --to defaults to SHEET_BOARD_ID. The service account needs Viewer on the source and Editor on
 * the target. Never prints the key.
 */
import { readFileSync } from 'node:fs';
import { flagValue, hasFlag } from '../common.js';

type Sheet = { sheetId: number; title: string; index: number; rows: number; cols: number };

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const keyFile = process.env.GOOGLE_SA_KEY_FILE;
  if (!keyFile) fail('GOOGLE_SA_KEY_FILE is not set (load .env).');
  const from = flagValue(argv, '--from') ?? fail('Give --from <source spreadsheet id>.');
  const to =
    flagValue(argv, '--to') ??
    process.env.SHEET_BOARD_ID ??
    fail('Give --to or set SHEET_BOARD_ID.');
  const tabs = (flagValue(argv, '--tabs') ?? 'Today,Yesterday,Gross')
    .split(',')
    .map((t) => t.trim());
  const dryRun = hasFlag(argv, '--dry-run');
  const replace = hasFlag(argv, '--replace');

  const { sheets, auth } = await import('@googleapis/sheets');
  const email = (JSON.parse(readFileSync(keyFile, 'utf8')) as { client_email?: string })
    .client_email;
  const api = sheets({
    version: 'v4',
    auth: new auth.GoogleAuth({
      keyFile,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    }),
  });

  const meta = async (id: string, what: string) => {
    try {
      const r = await api.spreadsheets.get({
        spreadsheetId: id,
        fields: 'properties.title,sheets.properties',
      });
      return {
        title: r.data.properties?.title ?? '',
        sheets: (r.data.sheets ?? []).map((s): Sheet => ({
          sheetId: s.properties?.sheetId ?? 0,
          title: s.properties?.title ?? '',
          index: s.properties?.index ?? 0,
          rows: s.properties?.gridProperties?.rowCount ?? 0,
          cols: s.properties?.gridProperties?.columnCount ?? 0,
        })),
      };
    } catch (err) {
      const e = err as { code?: number; status?: number; message?: string };
      const status = e.code ?? e.status;
      // The API is off in the key's Google Cloud project: Google's own message says where to turn it on.
      if (status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(e.message ?? ''))
        fail(`Google Sheets API is not enabled for the service account's project.\n${e.message}`);
      if (status === 403 || status === 404)
        fail(
          `Cannot open the ${what} spreadsheet (${status}). Share it with ${email} ` +
            `(${what === 'source' ? 'Viewer is enough' : 'Editor'}) and run again.`,
        );
      throw err;
    }
  };

  const src = await meta(from, 'source');
  const dst = await meta(to, 'target');
  console.log(`Source: "${src.title}" tabs: ${src.sheets.map((s) => s.title).join(', ')}`);
  console.log(`Target: "${dst.title}" tabs: ${dst.sheets.map((s) => s.title).join(', ')}`);

  const missing = tabs.filter((t) => !src.sheets.some((s) => s.title === t));
  if (missing.length) fail(`Not in the source: ${missing.join(', ')}`);

  const plan: string[] = [];
  for (const t of tabs) {
    const exists = dst.sheets.find((s) => s.title === t);
    if (exists && !replace) plan.push(`skip "${t}" (already in the target; use --replace)`);
    else plan.push(`${exists ? 'replace' : 'copy'} "${t}"`);
  }
  // An untouched default tab is removed once the copies are in.
  const defaults: Sheet[] = [];
  for (const s of dst.sheets) {
    if (tabs.includes(s.title)) continue;
    if (!/^(Sheet|Лист|Лист|List|Hoja|Feuille|Tabelle|Foglio|Planilha)\s?1$/i.test(s.title))
      continue;
    const v = await api.spreadsheets.values.get({ spreadsheetId: to, range: `'${s.title}'` });
    if ((v.data.values ?? []).length === 0) defaults.push(s);
  }
  for (const d of defaults) plan.push(`remove empty default tab "${d.title}"`);
  console.log(`Plan:\n  ${plan.join('\n  ')}`);
  if (dryRun) {
    console.log('Dry run: nothing was written.');
    return;
  }

  const placed: { title: string; sheetId: number }[] = [];
  for (const [i, t] of tabs.entries()) {
    const exists = dst.sheets.find((s) => s.title === t);
    if (exists && !replace) continue;
    const source = src.sheets.find((s) => s.title === t) as Sheet;
    const copied = await api.spreadsheets.sheets.copyTo({
      spreadsheetId: from,
      sheetId: source.sheetId,
      requestBody: { destinationSpreadsheetId: to },
    });
    const newId = copied.data.sheetId as number;
    const requests: object[] = [];
    if (exists) requests.push({ deleteSheet: { sheetId: exists.sheetId } });
    requests.push({
      updateSheetProperties: {
        properties: { sheetId: newId, title: t, index: i },
        fields: 'title,index',
      },
    });
    await api.spreadsheets.batchUpdate({ spreadsheetId: to, requestBody: { requests } });
    placed.push({ title: t, sheetId: newId });
    console.log(`  copied "${t}" (${source.rows} x ${source.cols})`);
  }
  if (defaults.length && placed.length) {
    await api.spreadsheets.batchUpdate({
      spreadsheetId: to,
      requestBody: { requests: defaults.map((d) => ({ deleteSheet: { sheetId: d.sheetId } })) },
    });
    console.log(`  removed ${defaults.map((d) => `"${d.title}"`).join(', ')}`);
  }

  // Verify: the formatted values of each copied tab must match the source.
  for (const p of placed) {
    const range = `'${p.title}'`;
    const [a, b] = await Promise.all([
      api.spreadsheets.values.get({
        spreadsheetId: from,
        range,
        valueRenderOption: 'FORMATTED_VALUE',
      }),
      api.spreadsheets.values.get({
        spreadsheetId: to,
        range,
        valueRenderOption: 'FORMATTED_VALUE',
      }),
    ]);
    const av = a.data.values ?? [];
    const bv = b.data.values ?? [];
    let diff = 0;
    const examples: string[] = [];
    const rows = Math.max(av.length, bv.length);
    for (let r = 0; r < rows; r++) {
      const ra = av[r] ?? [];
      const rb = bv[r] ?? [];
      for (let c = 0; c < Math.max(ra.length, rb.length); c++) {
        if (String(ra[c] ?? '') !== String(rb[c] ?? '')) {
          diff++;
          if (examples.length < 5)
            examples.push(`R${r + 1}C${c + 1}: "${ra[c] ?? ''}" vs "${rb[c] ?? ''}"`);
        }
      }
    }
    console.log(
      `  check "${p.title}": ${av.length} rows, ${diff === 0 ? 'identical values' : `${diff} cells differ, e.g. ${examples.join('; ')}`}`,
    );
  }
  console.log('Done.');
}

main().catch((err: unknown) => {
  const e = err as { message?: string; code?: number };
  console.error(`copy-tabs failed${e.code ? ` (${e.code})` : ''}: ${e.message ?? String(err)}`);
  process.exit(1);
});
