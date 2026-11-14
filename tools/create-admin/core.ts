import { PASSWORD_MIN_LENGTH } from '@jm/shared';
import { hashPassword } from '../../apps/server/src/auth/passwords.js';
import type { CellValue, SheetsClient } from '../../apps/server/src/sheets/client.js';
import { HEADERS, q, TABS } from '../../apps/server/src/sheets/layout.js';

/**
 * Append an admin user to the Users sheet. Only the argon2id hash is written.
 * The owner chose the password, so must_change_password=false.
 */
export async function createAdmin(
  client: SheetsClient,
  usersId: string,
  username: string,
  password: string,
  opts: { dryRun: boolean; role?: 'admin' | 'ceo'; displayName?: string; mustChange?: boolean },
): Promise<string> {
  const u = username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(u))
    throw new Error('Username: 3-32 characters, lowercase letters, digits, . _ -');
  if (password.length < PASSWORD_MIN_LENGTH)
    throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
  const res = await client.spreadsheets.values.get({
    spreadsheetId: usersId,
    range: `${q(TABS.users)}!A:B`,
  });
  const rows = (res.data.values ?? []) as CellValue[][];
  if (rows.length === 0) throw new Error('The Users tab has no header. Run setup-sheets first.');
  if (rows.some((r, i) => i > 0 && String(r[1] ?? '').toLowerCase() === u)) {
    throw new Error(
      `User "${u}" already exists. Reset the password from the Admin screen instead.`,
    );
  }
  let max = 0;
  for (const r of rows) {
    const m = /^U(\d+)$/.exec(String(r[0] ?? ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  const userId = `U${String(max + 1).padStart(3, '0')}`;
  const now = new Date().toISOString();
  const rec: Record<string, CellValue> = {
    user_id: userId,
    username: u,
    display_name: opts.displayName ?? u,
    password_hash: await hashPassword(password),
    role: opts.role ?? 'admin',
    dispatcher_id: '',
    active: 'TRUE',
    must_change_password: opts.mustChange ? 'TRUE' : 'FALSE',
    created_at: now,
    updated_at: now,
  };
  if (opts.dryRun) return `[dry-run] would add ${userId} ${u} (${rec.role})`;
  await client.spreadsheets.values.append({
    spreadsheetId: usersId,
    range: `${q(TABS.users)}!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: [HEADERS.Users.map((h) => rec[h] ?? '')] },
  });
  return `Added ${userId} ${u} (${rec.role}). The board loads users every 60 s.`;
}
