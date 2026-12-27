import { afterEach, describe, expect, test } from 'vitest';
import { initFrame, ECRINS_FRAME, gridOrigin, localToL93, FRAME } from '../src/geo/frame.js';
import { rootsNear, selectTiles, tileBounds, tileBboxL93 } from '../src/tiles/quadtree.js';
import { TileManager } from '../src/tiles/manager.js';
import { RequestQueue } from '../src/tiles/queue.js';

const S = 131072;
const franceFrame = (cx, cy) => ({ cx, cy, grid: { e0: 0, n0: 7340032, size: S, roots: null } });
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

afterEach(() => initFrame(ECRINS_FRAME));

describe('repère et grille de racines', () => {
  test('Écrins par défaut : une racine centrée sur la Meije', () => {
    expect(FRAME.cx).toBe(962000);
    expect(gridOrigin()).toEqual({ x0: -65536, z0: -65536 });
    expect(rootsNear({ x: 0, z: 0 })).toEqual([{ ix: 0, iy: 0 }]);
    expect(rootsNear({ x: 500000, z: 0 })).toEqual([]);
  });

  test('France : racines voisines près d’une limite', () => {
    initFrame(franceFrame(5 * S + 1000, 6500000));
    const ix = rootsNear({ x: 0, z: 0 }).map((r) => r.ix);
    expect(ix).toContain(4);
    expect(ix).toContain(5);
  });

  test('France : un carré à 300 km de l’origine est à la bonne place', () => {
    initFrame(franceFrame(650000, 6600000));
    const cam = { x: 300000, y: 3000, z: 0, ground: 0 };
    const t = selectTiles(cam).find((s) => {
      const b = tileBounds(s);
      return s.level >= 3 && cam.x >= b.x0 && cam.x < b.x0 + b.size && cam.z >= b.z0 && cam.z < b.z0 + b.size;
    });
    expect(t).toBeTruthy();
    const [e, n] = localToL93(300000, 0);
    const [xmin, ymin, xmax, ymax] = tileBboxL93(t);
    expect(e).toBeGreaterThan(xmin);
    expect(e).toBeLessThan(xmax);
    expect(n).toBeGreaterThan(ymin);
    expect(n).toBeLessThan(ymax);
  });

  test('heightAt continu à la limite de deux racines', async () => {
    initFrame(franceFrame(5 * S, 6500000)); // la limite entre racines passe par x = 0
    const src = {
      getElevation: (bbox, n) => Promise.resolve({ heights: new Float32Array(n * n).fill(1000), layers: ['MNT'] }),
      getOrtho: (bbox, px) => Promise.resolve({ width: px, height: px, close() {} }),
    };
    const m = new TileManager({ source: src, queue: new RequestQueue({ concurrency: 64 }) });
    m.update({ x: 0, y: 1e6, z: 1000, ground: 0 });
    await flush();
    expect(m.heightAt(-1, 1000)).toBeCloseTo(1000, 5);
    expect(m.heightAt(1, 1000)).toBeCloseTo(1000, 5);
  });
});

describe('layersAt', () => {
  test('couches du carré prêt le plus fin sous le point', async () => {
    const src = {
      getElevation: (bbox, n) => Promise.resolve({ heights: new Float32Array(n * n).fill(500), layers: ['RGE ALTI'] }),
      getOrtho: (bbox, px) => Promise.resolve({ width: px, height: px, close() {} }),
    };
    const m = new TileManager({ source: src, queue: new RequestQueue({ concurrency: 64 }) });
    expect(m.layersAt(0, 0)).toEqual([]);
    m.update({ x: 0, y: 1e6, z: 0, ground: 0 });
    await flush();
    expect(m.layersAt(0, 0)).toEqual(['RGE ALTI']);
  });
});
