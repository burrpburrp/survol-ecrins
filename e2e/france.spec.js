import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 150_000 }); // le départ attend le chargement du paysage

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

const { readFileSync } = await import('node:fs');
const relief = readFileSync(new URL('./fixtures/relief.bil', import.meta.url));
const ortho = readFileSync(new URL('./fixtures/ortho.jpg', import.meta.url));
const cors = { 'access-control-allow-origin': '*' };
// Surface (MNS) = relief + un arbre de 12 m dans un coin de chaque carré : de quoi en planter un.
const surface = (() => {
  const b = Buffer.from(relief);
  const n = Math.round(Math.sqrt(b.length / 4));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const d = Math.hypot(i - 60, j - 60);
    if (d <= 3) b.writeFloatLE(b.readFloatLE((j * n + i) * 4) + 12 * (1 - 0.6 * (d / 3) ** 2), (j * n + i) * 4);
  }
  return b;
})();

/** Faux IGN : relief, orthophoto, géocodage vide. */
async function fakeIgn(context) {
  await context.route(/data\.geopf\.fr/, (route) => {
    const url = decodeURIComponent(route.request().url());
    if (/geocodage/.test(url)) return route.fulfill({ status: 200, body: '{"features":[]}', contentType: 'application/json', headers: cors });
    if (/x-bil/.test(url)) return route.fulfill({ status: 200, body: /_MNS_/.test(url) ? surface : relief, contentType: 'image/x-bil;bits=32', headers: cors });
    if (/wfs/.test(url) && /detail_orographique/.test(url)) {
      // Un sommet nommé au centre de chaque carré de noms demandé.
      const [e0, n0, e1, n1] = url.match(/BBOX\(geometrie,([^']+),'EPSG/)[1].split(',').map(Number);
      const f = { type: 'Feature', properties: { toponyme: `Pic ${e0 / 10000}-${n0 / 10000}`, nature: 'Pic', importance: '1' }, geometry: { type: 'Point', coordinates: [(e0 + e1) / 2, (n0 + n1) / 2] } };
      return route.fulfill({ status: 200, body: JSON.stringify({ type: 'FeatureCollection', features: [f] }), contentType: 'application/json', headers: cors });
    }
    if (/wfs/.test(url) && !/batiment/.test(url)) {
      return route.fulfill({ status: 200, body: '{"type":"FeatureCollection","features":[]}', contentType: 'application/json', headers: cors });
    }
    if (/wfs/.test(url)) {
      // Un bâtiment de 20 m au centre de chaque carré demandé.
      const [x0, y0, x1, y1] = url.match(/BBOX=([^&]+)/)[1].split(',').map(Number);
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const ring = [[cx - 10, cy + 10], [cx + 10, cy + 10], [cx + 10, cy - 10], [cx - 10, cy - 10], [cx - 10, cy + 10]];
      const body = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }] });
      return route.fulfill({ status: 200, body, contentType: 'application/json', headers: cors });
    }
    return route.fulfill({ status: 200, body: ortho, contentType: 'image/jpeg', headers: cors });
  });
}

