import { expect, test } from '@playwright/test';

function collectErrors(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test('la page France s’ouvre', async ({ page, context }) => {
  await context.route(/data\.geopf\.fr/, (route) => route.fulfill({ status: 404, body: '' }));
  const errors = collectErrors(page);
  await page.goto('/france/');
  await expect(page).toHaveTitle('Survol de la France');
  expect(errors.filter((e) => !/404|Failed to load resource/.test(e))).toEqual([]);
});
