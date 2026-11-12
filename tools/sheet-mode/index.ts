/**
 * npm run sheet-mode -- on|off [--dry-run]
 * Turns SHEET mode on/off (Settings.mode + warning protection of Today's working columns).
 * Verify the protections on the real Sheet afterwards (docs/MANUAL-CHECKS.md).
 */
import { hasFlag, loadToolEnv, realClient, run } from '../common.js';
import { setSheetMode } from './core.js';

run(async () => {
  const argv = process.argv.slice(2);
  const which = argv.find((a) => a === 'on' || a === 'off');
  if (!which) {
    console.error('Usage: npm run sheet-mode -- on|off [--dry-run]');
    process.exit(2);
  }
  const env = loadToolEnv();
  const { client, serviceEmail } = await realClient(env);
  await setSheetMode(
    client,
    env.SHEET_BOARD_ID,
    which === 'on',
    {
      dryRun: hasFlag(argv, '--dry-run'),
      ownerEmail: env.ADMIN_EMAIL,
      serviceEmail,
      actor: 'sheet-mode tool',
    },
    (l) => console.log(l),
  );
});
