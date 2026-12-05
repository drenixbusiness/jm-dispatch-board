/**
 * End-to-end tests against the real server running on the in-memory fake Sheets
 * (tools/dev/fake-server.mjs). Users and password are the fake-mode test users.
 */
import { expect, test, type Page } from '@playwright/test';
import { addDays, formatDayUS } from '@jm/shared';

const PW = 'JmBoard-test-2026';

async function login(page: Page, username: string) {
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Sign in' }).click();
  // The CEO starts on the dashboard, everyone else on the board.
  await page.waitForURL((u) => u.pathname === '/board' || u.pathname === '/dashboard');
  await expect(page.locator('main')).toBeVisible();
  // These tests drive the spreadsheet grid ("Sheet view" of the board).
  await page.goto('/board?view=sheet');
  await expect(page.getByRole('heading', { name: 'Board' })).toBeVisible();
  await expect(page.locator('tr[data-truck]').first()).toBeVisible();
}

const cell = (page: Page, truck: string, col: string) =>
  page.locator(`[data-testid="board-grid"] tr[data-truck="${truck}"] [data-col="${col}"]`);

async function sheetCell(page: Page, truck: string, colLetter: string): Promise<unknown> {
  await page.request.post('/__test/flush');
  const col = (await (
    await page.request.get(`/__test/cell?range=${encodeURIComponent("'Today'!O1:O400")}`)
  ).json()) as {
    values: string[][];
  };
  const row = col.values.findIndex((r) => r[0] === truck) + 1;
  const v = (await (
    await page.request.get(`/__test/cell?range=${encodeURIComponent(`'Today'!${colLetter}${row}`)}`)
  ).json()) as {
    values: unknown[][];
  };
  return v.values[0]?.[0];
}

test('login, change a status with a hotkey, it reaches the Sheet', async ({ page }) => {
  await login(page, 'magnus');
  const status = cell(page, 'T001', 'status');
  await status.click();
  await expect(page.getByRole('listbox', { name: 'Status' })).toBeVisible();
  await page.keyboard.press('k'); // NO ANSWER
  await expect(status).toContainText('NO ANSWER');
  await expect(status.getByLabel('saved')).toBeVisible();
  await expect.poll(() => sheetCell(page, 'T001', 'F')).toBe('NO ANSWER');
});

test('keyboard: arrows, Enter to edit, Enter to save', async ({ page }) => {
  await login(page, 'magnus');
  const loadCell = cell(page, 'T008', 'load');
  await loadCell.press('Enter');
  const dialog = page.getByRole('dialog', { name: /Load details/ });
  await dialog.getByLabel('Load ID', { exact: true }).fill('LD-777');
  const trailer = dialog.getByLabel('Trailer ID', { exact: true });
  const save = dialog.getByRole('button', { name: 'Save load details' });
  await save.click();
  await expect(trailer).toBeFocused();
  await trailer.fill('0007');
  const loaded = dialog.getByRole('textbox', { name: 'Loaded miles', exact: true });
  const deadhead = dialog.getByRole('textbox', { name: 'Deadhead miles', exact: true });
  await expect(loaded).toBeDisabled();
  await deadhead.fill('0');
  await expect(loaded).toBeDisabled();
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('greater than zero');
  await deadhead.fill('15');
  await loaded.fill('410');
  await dialog.getByLabel('LOT PU date').fill('2026-10-30');
  await dialog.getByLabel('LOT Del date').fill('2026-11-06');
  await expect(dialog.getByText(/over 7 days/)).toHaveCount(0);
  await expect(trailer).not.toHaveClass(/text-danger/);
  await dialog.getByLabel('LOT Del date').fill('2026-11-07');
  await expect(dialog.getByText(/8 days from pickup to delivery/)).toBeVisible();
  await expect(trailer).toHaveClass(/text-danger/);
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole('alert').filter({ hasText: 'Load saved with a date warning' }),
  ).toBeVisible();
  await expect(cell(page, 'T008', 'load')).toContainText('LD-777');
  await expect(loadCell).toBeFocused();
  await page.keyboard.press('ArrowRight'); // ETA
  await page.keyboard.type('06 5 PM eta');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'T008', 'eta_raw')).toContainText('06 5 PM eta');
  await expect.poll(() => sheetCell(page, 'T008', 'G')).toBe('LD-777');
  await expect.poll(() => sheetCell(page, 'T008', 'S')).toBe('0007');
  await expect.poll(() => sheetCell(page, 'T008', 'U')).toBe(410);
  await loadCell.click();
  await dialog.getByLabel('LOT Del date').fill('2026-11-06');
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(loadCell.getByText(/over 7 days/)).toHaveCount(0);
});

