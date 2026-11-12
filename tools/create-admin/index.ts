/**
 * npm run create-admin -- --username X [--role ceo] [--dry-run]
 * Asks for the password in the terminal (never as an argument) and writes only the hash.
 */
import { askHidden, flagValue, hasFlag, loadToolEnv, realClient, run } from '../common.js';
import { createAdmin } from './core.js';

run(async () => {
  const argv = process.argv.slice(2);
  if (argv.some((a) => a.startsWith('--password'))) {
    console.error('Passwords are never accepted as arguments. You will be asked in the terminal.');
    process.exit(2);
  }
  const username = flagValue(argv, '--username');
  if (!username) {
    console.error('Usage: npm run create-admin -- --username X [--role admin|ceo] [--dry-run]');
    process.exit(2);
  }
  const role = flagValue(argv, '--role') === 'ceo' ? 'ceo' : 'admin';
  const env = loadToolEnv();
  const pw1 = await askHidden('Password (min 10 characters): ');
  const pw2 = await askHidden('Repeat password: ');
  if (pw1 !== pw2) {
    console.error('Passwords do not match. Nothing written.');
    process.exit(1);
  }
  const { client } = await realClient(env);
  console.log(
    await createAdmin(client, env.SHEET_USERS_ID, username, pw1, {
      dryRun: hasFlag(argv, '--dry-run'),
      role,
    }),
  );
});
