/**
 * Test users for the fake Sheets (development and e2e only). Not real accounts.
 */
export const FAKE_PASSWORD = 'JmBoard-test-2026';

export const FAKE_USERS: {
  username: string;
  display_name: string;
  role: 'dispatch' | 'update' | 'afterhours' | 'admin' | 'ceo';
  dispatcher_id?: string;
  dispatcher_ids?: string[];
  read_only?: boolean;
  must_change?: boolean;
}[] = [
  { username: 'admin', display_name: 'Admin', role: 'admin' },
  { username: 'owner', display_name: 'Owner (local check)', role: 'admin' },
  { username: 'ceo', display_name: 'CEO', role: 'ceo' },
  { username: 'magnus', display_name: 'Magnus', role: 'dispatch', dispatcher_id: 'D1' },
  { username: 'frank', display_name: 'Frank', role: 'dispatch', dispatcher_id: 'D2' },
  { username: 'dave', display_name: 'Dave', role: 'update', dispatcher_ids: ['D1', 'D2', 'D3'] },
  { username: 'avazbek', display_name: 'Avazbek', role: 'afterhours' },
  { username: 'newbie', display_name: 'New User', role: 'update', must_change: true },
  { username: 'viewer', display_name: 'Viewer', role: 'afterhours', read_only: true },
];
