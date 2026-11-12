/**
 * npm run migrate -- [--dry-run] [--file docs/original-sheet.txt]
 * Imports trucks and drivers from the old Sheet export into Trucks and Drivers.
 */
import { readFileSync } from 'node:fs';
import { flagValue, hasFlag, loadToolEnv, realClient, run } from '../common.js';
import { migrate } from './core.js';
import { parseOriginalSheet } from './parse.js';

run(async () => {
  const argv = process.argv.slice(2);
  const file = flagValue(argv, '--file') ?? 'docs/original-sheet.txt';
  const text = readFileSync(file, 'utf8');
  const parsed = parseOriginalSheet(text);
  const env = loadToolEnv();
  const { client } = await realClient(env);
  await migrate(client, env.SHEET_BOARD_ID, parsed, { dryRun: hasFlag(argv, '--dry-run') }, (l) =>
    console.log(l),
  );
});
