/**
 * npm run setup-sheets -- [--dry-run] [--reset]
 *
 * Creates the clean Board spreadsheet structure (tabs, headers, seeds, formatting,
 * validation, conditional colors, protections) plus the Users and Logs headers.
 * Idempotent: running it again keeps existing tabs and data.
 * --reset deletes and recreates every Board tab (asks for confirmation).
 */
import {
  checkArchive,
  setupBoard,
  setupLogs,
  setupUsers,
} from '../../apps/server/src/setup/setup.js';
import { ask, hasFlag, loadToolEnv, realClient, run } from '../common.js';

run(async () => {
  const argv = process.argv.slice(2);
  const dryRun = hasFlag(argv, '--dry-run');
  const reset = hasFlag(argv, '--reset');
  const env = loadToolEnv();
  const { client, serviceEmail } = await realClient(env);
  if (reset && !dryRun) {
    console.log(
      'RESET deletes every tab of the Board spreadsheet and all its data (Trucks, Events, Gross...).',
    );
    const answer = await ask('Type RESET to continue: ');
    if (answer.trim() !== 'RESET') {
      console.log('Cancelled. Nothing changed.');
      return;
    }
  }
  const opts = { dryRun, reset, ownerEmail: env.ADMIN_EMAIL, serviceEmail };
  const out = (l: string) => console.log(l);
  console.log(`== Board spreadsheet${dryRun ? ' (dry run)' : ''}`);
  await setupBoard(client, env.SHEET_BOARD_ID, opts, out);
  console.log('== Users spreadsheet');
  await setupUsers(client, env.SHEET_USERS_ID, opts, out);
  console.log('== Logs spreadsheet');
  await setupLogs(client, env.SHEET_LOGS_ID, opts, out);
  if (env.SHEET_GROSS_ARCHIVE_ID) {
    console.log('== Gross archive spreadsheet');
    await checkArchive(client, env.SHEET_GROSS_ARCHIVE_ID, out);
  } else {
    console.log('== Gross archive: SHEET_GROSS_ARCHIVE_ID not set, weekly archive is off');
  }
  console.log(
    dryRun ? 'Dry run finished: nothing was written.' : 'Done. Next: npm run migrate -- --dry-run',
  );
});
