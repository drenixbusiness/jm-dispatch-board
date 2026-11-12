/**
 * migrate: writes ONLY the Trucks and Drivers tabs from the parsed old Sheet.
 * Today is then filled by the server's rebuildToday(). Refuses to run if Trucks already has data.
 */
import { computeCounters } from '@jm/shared';
import type { CellValue, SheetsClient } from '../../apps/server/src/sheets/client.js';
import { q, TABS } from '../../apps/server/src/sheets/layout.js';
import { SEED_DISPATCHERS } from '../../apps/server/src/setup/seed.js';
import type { ParseResult } from './parse.js';

export interface MigratePlan {
  trucks: CellValue[][];
  drivers: CellValue[][];
  report: string[];
  unmapped: string[];
}

export function plan(parsed: ParseResult): MigratePlan {
  const byName = new Map(SEED_DISPATCHERS.map((d) => [String(d[1]).toUpperCase(), String(d[0])]));
  const trucks: CellValue[][] = [];
  const drivers: CellValue[][] = [];
  const unmapped: string[] = [];
  const perDispatcher = new Map<string, number>();
  let team = 0;
  parsed.trucks.forEach((t, i) => {
    const id = `T${String(i + 1).padStart(3, '0')}`;
    let disp = '';
    if (!t.upcoming && t.status !== 'UPCOMING') {
      if (t.dispatchNo !== null && t.dispatchNo >= 1 && t.dispatchNo <= SEED_DISPATCHERS.length)
        disp = `D${t.dispatchNo}`;
      else if (t.groupName && byName.has(t.groupName)) disp = byName.get(t.groupName) as string;
      else
        unmapped.push(
          `line ${t.line}: unit ${t.unit || '?'} (${t.driverNames.join(' & ') || 'no driver'}): no dispatcher (Dispatch "${t.dispatchNo ?? ''}", group "${t.groupName ?? ''}")`,
        );
    }
    const sort = (perDispatcher.get(disp) ?? 0) + 1;
    perDispatcher.set(disp, sort);
    trucks.push([id, t.unit, t.eq, disp, sort, 'TRUE']);
    if (t.driverNames.length > 1) team++;
    t.driverNames.forEach((name, j) => {
      drivers.push([
        `DR${String(drivers.length + 1).padStart(3, '0')}`,
        name,
        j === 0 ? t.phone : '',
        id,
        'TRUE',
      ]);
    });
  });
  const c = computeCounters(parsed.trucks.map((t) => ({ status: t.status || 'UPCOMING' })));
  const report = [
    `Trucks: ${trucks.length} (team trucks: ${team}), drivers: ${drivers.length}`,
    `Per dispatcher: ${[...perDispatcher.entries()].map(([d, n]) => `${d || 'UPCOMING/none'}=${n}`).join(', ')}`,
    `Old statuses (not migrated, for checking): Ready ${c.ready}, Reserved ${c.reserved}, Dispatched ${c.dispatched}, Enroute ${c.enroute}, Shop ${c.shop}, Reupdate ${c.reupdate}, Home ${c.home}, Active ${c.active}, Total ${c.total}`,
  ];
  return { trucks, drivers, report, unmapped };
}

export async function migrate(
  client: SheetsClient,
  boardId: string,
  parsed: ParseResult,
  opts: { dryRun: boolean },
  out: (l: string) => void,
): Promise<MigratePlan> {
  const p = plan(parsed);
  p.report.forEach(out);
  if (parsed.problems.length) {
    out(`Problems while reading the export (${parsed.problems.length}):`);
    parsed.problems.forEach((x) => out(`  - ${x}`));
  }
  if (p.unmapped.length) {
    out(`Could not map to a dispatcher (${p.unmapped.length}) -> they go to UPCOMING:`);
    p.unmapped.forEach((x) => out(`  - ${x}`));
  }
  const existing = await client.spreadsheets.values.batchGet({
    spreadsheetId: boardId,
    ranges: [`${q(TABS.trucks)}!A2:A`, `${q(TABS.drivers)}!A2:A`],
  });
  const has = (existing.data.valueRanges ?? []).some((v) => (v.values ?? []).length > 0);
  if (has) {
    throw new Error(
      'Trucks or Drivers already contain data. migrate only fills empty tabs (use setup-sheets --reset for a clean start).',
    );
  }
  if (opts.dryRun) {
    out(
      `[dry-run] would write ${p.trucks.length} Trucks rows and ${p.drivers.length} Drivers rows. Nothing written.`,
    );
    return p;
  }
  await client.spreadsheets.values.batchUpdate({
    spreadsheetId: boardId,
    requestBody: {
      valueInputOption: 'RAW',
      data: [
        { range: `${q(TABS.trucks)}!A2`, values: p.trucks },
        { range: `${q(TABS.drivers)}!A2`, values: p.drivers },
      ],
    },
  });
  out(
    `Written: ${p.trucks.length} trucks, ${p.drivers.length} drivers. Start (or wait for) the server: it rebuilds Today.`,
  );
  return p;
}
