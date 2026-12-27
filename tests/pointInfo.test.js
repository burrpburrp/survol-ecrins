import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { describePoint } from '../src/choose/pointInfo.js';

const reverse = JSON.parse(readFileSync(new URL('./fixtures/reverse-gavarnie.json', import.meta.url), 'utf8'));
const bil = (v) => { const b = new ArrayBuffer(16); const d = new DataView(b); for (let i = 0; i < 4; i++) d.setFloat32(i * 4, v, true); return b; };

/** Faux IGN : valeur de relief par couche (absente → -99999). */
function fakeIgn(values) {
  return vi.fn(async (url) => {
    if (url.includes('/geocodage/')) return { ok: true, json: async () => reverse };
    const layer = Object.keys(values).find((k) => url.includes(k));
    return { ok: true, arrayBuffer: async () => bil(layer ? values[layer] : -99999) };
  });
}

describe('fiche du point choisi', () => {
  it('LiDAR présent → « LiDAR HD (50 cm) » et altitude', async () => {
    const p = await describePoint(42.73, -0.0097, { fetch: fakeIgn({ 'LIDAR-HD_MNT': 1375.4, HIGHRES: 1370, SRTM3: 1360 }) });
    expect(p).toEqual({ name: 'Gavarnie', sub: 'Gavarnie-Gèdre, Hautes-Pyrénées', ground: 1375, quality: 'LiDAR HD (50 cm)' });
  });
  it('seulement le relief IGN standard', async () => {
    const p = await describePoint(42.73, -0.0097, { fetch: fakeIgn({ HIGHRES: 812, SRTM3: 800 }) });
    expect(p).toMatchObject({ ground: 812, quality: 'IGN standard' });
  });
  it('seul SRTM à 0 → « Mer », sol 0', async () => {
    const p = await describePoint(43.2, 3.6, { fetch: fakeIgn({ SRTM3: 0 }) });
    expect(p).toMatchObject({ ground: 0, quality: 'Mer' });
  });
  it('seul SRTM au-dessus de 1 m → approximatif', async () => {
    const p = await describePoint(46.2, 7.5, { fetch: fakeIgn({ SRTM3: 2100 }) });
    expect(p).toMatchObject({ ground: 2100, quality: 'approximatif (hors de France)' });
  });
  it('fetch en échec → « Point choisi »', async () => {
    const p = await describePoint(45, 6, { fetch: vi.fn(async () => { throw new TypeError('réseau'); }) });
    expect(p).toEqual({ name: 'Point choisi', sub: '', ground: null, quality: null });
  });
});

it('chaque appel de la fiche a un délai maximal', async () => {
  const fetch = fakeIgn({ SRTM3: 0 });
  await describePoint(43.2, 3.6, { fetch });
  expect(fetch.mock.calls.length).toBeGreaterThan(1);
  for (const c of fetch.mock.calls) expect(c[1]?.signal).toBeInstanceOf(AbortSignal);
});

it('pleine mer : SRTM sans données → « Mer », sol 0', async () => {
  const p = await describePoint(42.4, 4.2, { fetch: fakeIgn({}) });
  expect(p).toMatchObject({ ground: 0, quality: 'Mer' });
});