test('optimistic update, then rollback with the error code on failure', async ({ page }) => {
  // admin: the Total (the week's Gross) is hidden from afterhours since 2026-12-03
  await login(page, 'admin');
  const total = cell(page, 'T002', 'total');
  const before = (await total.textContent()) ?? '';
  await total.dblclick();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('12.345');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'VAL-003' })).toBeVisible();
  await expect(total).toHaveText(before);
});

test('conflict between two browsers: VER-001 toast, latest data loaded', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await login(a, 'admin');
  // B does not receive live updates, so it edits from a stale version.
  await b.route('**/api/stream**', (r) => r.abort());
  await login(b, 'dave');
  await cell(a, 'T003', 'notes').dblclick();
  await a.keyboard.type('from A');
  await a.keyboard.press('Enter');
  await expect(cell(a, 'T003', 'notes')).toContainText('from A');
  await cell(b, 'T003', 'notes').dblclick();
  await b.keyboard.type('from B');
  await b.keyboard.press('Enter');
  // .first(): Radix Toast also renders a hidden screen-reader copy of the text for a moment.
  await expect(
    b.getByText('Someone just changed this truck. Latest data loaded.').first(),
  ).toBeVisible();
  await expect(cell(b, 'T003', 'notes')).toContainText('from A');
});

test('remote change appears live with a dot and tooltip', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await login(a, 'admin');
  await login(b, 'dave');
  await cell(a, 'T004', 'origin').dblclick();
  await a.keyboard.type('Gary, IN');
  await a.keyboard.press('Enter');
  await expect(cell(b, 'T004', 'origin')).toContainText('Gary, IN');
  await expect(b.locator('tr[data-truck="T004"] [aria-label="Changed by admin"]')).toBeVisible();
});

test('read-only by role: a dispatch user cannot edit another group', async ({ page }) => {
  await login(page, 'magnus');
  // A group you cannot edit carries a lock in its title row.
  await expect(page.locator('.group-row').getByLabel('read-only').first()).toBeVisible();
  const other = cell(page, 'T002', 'load'); // FRANK's group
  await other.dblclick();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: /Load details/ })).toHaveCount(0);
  await expect(other).toHaveAttribute('aria-readonly', 'true');
});

