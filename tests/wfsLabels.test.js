import { describe, expect, test } from 'vitest';
import { initFrame } from '../src/geo/frame.js';
import { parseLabels, kindAndReach, anchorL93, createWfsLabels, labelsUrl, LAYERS, CELL } from '../src/labels/wfsLabels.js';

initFrame({ cx: 900000, cy: 6500000, grid: { e0: 834464, n0: 6565536, size: 131072, roots: null } });
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

const fc = (features) => ({ type: 'FeatureCollection', features });
const pt = (e, n, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [e, n] } });
const square = (e, n, s, props) => ({ type: 'Feature', properties: props, geometry: { type: 'MultiPolygon', coordinates: [[[[e, n], [e + s, n], [e + s, n + s], [e, n + s], [e, n]]]] } });

describe('noms BD TOPO', () => {
  test('genre et portée selon la nature et l’importance ; le reste est ignoré', () => {
    expect(kindAndReach('Pic', '1')).toEqual(['sommet', 40]);
    expect(kindAndReach('Sommet', '4')).toEqual(['sommet', 8]);
    expect(kindAndReach('Col', '4')).toEqual(['col', 10]);
    expect(kindAndReach('Lieu-dit habité', '2')).toEqual(['village', 15]);
    expect(kindAndReach('Glacier, névé', '4')).toEqual(['glacier', 8]);
    expect(kindAndReach('Refuge', '3')).toEqual(['refuge', 8]);
    expect(kindAndReach('Vallée', '4')).toBeNull();
  });

  test('un lac (polygone) est placé en son centre, un sommet sur son point, repère local', () => {
    expect(anchorL93(square(1000, 2000, 100).geometry)).toEqual([1050, 2050]);
    const l = parseLabels(fc([
      pt(900100, 6500200, { toponyme: 'Pic du Says', nature: 'Pic', importance: '3' }),
      square(901000, 6501000, 200, { toponyme: 'Lac Bleu', nature: 'Lac', importance: '5' }),
      pt(900000, 6500000, { toponyme: null, nature: 'Pic', importance: '3' }),
      pt(900000, 6500000, { toponyme: 'Vallon', nature: 'Vallée', importance: '3' }),
    ]));
    expect(l).toEqual([
      { name: 'Pic du Says', kind: 'sommet', alt: null, reach: 15000, x: 100, z: -200 },
      { name: 'Lac Bleu', kind: 'lac', alt: null, reach: 4000, x: 1100, z: -1100 },
    ]);
  });

  test('l’adresse filtre par emprise, toponyme et nature', () => {
    const u = decodeURIComponent(labelsUrl(LAYERS[0], [1, 2, 3, 4]).replace(/\+/g, ' '));
    expect(u).toContain('TYPENAMES=BDTOPO_V3:detail_orographique');
    expect(u).toContain("BBOX(geometrie,1,2,3,4,'EPSG:2154') AND toponyme IS NOT NULL AND nature IN");
  });
});

describe('createWfsLabels', () => {
  test('charge chaque carré proche une seule fois, quatre couches par carré, et rend les noms', async () => {
    const urls = [];
    const fetch = async (url) => {
      urls.push(url);
      const body = /detail_orographique/.test(url) && decodeURIComponent(url).includes('BBOX(geometrie,900000,6500000,')
        ? fc([pt(900500, 6500500, { toponyme: 'Pic A', nature: 'Pic', importance: '2' })]) : fc([]);
      return { ok: true, json: async () => body };
    };
    const w = createWfsLabels({ fetch });
    w.update(500, -500); // L93 900500, 6500500
    await flush();
    const n = urls.length;
    expect(n % 4).toBe(0);
    expect(n / 4).toBeGreaterThanOrEqual(9); // rayon 25 km, carrés de 10 km
    expect(n / 4).toBeLessThanOrEqual(36);
    expect(w.update(500, -500).map((l) => l.name)).toEqual(['Pic A']);
    await flush();
    expect(urls.length).toBe(n);
    expect(CELL).toBe(10000);
  });

  test('un carré en échec est retenté 30 s plus tard, pas avant', async () => {
    let t = 0;
    let calls = 0;
    const w = createWfsLabels({ fetch: async () => { calls++; return { ok: false, status: 429 }; }, now: () => t });
    w.update(0, 0); await flush();
    const first = calls;
    w.update(0, 0); await flush();
    expect(calls).toBe(first);
    t = 31000;
    w.update(0, 0); await flush();
    expect(calls).toBe(first * 2);
  });
});
