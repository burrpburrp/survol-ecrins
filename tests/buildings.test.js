import { describe, expect, test } from 'vitest';
import { parseBuildings, buildingMask, buildBuildings, inRing, buildTrees, DENSE_FOREST } from '../src/objects/buildings.js';

const n = 33;
const size = 64; // 2 m entre échantillons
const bbox = [1000 - 1, 2000 - 64 - 1, 1000 + 64 + 1, 2000 + 1]; // étendue d'un demi-pas

/** Bâtiment carré de 10 m (5 échantillons) dont le coin nord-ouest est à (e, n) en Lambert-93. */
const square = (e, nn, w = 10) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[e, nn], [e + w, nn], [e + w, nn - w], [e, nn - w], [e, nn]]] } });

describe('parseBuildings', () => {
  test('Lambert-93 → grille : le premier échantillon est le coin nord-ouest du carré', () => {
    const [ring] = parseBuildings({ features: [square(1000, 2000)] }, bbox, n);
    expect(ring[0]).toEqual([0, 0]);
    expect(ring[2]).toEqual([5, 5]); // 10 m à l'est et 10 m au sud = 5 échantillons
  });
  test('multipolygones et géométries vides', () => {
    const multi = { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [square(1010, 1990).geometry.coordinates, square(1030, 1970).geometry.coordinates] } };
    expect(parseBuildings({ features: [multi, { geometry: null }] }, bbox, n)).toHaveLength(2);
    expect(parseBuildings(null, bbox, n)).toEqual([]);
  });
});

describe('buildingMask', () => {
  test('marque les échantillons dans l\'emprise, pas les autres', () => {
    const rings = parseBuildings({ features: [square(1010, 1990)] }, bbox, n); // i, j de 5 à 10
    const m = buildingMask(rings, n);
    expect(m[7 * n + 7]).toBe(1); // emprise n° 0 → 1
    expect(m[3 * n + 3]).toBe(0);
    expect(m[7 * n + 12]).toBe(0);
    expect(inRing(7.5, 7.5, rings[0])).toBe(true);
  });
});

describe('buildBuildings', () => {
  // Sol nu à 100 m ; surface : toit à 109 m sur le bâtiment, un arbre de 12 m ailleurs.
  const mnt = new Float32Array(n * n).fill(100);
  const mns = new Float32Array(n * n).fill(100);
  for (let j = 5; j <= 10; j++) for (let i = 5; i <= 10; i++) mns[j * n + i] = 109;
  mns[20 * n + 20] = 112;
  const rings = parseBuildings({ features: [square(1010, 1990)] }, bbox, n);
  const b = buildBuildings({ mns, mnt, rings, n, size });

  test('sol nu sous l\'emprise, relief de surface ailleurs (l\'arbre reste)', () => {
    expect(b.display[7 * n + 7]).toBe(100);
    expect(b.display[20 * n + 20]).toBe(112);
    expect(b.count).toBe(1);
  });

  test('toit à l\'altitude du relief de surface, aux coordonnées du carré', () => {
    const ys = [];
    for (let k = 1; k < b.roofs.position.length; k += 3) ys.push(b.roofs.position[k]);
    expect(ys.length).toBeGreaterThan(0);
    for (const y of ys) expect(y).toBeCloseTo(109, 5);
    const xs = [];
    for (let k = 0; k < b.roofs.position.length; k += 3) xs.push(b.roofs.position[k]);
    expect(Math.min(...xs)).toBe(10); // i = 5 → 10 m
    expect(Math.max(...xs)).toBe(20);
    expect(b.roofs.uv.length / 2).toBe(b.roofs.position.length / 3);
    // Le toit va jusqu'aux murs, sans déborder.
    const zs = [];
    for (let k = 2; k < b.roofs.position.length; k += 3) zs.push(b.roofs.position[k]);
    expect(Math.min(...zs)).toBeCloseTo(10, 5);
    expect(Math.max(...zs)).toBeCloseTo(20, 5);
  });

  test('bâtiment plus petit qu\'un échantillon : toit plat quand même', () => {
    const tiny = parseBuildings({ features: [square(1031, 1969, 1)] }, bbox, n);
    const t = buildBuildings({ mns, mnt, rings: tiny, n, size });
    expect(t.count).toBe(1);
    expect(t.roofs.position.length).toBeGreaterThan(0);
  });

  test('murs du sol nu (un peu dessous) jusqu\'au toit, normales vers l\'extérieur', () => {
    const p = b.walls.position;
    let lo = Infinity, hi = -Infinity;
    for (let k = 1; k < p.length; k += 3) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); }
    expect(lo).toBeCloseTo(99.7, 5);
    expect(hi).toBeCloseTo(109, 5);
    // Côté nord du bâtiment (z = 10 m) : normale vers le nord (−z).
    for (let k = 0; k < p.length; k += 3) {
      if (Math.abs(p[k + 2] - 10) < 1e-6 && Math.abs(p[k + 5 - 3] - 10) < 1e-6 && b.walls.normal[k + 2] !== 0) {
        expect(b.walls.normal[k + 2]).toBeLessThan(0);
        break;
      }
    }
    expect(b.walls.color.length).toBe(p.length);
  });

  test('aucune emprise : rien à construire, relief inchangé', () => {
    const bare = Float32Array.from(mnt); bare[20 * n + 20] = 101; // un muret
    const e = buildBuildings({ mns: bare, mnt, rings: [], n, size });
    expect(e.count).toBe(0);
    expect(e.roofs.position.length).toBe(0);
    expect(e.trees.length).toBe(0);
    expect(Array.from(e.display)).toEqual(Array.from(bare));
  });

  test('sol nu absent (trou du MNT) : on garde le relief de surface', () => {
    const holes = Float32Array.from(mnt);
    holes[7 * n + 7] = -99999;
    const h = buildBuildings({ mns, mnt: holes, rings, n, size });
    expect(h.display[7 * n + 7]).toBe(109);
  });
});