test('CEO sees the top three dispatchers and new Gross loads live', async ({ browser, page }) => {
  const executive = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ceo = await executive.newPage();
  await login(ceo, 'ceo');
  await ceo.route('**/api/dashboard', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        // Ranked by gross per active truck, not by the total (Frank has the most gross).
        by_dispatcher: [
          ['D1', 'Magnus', 100, 0.1, 1000],
          ['D2', 'Frank', 400, 4, 100],
          ['D3', 'Theo', 200, 0.4, 500],
          ['D4', 'Dave', 300, 1, 300],
          [null, 'Unassigned', 500, 0.1, 5000],
        ].map(([dispatcher_id, dispatcher, week, week_active_trucks, week_per_active_truck]) => ({
          dispatcher_id,
          dispatcher,
          week,
          month: week,
          week_active_trucks,
          week_per_active_truck,
        })),
      },
    });
  });
  await ceo.getByRole('link', { name: 'Dashboard', exact: true }).click();
  const gross = ceo.getByRole('region', { name: 'Gross', exact: true });
  const grossCards = gross.locator(':scope > *');
  await expect(grossCards).toHaveCount(4);
  await expect(grossCards.nth(0)).toHaveAttribute('data-tile', 'Gross this week');
  await expect(grossCards.nth(1)).toHaveAttribute('data-tile', 'Gross last week');
  await expect(grossCards.nth(2)).toHaveAttribute('data-tile', /^Gross \w+ \d{4}$/);
  await expect(grossCards.nth(3)).toHaveAttribute('data-plan', 'Plan this week (to date)');
  await expect(gross).toHaveCSS('grid-template-columns', /^(?:[\d.]+px ){3}[\d.]+px$/);
  const plans = ceo.getByRole('region', { name: 'Plan', exact: true });
  const leaders = plans.getByRole('region', { name: 'Top 3 dispatchers' });
  const planCards = plans.locator(':scope > *');
  await expect(planCards).toHaveCount(3);
  await expect(planCards.nth(0)).toHaveAttribute('data-plan', 'Plan last week');
  await expect(planCards.nth(1)).toHaveAttribute('data-plan', /^Plan \w+ \d{4} \(to date\)$/);
  await expect(planCards.nth(2)).toHaveAccessibleName('Top 3 dispatchers');
  await expect(plans).toHaveCSS('grid-template-columns', /^(?:[\d.]+px ){2}[\d.]+px$/);
  await expect(leaders.getByRole('listitem')).toHaveText([/Magnus/, /Theo/, /Dave/]);
  await expect(leaders.getByRole('listitem').first()).toContainText('$1,000');
  await ceo.setViewportSize({ width: 390, height: 844 });
  await expect(gross).toHaveCSS('grid-template-columns', /^[\d.]+px$/);
  await expect(plans).toHaveCSS('grid-template-columns', /^[\d.]+px$/);
  await ceo.setViewportSize({ width: 1440, height: 900 });
  await ceo.getByRole('link', { name: 'Loads', exact: true }).click();
  await expect(ceo.getByRole('heading', { name: 'Loads', exact: true })).toBeVisible();
  const table = ceo.getByRole('table', { name: 'Loads' });
  await expect(table.getByRole('columnheader')).toHaveText([
    'Load ID',
    'Driver name',
    'Dispatcher name',
    'LOT PU date',
    'LOT Del date',
    'Trailer ID',
    'Deadhead miles',
    'Loaded miles',
    'Price',
  ]);
  await expect(ceo.getByRole('combobox', { name: 'Load source' })).toHaveCount(0);
  const filters = ceo.getByRole('search', { name: 'Load filters' });
  const fromDate = filters.getByRole('button', { name: /^Gross date from/ });
  const toDate = filters.getByRole('button', { name: /^Gross date to/ });
  const dispatcher = filters.getByRole('combobox', { name: 'Dispatcher', exact: true });
  await expect(fromDate).toBeVisible();
  await expect(toDate).toBeVisible();
  await expect(dispatcher).toBeVisible();
  await expect(filters.getByRole('combobox')).toHaveCount(1);
  await expect(filters.getByRole('button', { name: 'Over 7 days' })).toHaveCount(0);
  await login(page, 'magnus');
  await expect(page.getByRole('link', { name: 'Loads', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Gross', exact: true }).click();
  const amount = page.getByRole('textbox', { name: /^Amount T001 / }).first();
  const workDay = (await amount.getAttribute('aria-label'))!.slice(-10);
  await amount.fill('1345');
  await amount.press('Enter');
  await page
    .getByRole('button', { name: /^Load details T001 / })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: /Load details/ });
  await dialog.getByLabel('Load ID', { exact: true }).fill('LD-CEO-8D');
  await dialog.getByLabel('Trailer ID', { exact: true }).fill('TR-CEO-8D');
  await dialog.getByRole('textbox', { name: 'Deadhead miles', exact: true }).fill('42');
  await dialog.getByRole('textbox', { name: 'Loaded miles', exact: true }).fill('812');
  await dialog.getByLabel('LOT PU date').fill('2026-11-06');
  await dialog.getByLabel('LOT Del date').fill('2026-11-14');
  await dialog.getByRole('button', { name: 'Save load details' }).click();
  await expect(
    ceo.getByRole('alert').filter({ hasText: 'Load LD-CEO-8D spans 8 days' }),
  ).toBeVisible();
  await expect(table.locator('tbody tr').first()).toContainText('LD-CEO-8D');
  await filters.getByRole('searchbox', { name: 'Search loads' }).fill('TR-CEO-8D');
  const load = table.getByRole('row').filter({ hasText: 'LD-CEO-8D' });
  const link = load.getByRole('link', { name: /Open load LD-CEO-8D in Datatruck/ });
  await expect(link).toHaveAttribute('href', '/api/loads/datatruck?loadId=LD-CEO-8D');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(load.getByRole('cell').last()).toHaveText('$1,345.00');
  await expect(load.getByRole('cell', { name: '42', exact: true })).toBeVisible();
  await expect(load.getByRole('cell', { name: '812', exact: true })).toBeVisible();
  await expect(load.getByText('TR-CEO-8D')).toHaveClass(/text-danger/);
  await expect(load.getByTitle(/8 days from pickup to delivery/)).toBeVisible();
  await dispatcher.click();
  await ceo.getByRole('option', { name: 'Frank', exact: true }).click();
  await expect(ceo.getByText('No matching loads', { exact: true })).toBeVisible();
  await dispatcher.click();
  await ceo.getByRole('option', { name: 'Magnus', exact: true }).click();
  await expect(load).toBeVisible();
  await fromDate.click();
  await ceo.getByRole('gridcell', { name: formatDayUS(addDays(workDay, 1)) }).click();
  await expect(ceo.getByText('No matching loads', { exact: true })).toBeVisible();
  await fromDate.click();
  await ceo.getByRole('gridcell', { name: formatDayUS(workDay) }).click();
  await toDate.click();
  await ceo.getByRole('gridcell', { name: formatDayUS(workDay) }).click();
  await expect(load).toBeVisible();
  await ceo.setViewportSize({ width: 390, height: 844 });
  const card = ceo.getByRole('article').filter({ hasText: 'LD-CEO-8D' });
  await expect(card.getByText('TR-CEO-8D')).toHaveClass(/text-danger/);
  await expect(card.getByText('LOT PU date')).toBeVisible();
  await expect(card.getByText('LOT Del date')).toBeVisible();
  await expect(filters.getByText('Gross date from', { exact: true })).toBeVisible();
  await expect(filters.getByText('Gross date to', { exact: true })).toBeVisible();
  await expect(filters.getByText('Dispatcher', { exact: true })).toBeVisible();
  await filters.getByRole('button', { name: 'Clear filters' }).click();
  await expect(fromDate).toHaveText('Any date');
  await expect(toDate).toHaveText('Any date');
  await expect(dispatcher).toHaveText('All dispatchers');
  await executive.close();
});

