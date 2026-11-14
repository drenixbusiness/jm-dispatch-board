/**
 * One-off: prepare only the Users and Logs spreadsheets (headers), then add the first accounts
 * with random temporary passwords (must_change_password=TRUE). Only argon2id hashes go to the
 * sheet; the temporary passwords are written to data/initial-passwords.txt (gitignored).
 *   node --env-file=.env --import tsx tools/setup-users-logs.ts [--dry-run]
 */
import { randomInt } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setupLogs, setupUsers } from '../apps/server/src/setup/setup.js';
import { hasFlag, loadToolEnv, realClient, run } from './common.js';
import { createAdmin } from './create-admin/core.js';

const ACCOUNTS = [
  { username: 'admin', role: 'admin' as const, displayName: 'Admin' },
  { username: 'ceo', role: 'ceo' as const, displayName: 'CEO' },
];

function tempPassword(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from({ length: 14 }, () => abc[randomInt(abc.length)]).join('');
}

run(async () => {
  const dryRun = hasFlag(process.argv.slice(2), '--dry-run');
  const env = loadToolEnv();
  const { client, serviceEmail } = await realClient(env);
  const opts = { dryRun, reset: false, ownerEmail: env.ADMIN_EMAIL, serviceEmail };
  const out = (l: string) => console.log(l);
  console.log('== Users spreadsheet');
  await setupUsers(client, env.SHEET_USERS_ID, opts, out);
  console.log('== Logs spreadsheet');
  await setupLogs(client, env.SHEET_LOGS_ID, opts, out);

  const lines: string[] = [];
  for (const a of ACCOUNTS) {
    const pw = tempPassword();
    try {
      const msg = await createAdmin(client, env.SHEET_USERS_ID, a.username, pw, {
        dryRun,
        role: a.role,
        displayName: a.displayName,
        mustChange: true,
      });
      console.log(msg);
      if (!dryRun) lines.push(`${a.username} (${a.role}): ${pw}`);
    } catch (e) {
      console.log(`${a.username}: ${(e as Error).message}`);
    }
  }
  if (lines.length) {
    mkdirSync('data', { recursive: true });
    writeFileSync(
      'data/initial-passwords.txt',
      `Temporary passwords. The board asks for a new one at first sign-in. Delete this file after.\n${lines.join('\n')}\n`,
    );
    console.log('Temporary passwords saved to data/initial-passwords.txt (not printed).');
  }
});