describe('buildTrees', () => {
  const N = 41;
  const flat = (v) => new Float32Array(N * N).fill(v);
  /** Arbre en cloche de hauteur h centré en (ci, cj). */
  function addTree(mns, ci, cj, h, r = 3) {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const d = Math.hypot(i - ci, j - cj);
      if (d <= r) mns[j * N + i] = Math.max(mns[j * N + i], 100 + h * (1 - (d / r) ** 2 * 0.6));
    }
  }

  test('une cime par arbre, au sol nu, et sol nu sous la couronne', () => {
    const mns = flat(100); const ground = flat(100);
    addTree(mns, 10, 10, 12); addTree(mns, 28, 25, 8);
    const display = Float32Array.from(mns);
    const t = buildTrees({ mns, ground, mask: new Int32Array(N * N), display, n: N, step: 1 });
    expect(t.length / 4).toBe(2);
    expect([t[0], t[1], t[2], t[3]]).toEqual([10, 100, 10, 12]); // le plus haut d'abord
    expect(t[7]).toBeCloseTo(8, 5);
    expect(display[10 * N + 10]).toBe(100);
  });

  test('pas d\'arbre sur un bâtiment, ni pour un objet de moins de 3 m', () => {
    const mns = flat(100); const ground = flat(100);
    addTree(mns, 10, 10, 12); addTree(mns, 30, 30, 2);
    const mask = new Int32Array(N * N);
    for (let j = 5; j <= 15; j++) for (let i = 5; i <= 15; i++) mask[j * N + i] = 1;
    const display = Float32Array.from(mns);
    expect(buildTrees({ mns, ground, mask, display, n: N, step: 1 }).length).toBe(0);
    expect(display[30 * N + 30]).toBeGreaterThan(101); // le buisson garde son relief
  });

  test('forêt dense : aucun arbre, le relief de surface reste', () => {
    const mns = flat(118); const ground = flat(100);
    const display = Float32Array.from(mns);
    expect(buildTrees({ mns, ground, mask: new Int32Array(N * N), display, n: N, step: 1 }).length).toBe(0);
    expect(display[200]).toBe(118);
    expect(DENSE_FOREST).toBe(0.6);
  });
});