test('SHEET mode: banner for everyone, editing disabled, back to NORMAL', async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const user = await (await browser.newContext()).newPage();
  await login(admin, 'admin');
  await login(user, 'dave');
  await admin.getByRole('link', { name: 'Admin' }).click();
  await admin.getByRole('tab', { name: 'Mode' }).click();
  await admin.getByRole('button', { name: 'Switch to SHEET mode' }).click();
  await admin.getByRole('button', { name: 'Switch', exact: true }).click();
  await expect(admin.getByTestId('mode-value')).toHaveText('SHEET');
  await expect(user.getByTestId('sheet-banner')).toBeVisible();
  await expect(user.getByTestId('sheet-banner')).not.toContainText('MODE-001');
  await expect(admin.getByTestId('sheet-banner')).toContainText('MODE-001');
  await expect(cell(user, 'T005', 'load')).toHaveAttribute('aria-readonly', 'true');
  // A person edits the Sheet; the board ingests it.
  await user.request.post('/__test/today', {
    data: { truck_id: 'T005', col: 'G', value: 'typed in sheet' },
  });
  await user.request.post('/__test/today', {
    data: { truck_id: 'T005', col: 'S', value: 'TR-005' },
  });
  await user.request.post('/__test/read');
  await expect(cell(user, 'T005', 'load')).toContainText('typed in sheet');
  await admin.getByRole('button', { name: 'Back to NORMAL' }).click();
  await admin.getByRole('button', { name: 'Switch', exact: true }).click();
  await expect(user.getByTestId('sheet-banner')).toHaveCount(0);
});

