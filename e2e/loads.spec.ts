import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { Datatruck } from '../apps/server/src/core/datatruck';
import { makeApi, ORIGIN, PW } from '../apps/server/test/api-harness';

test('clicking the Load ID opens its exact Datatruck order in a new tab', async ({
  context,
  page,
}) => {
  const api = await makeApi(resolve('apps/web/dist'));
  const loadId = 'ARC/52 & A';
  const detailUrl = 'https://app.datatruck.io/load-management/load-detail/987';
  try {
    api.ctx.db
      .prepare("INSERT INTO archive_weeks VALUES ('2026-10-26','archive',8000,1,700)")
      .run();
    api.ctx.db
      .prepare(
        `INSERT INTO archive_entries(week, work_day, grp, driver, unit, amount, load_ref)
       VALUES ('2026-10-26','2026-10-28','Magnus','Archive Driver','99',700,?)`,
      )
      .run(loadId);
    // Only Datatruck is simulated. The board handles the click, session, lookup and redirect.
    api.ctx.datatruck = new Datatruck('test-workspace', 'test-token', undefined, async (url) => {
      const query = new URL(String(url)).searchParams.get('filter') ?? '[]';
      expect(JSON.parse(query)).toEqual([{ column: 'load_id', value: loadId, contains: 'is' }]);
      return Response.json({ count: 1, results: [{ id: 987, load_id: loadId }] });
    });
    // Playwright only intercepts the first request in an HTTP redirect chain. Read the real
    // redirect and start a fresh navigation so the external page below stays entirely local.
    await context.route('**/api/loads/datatruck?*', async (route) => {
      const response = await route.fetch({ maxRedirects: 0 });
      expect(response.status()).toBe(302);
      expect(response.headers().location).toBe(detailUrl);
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        headers: { refresh: `0; url=${response.headers().location}` },
        body: '',
      });
    });
    await context.route('https://app.datatruck.io/**', (route) =>
      route.fulfill({ contentType: 'text/plain', body: 'Datatruck order fixture' }),
    );
    const origin = await api.app.listen({ port: 0, host: '127.0.0.1' });
    const login = await context.request.post(`${origin}/api/auth/login`, {
      headers: { origin: ORIGIN },
      data: { username: 'ceo', password: PW },
    });
    expect(login.ok()).toBe(true);
    // An old bookmark must also lead to the single list, including archived loads.
    await page.goto(`${origin}/loads?source=board`);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const link = page.getByRole('link', { name: `Open load ${loadId} in Datatruck (new tab)` });
      const [tab] = await Promise.all([
        page.waitForEvent('popup'),
        link.getByText(loadId, { exact: true }).click(),
      ]);
      await expect(tab).toHaveURL(detailUrl);
      await expect(tab.locator('body')).toHaveText('Datatruck order fixture');
      await expect(page.getByRole('heading', { name: 'Loads', exact: true })).toBeVisible();
      await tab.close();
    }
  } finally {
    await page.close();
    await api.app.close();
    api.ctx.db.close();
  }
});
