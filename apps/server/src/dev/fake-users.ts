/**
 * Test users for the fake Sheets (development and e2e only). Not real accounts.
 */
export const FAKE_PASSWORD = 'JmBoard-test-2026';

export const FAKE_USERS: {
  username: string;
  display_name: string;
  role: 'dispatch' | 'update' | 'afterhours' | 'admin' | 'ceo';
  dispatcher_id?: string;
  must_change?: boolean;
}[] = [
  { username: 'admin', display_name: 'Admin', role: 'admin' },
  { username: 'ceo', display_name: 'CEO', role: 'ceo' },
  { username: 'magnus', display_name: 'Magnus', role: 'dispatch', dispatcher_id: 'D1' },
  { username: 'frank', display_name: 'Frank', role: 'dispatch', dispatcher_id: 'D2' },
  { username: 'dave', display_name: 'Dave', role: 'update' },
  { username: 'avazbek', display_name: 'Avazbek', role: 'afterhours' },
  { username: 'newbie', display_name: 'New User', role: 'update', must_change: true },
];