test('Gross: a dispatcher sees and edits only own drivers; updaters see no Gross; admin and CEO edit', async ({
  browser,
}) => {
  const open = async (u: string) => {
    const page = await (await browser.newContext()).newPage();
    await login(page, u);
    await page.getByRole('link', { name: 'Gross', exact: true }).click();
    await expect(page.getByTestId('gross-table')).toBeVisible();
    return page;
  };
  const saved = (page: Page, text: string) =>
    expect
      .poll(async () =>
        (await page.request.get('/api/gross')).json().then((w) => JSON.stringify(w.entries)),
      )
      .toContain(text);
  const editLoad = async (page: Page, truck: string, load: string) => {
    await page
      .getByRole('button', { name: new RegExp(`^Load details ${truck} `) })
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: /Load details/ });
    await dialog.getByLabel('Load ID', { exact: true }).fill(load);
    await dialog.getByLabel('Trailer ID', { exact: true }).fill('TR-GROSS');
    await dialog.getByRole('textbox', { name: 'Deadhead miles', exact: true }).fill('10');
    await dialog.getByRole('textbox', { name: 'Loaded miles', exact: true }).fill('150');
    await dialog.getByRole('button', { name: 'Save load details' }).click();
    await expect(dialog).toHaveCount(0);
  };

  // magnus (MAGNUS group: T001) edits his own truck; FRANK's T002 is not shown at all.
  const magnus = await open('magnus');
  expect(await magnus.locator('th').nth(2).textContent()).toMatch(/^Mon/);
  // Glass dropdown (not a native select): open it and pick the option.
  await magnus.getByRole('combobox', { name: 'Show group' }).click();
  await magnus.getByRole('option', { name: 'All groups' }).click();
  await expect(magnus.getByRole('combobox', { name: 'Show group' })).toContainText('All groups');
  const amount = magnus.locator('input[aria-label^="Amount T001"]').first();
  await amount.fill('1001');
  await amount.press('Enter');
  await editLoad(magnus, 'T001', 'LD-magnus');
  await saved(magnus, 'LD-magnus');
  const [amountBox, statusBox, loadBox] = await Promise.all([
    amount.boundingBox(),
    magnus
      .getByRole('combobox', { name: /^Day status T001 / })
      .first()
      .boundingBox(),
    magnus
      .getByRole('button', { name: /^Load details T001 / })
      .first()
      .boundingBox(),
  ]);
  expect(amountBox).not.toBeNull();
  expect(statusBox?.width).toBe(amountBox?.width);
  expect(loadBox?.width).toBe(amountBox?.width);
  await expect(magnus.locator('input[aria-label^="Amount T002"]')).toHaveCount(0);
  await expect(magnus.locator('tr[data-truck="T002"]')).toHaveCount(0);

  // an updater has no Gross: no link, the address leads back to the board, the API refuses
  const dave = await (await browser.newContext()).newPage();
  await login(dave, 'dave');
  await expect(dave.getByRole('link', { name: 'Gross', exact: true })).toHaveCount(0);
  await dave.goto('/gross');
  await expect(dave).toHaveURL(/\/board/);
  expect((await dave.request.get('/api/gross')).status()).toBe(403);

  // admin and CEO edit any group
  for (const u of ['admin', 'ceo']) {
    const page = await open(u);
    await editLoad(page, 'T006', `LD-${u}`);
    await saved(page, `LD-${u}`);
  }
});