test('France : vol depuis l’adresse, sans destinations', async ({ page, context }) => {
  await fakeIgn(context);
  const errors = collectErrors(page);
  await page.goto('/france/?lat=45&lon=6.3&cap=90&h=600&stride=16');
  await expect(page.locator('#start')).toBeHidden({ timeout: 60_000 }); // décollage automatique
  await expect(page.locator('#hud-alt')).toHaveText(/^\d[\d\s ]* m$/);
  await expect(page.locator('#dest')).toBeHidden();
  expect(await page.evaluate(() => Math.round(window.__sim.glider.heading * 180 / Math.PI))).toBe(90);
  // Vol bien au-delà d'une racine (131 km) : des carrés arrivent toujours.
  await page.evaluate(() => { window.__sim.glider.x += 200000; });
  await expect.poll(() => page.evaluate(() => window.__sim.visibleCount()), { timeout: 60_000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('France : bâtiments et arbres en volume près du planeur en vol bas, coupés par ?objets=0', async ({ page, context }) => {
  await fakeIgn(context);
  const errors = collectErrors(page);
  const built = () => page.evaluate(() => [...window.__sim.tiles.ready.values()].filter((t) => t.objects?.count > 0).length);
  await page.goto('/france/?lat=45&lon=6.3&cap=90&h=150&stride=16');
  await expect(page.locator('#start')).toBeHidden({ timeout: 100_000 });
  await expect.poll(built, { timeout: 60_000 }).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.__sim.treeCount()), { timeout: 60_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__sim.treesVisible())).toBe(true);
  await page.goto('/france/?lat=45&lon=6.3&cap=90&h=150&stride=16&objets=0');
  await expect(page.locator('#start')).toBeHidden({ timeout: 100_000 });
  expect(await built()).toBe(0);
  expect(errors).toEqual([]);
});

test('France : touche i, noms des sommets demandés à la BD TOPO autour du planeur', async ({ page, context }) => {
  await fakeIgn(context);
  const errors = collectErrors(page);
  await page.goto('/france/?lat=45&lon=6.3&cap=90&h=600&stride=16');
  await expect(page.locator('#start')).toBeHidden({ timeout: 100_000 });
  await page.keyboard.press('i');
  await expect.poll(() => page.evaluate(() => window.__sim.labelCount()), { timeout: 30_000 }).toBeGreaterThan(3);
  await expect.poll(() => page.evaluate(() => window.__sim.shownLabels().length), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(page.locator('#labels')).toContainText('Pic');
  expect(errors).toEqual([]);
});

test('France : « Changer de lieu » ramène à la carte', async ({ page, context }) => {
  await fakeIgn(context);
  await page.goto('/france/?lat=45&lon=6.3&stride=16');
  await expect(page.locator('#start')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Changer de lieu' }).click();
  await expect(page).toHaveURL(/depuis=45\.0\d*,6\.3/);
});

test('France : carte de départ, clic, Décoller', async ({ page, context }) => {
  await fakeIgn(context);
  const errors = collectErrors(page);
  await page.goto('/france/?stride=16');
  await expect(page.getByRole('heading', { name: 'Où voulez-vous décoller ?' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Relief LiDAR HD (très précis)')).toBeVisible();
  await page.waitForFunction(() => window.__map?.loaded(), null, { timeout: 30_000 });
  const box = await page.locator('#ch-map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const go = page.getByRole('button', { name: 'Décoller' });
  await expect(go).toBeVisible();
  await page.getByRole('button', { name: '1 500 m' }).click();
  // Le paysage du départ se prépare pendant le choix ; le vol le retrouve ensuite dans le cache.
  await expect(page.locator('#ch-prep')).toHaveText('Paysage prêt pour le décollage', { timeout: 90_000 });
  await go.click();
  await expect(page).toHaveURL(/lat=4\d\.\d+&lon=-?\d+\.\d+&cap=0&h=1500/);
  await expect(page.locator('#start')).toBeHidden({ timeout: 60_000 });
  await expect(page.locator('#hud-alt')).toHaveText(/^\d[\d\s ]* m$/);
  // Retour à la carte : le point actuel est posé ; « Choisir un autre point » montre les derniers départs.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Décoller' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Choisir un autre point' }).click();
  await expect(page.getByRole('heading', { name: 'Derniers départs' })).toBeVisible();
  await expect(page.locator('.ch-recent button')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('France : point hors zone dans l’adresse → carte avec message', async ({ page, context }) => {
  await fakeIgn(context);
  await page.goto('/france/?lat=40.4&lon=-3.7');
  await expect(page.getByText('Choisissez un point en France ou sur ses côtes.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Décoller' })).toHaveCount(0);
});