test('Glass board: hero, cards, list; a hotkey in the truck panel changes the status', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.getByLabel('Username').fill('magnus');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('glass-board')).toBeVisible();
  await expect(page.getByTestId('hero')).toContainText('on the road');
  await expect(page.getByTestId('waiting')).toContainText('Waiting for load');
  await page.getByRole('tab', { name: 'Off duty' }).click();
  await expect(page.locator('[data-testid="truck-list"] [data-truck]').first()).toBeVisible();
  await page.getByRole('tab', { name: 'All', exact: true }).click();
  // T001 is MAGNUS's truck: open it and press "i" (ENROUTE).
  await page.locator('[data-testid="truck-list"] [data-truck="T001"]').click();
  await expect(page.getByTestId('truck-panel')).toBeVisible();
  await page.keyboard.press('i');
  await expect(
    page.locator('[data-testid="truck-list"] [data-truck="T001"] [data-status]'),
  ).toHaveAttribute('data-status', 'ENROUTE');
  await expect.poll(() => sheetCell(page, 'T001', 'F')).toBe('ENROUTE');
});

test('CEO starts on the dashboard; history and drivers pages; admin metrics', async ({
  browser,
}) => {
  const ceo = await (await browser.newContext()).newPage();
  await ceo.goto('/');
  await ceo.getByLabel('Username').fill('ceo');
  await ceo.getByLabel('Password', { exact: true }).fill(PW);
  await ceo.getByRole('button', { name: 'Sign in' }).click();
  await expect(ceo.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(ceo.locator('[data-tile="Trucks"]')).toContainText('55');
  await expect(ceo.locator('[data-plan="Plan last week"]')).toContainText('Below');
  await ceo.getByRole('link', { name: 'Gross history' }).click();
  await expect(ceo.getByTestId('history-groups')).toBeVisible();
  await ceo.getByRole('button', { name: 'Last 90 days' }).click();
  await expect(ceo.getByTestId('history-groups').locator('tbody tr').first()).toContainText('$');
  await ceo.getByRole('link', { name: 'Drivers' }).click();
  await expect(ceo.getByTestId('fleet')).toContainText('Driver 1');
  await expect(ceo.getByRole('link', { name: 'Alerts', exact: true })).toHaveCount(0);
  await ceo.goto('/admin?tab=sync');
  await expect(ceo.getByRole('tab', { name: 'Users', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(ceo.getByRole('tab', { name: 'Sync and logs' })).toHaveCount(0);
  // a dispatcher has none of these pages
  const magnus = await (await browser.newContext()).newPage();
  await login(magnus, 'magnus');
  await expect(magnus.getByRole('link', { name: 'Dashboard' })).toHaveCount(0);
  await expect(magnus.getByRole('link', { name: 'Alerts', exact: true })).toHaveCount(0);
  await magnus.goto('/alerts');
  await expect(magnus).toHaveURL(/\/board$/);
  await magnus.goto('/dashboard');
  await expect(magnus.getByTestId('glass-board')).toBeVisible();
  expect(new URL(magnus.url()).pathname).toBe('/board');

  const admin = await (await browser.newContext()).newPage();
  await admin.route('**/api/alerts', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 1,
            code: 'SYNC-004',
            level: 'critical',
            message: 'Sync failed.',
            detail: 'Test diagnostic',
            created_at: new Date().toISOString(),
            acked_at: null,
          },
        ],
      },
    }),
  );
  await login(admin, 'admin');
  await expect(admin.getByTestId('critical-banner')).toContainText('SYNC-004');
  await admin.getByRole('link', { name: 'Alerts', exact: true }).click();
  await expect(admin.getByText('Test diagnostic')).toBeVisible();
  await admin.goto('/admin?tab=metrics');
  await expect(admin.getByTestId('metrics')).toContainText('NORMAL');
  await expect(admin.locator('[data-metric="Latency p95"]')).toContainText('ms');
  await admin.context().clearCookies();
  await admin
    .getByRole('link', { name: 'Yesterday', exact: true })
    .click({ timeout: 3000 })
    .catch(() => undefined);
  await expect(admin.getByText('(AUTH-003)', { exact: true })).toBeVisible();
  await admin.getByRole('button', { name: 'Sign in again' }).click();
  await expect(admin.getByLabel('Username')).toBeVisible();
});

test('only Admin and CEO see Upcoming, and staff boards follow a truck leaving and returning', async ({
  browser,
}) => {
  const upcoming = { name: /^Upcoming/ };
  const staff: Page[] = [];
  for (const username of ['magnus', 'dave', 'avazbek']) {
    const page = await (await browser.newContext()).newPage();
    staff.push(page);
    await login(page, username);
    await expect(page.getByRole('button', upcoming)).toHaveCount(0);
    await expect(page.getByText('UPCOMING', { exact: true })).toHaveCount(0);
    await page.goto('/board?view=sheet&group=UPCOMING');
    await expect(page).toHaveURL(/\/board\?view=sheet$/);
    const status = cell(page, 'T001', 'status');
    await status.click();
    const picker = page.getByRole('listbox', { name: 'Status' });
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('option', { name: /UPCOMING/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
  }

  const admin = await (await browser.newContext()).newPage();
  const ceo = await (await browser.newContext()).newPage();
  for (const [page, username] of [
    [admin, 'admin'],
    [ceo, 'ceo'],
  ] as const) {
    await login(page, username);
    await expect(
      page.getByTestId('board-grid').locator('[data-status="UPCOMING"]').first(),
    ).toBeVisible();
  }
  const dispatchTeam = { name: 'Dispatch team', exact: true };
  await expect(ceo.getByRole('button', dispatchTeam)).toHaveCount(0);
  await expect(ceo.getByRole('button', upcoming)).toHaveCount(0);
  await expect(admin.getByRole('button', dispatchTeam)).toBeVisible();
  await expect(staff[0]!.getByRole('button', dispatchTeam)).toBeVisible();
  await admin.getByRole('button', upcoming).click();
  await expect(admin.getByRole('heading', { name: 'Upcoming', exact: true })).toBeVisible();

  await admin.goto('/board?view=sheet');
  const status = cell(admin, 'T001', 'status');
  const previous = await status.locator('[data-status]').getAttribute('data-status');
  await status.click();
  await admin.keyboard.press('y');
  await expect(status).toContainText('UPCOMING');
  for (const page of staff) await expect(cell(page, 'T001', 'status')).toHaveCount(0);

  await status.click();
  await admin.locator(`[role="option"] [data-status="${previous}"]`).click();
  for (const page of staff) await expect(cell(page, 'T001', 'status')).toBeVisible();
});

test('CEO panels handle a gateway outage without showing diagnostic cards', async ({ browser }) => {
  const ceo = await (await browser.newContext()).newPage();
  await login(ceo, 'ceo');
  const gateway = {
    status: 502,
    contentType: 'text/html',
    body: '<h1>502 Bad Gateway</h1>',
    headers: { 'x-request-id': 'test-gateway-failure' },
  };
  for (const { path, endpoint, title, loaded } of [
    { path: '/dashboard', endpoint: 'dashboard', title: 'Dashboard', loaded: 'dashboard' },
    {
      path: '/gross/history',
      endpoint: 'gross/history',
      title: 'Gross history',
      loaded: 'history',
    },
    { path: '/fleet', endpoint: 'ref/dispatchers', title: 'Drivers', loaded: 'fleet' },
  ]) {
    let unavailable = true;
    const request = `**/api/${endpoint}*`;
    await ceo.route(request, (route) => (unavailable ? route.fulfill(gateway) : route.continue()));
    await ceo.goto(path);
    await expect(
      ceo.getByText('This page is temporarily unavailable.', { exact: true }),
    ).toBeVisible();
    await expect(ceo.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(ceo.getByTestId('diagnostic-error')).toHaveCount(0);
    await expect(ceo.getByText(/502|SYS-001|test-gateway-failure/)).toHaveCount(0);
    unavailable = false;
    await ceo.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(ceo.getByTestId(loaded)).toBeVisible();
    await ceo.unroute(request);
  }

  const admin = await (await browser.newContext()).newPage();
  await login(admin, 'admin');
  await admin.route('**/api/dashboard*', (route) => route.fulfill(gateway));
  await admin.goto('/dashboard');
  const card = admin.getByTestId('diagnostic-error');
  await expect(card).toContainText('SYS-001');
  await expect(card).toContainText('HTTP 502');
  await expect(card).toContainText('test-gateway-failure');
});

test('forced password change and direct sign-in after a staff session expires', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Username').fill('newbie');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Please set a new password before you continue.')).toBeVisible();
  await page.getByLabel('Current (temporary) password', { exact: true }).fill(PW);
  await page.getByLabel('New password', { exact: true }).fill('a-new-strong-password');
  await page.getByLabel('Repeat new password', { exact: true }).fill('a-new-strong-password');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByTestId('glass-board')).toBeVisible();
  // Cookie removed (as when the session expires): the next request shows the expired page.
  await page.context().clearCookies();
  // Any request now fails with AUTH-003: opening another page makes one for sure, unless a
  // background request (the live stream connecting) got there first and the link is gone.
  // (newbie is an updater: no Gross link; Yesterday is there for every role.)
  await page
    .getByRole('link', { name: 'Yesterday', exact: true })
    .click({ timeout: 3000 })
    .catch(() => undefined);
  await expect(page.getByText('Your session has expired. Please sign in again.')).toBeVisible();
  await expect(page.getByText('AUTH-003', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign in again' })).toHaveCount(0);
  await expect(page.getByLabel('Username')).toBeVisible();
});

test('phone: menu drawer, truck sheet, Gross by day; no sideways page scroll', async ({
  browser,
}) => {
  const { devices } = await import('@playwright/test');
  const page = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
  await page.goto('/');
  await page.getByLabel('Username').fill('magnus');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('glass-board')).toBeVisible();
  const noSideScroll = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(await noSideScroll()).toBe(true);

  // A truck opens as a bottom sheet; Esc closes it.
  await page.locator('[data-testid="truck-list"] [data-truck="T001"]').click();
  await expect(page.getByTestId('truck-panel')).toBeVisible();
  await expect(page.getByTestId('truck-panel')).toHaveAttribute('role', 'dialog');
  await page.getByRole('button', { name: 'Edit load details' }).tap();
  const loadDialog = page.getByRole('dialog', { name: /Load details/ });
  await expect(loadDialog).toBeVisible();
  await expect(
    loadDialog.getByRole('textbox', { name: 'Loaded miles', exact: true }),
  ).toBeDisabled();
  expect(await noSideScroll()).toBe(true);
  await loadDialog.getByRole('button', { name: 'Cancel' }).tap();
  await expect(loadDialog).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('truck-panel')).toHaveCount(0);

  // The sidebar opens as a drawer from the menu button and closes on navigation.
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu).toBeVisible();
  await menu.getByRole('link', { name: 'Gross', exact: true }).click();
  await expect(menu).toBeHidden();

  // Gross on a phone: one day at a time, large fields.
  await expect(page.getByTestId('gross-days')).toBeVisible();
  expect(await noSideScroll()).toBe(true);
  const amount = page.locator('input[aria-label^="Amount T001"]');
  await expect(amount).toHaveCount(1);
  await amount.fill('777');
  await amount.press('Enter');
  await expect
    .poll(async () =>
      (await page.request.get('/api/gross')).json().then((w) => JSON.stringify(w.entries)),
    )
    .toContain('777');
});
