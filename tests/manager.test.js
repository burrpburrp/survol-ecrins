import { describe, expect, test } from 'vitest';
import { TileManager, tilePriority } from '../src/tiles/manager.js';
import { RequestQueue } from '../src/tiles/queue.js';
import { selectTiles, isBehind, tileBboxL93 } from '../src/tiles/quadtree.js';

const N = 257;
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

/** Source simulée. ready(bbox) décide si la réponse arrive tout de suite ou jamais. */
function fakeSource({ ready = () => true, height = 1000 } = {}) {
  const src = {
    started: [], aborted: [],
    getElevation(bbox, n, signal) {
      return this.respond(bbox, signal, () => ({ heights: new Float32Array(n * n).fill(height), layers: ['MNS'] }));
    },
    getOrtho(bbox, px, signal) {
      return this.respond(bbox, signal, () => ({ width: px, height: px, close() {} }));
    },
    respond(bbox, signal, make) {
      src.started.push(bbox);
      if (ready(bbox)) return Promise.resolve(make());
      return new Promise((_, rej) => signal.addEventListener('abort', () => {
        src.aborted.push(bbox);
        rej(new DOMException('aborted', 'AbortError'));
      }));
    },
  };
  return src;
}
const ROOT_WIDTH = 131072 + 512; // largeur de la bbox de relief de la racine (demi-échantillon de chaque côté)
const isRootBbox = (b) => b[2] - b[0] >= 131072;

describe('TileManager', () => {
  test('tout est prêt : update rend exactement les carrés de selectTiles', async () => {
    const m = new TileManager({ source: fakeSource(), queue: new RequestQueue({ concurrency: 64 }) });
    const cam = { x: 2000, y: 3500, z: -1000, ground: 3000 };
    for (let i = 0; i < 12; i++) { m.update(cam); await flush(); }
    const { visible, loading } = m.update(cam);
    // Le relief simulé est plat à 1 000 m : c'est lui qui compte, pas le sol annoncé sous la caméra.
    const flatRange = () => ({ min: 1000, max: 1000 });
    expect(visible.map((t) => t.key).sort()).toEqual(selectTiles(cam, { heightRange: flatRange }).map((t) => t.key).sort());
    expect(loading).toBe(0);
    expect(visible[0].heights.length).toBe(N * N);
    expect(visible[0].ortho).toBeTruthy();
  });

  test('seule la racine est prête : update rend la racine, jamais un trou', async () => {
    const m = new TileManager({ source: fakeSource({ ready: isRootBbox }), queue: new RequestQueue() });
    const cam = { x: 0, y: 3500, z: 0, ground: 3000 };
    m.update(cam);
    await flush();
    const { visible, loading } = m.update(cam);
    expect(visible.map((t) => t.key)).toEqual(['0/0/0']);
    expect(loading).toBeGreaterThan(0);
  });

  test('avant tout chargement : rien à afficher, la racine est demandée en premier', () => {
    const src = fakeSource({ ready: () => false });
    const m = new TileManager({ source: src, queue: new RequestQueue() });
    const { visible } = m.update({ x: 0, y: 3500, z: 0, ground: 3000 });
    expect(visible).toEqual([]);
    expect(isRootBbox(src.started[0])).toBe(true);
    expect(src.started[0][2] - src.started[0][0]).toBe(ROOT_WIDTH);
  });

  test('saut de 40 km : les requêtes devenues inutiles sont annulées', async () => {
    const src = fakeSource({ ready: isRootBbox });
    const queue = new RequestQueue();
    const m = new TileManager({ source: src, queue });
    const a = { x: -20000, y: 2300, z: 0, ground: 2000 };
    m.update(a);
    await flush();
    m.update(a);
    const before = queue.pending + queue.running;
    expect(before).toBeGreaterThan(6);
    const b = { x: 20000, y: 2300, z: 0, ground: 2000 };
    const wantedB = new Set(m.wantedKeys(b));
    const stale = [...queue.entries.keys()].filter((k) => !wantedB.has(k.replace(/^tile:/, '')));
    expect(stale.length).toBeGreaterThan(0);
    m.update(b);
    await flush();
    for (const k of stale) expect(queue.entries.has(k)).toBe(false);
    // Tout ce qui reste dans la file sert la nouvelle position.
    const wanted = new Set(m.wantedKeys(b));
    for (const k of queue.entries.keys()) expect(wanted.has(k.replace(/^tile:/, ''))).toBe(true);
    // Et en revenant au calme (caméra très haute), la file se vide.
    m.update({ x: 0, y: 1e6, z: 0, ground: 0 });
    await flush();
    expect(queue.pending).toBe(0);
    expect(queue.running).toBe(0);
  });

  test('heightAt sur un carré uniforme à 1 000 m', async () => {
    const m = new TileManager({ source: fakeSource({ height: 1000 }), queue: new RequestQueue() });
    m.update({ x: 0, y: 1e6, z: 0, ground: 0 });
    await flush();
    expect(m.heightAt(1234.5, -987.25)).toBeCloseTo(1000, 5);
    expect(m.heightAt(0, 0)).toBeCloseTo(1000, 5);
  });

  test('heightAt sans aucun carré prêt : 0', () => {
    const m = new TileManager({ source: fakeSource({ ready: () => false }), queue: new RequestQueue() });
    expect(m.heightAt(0, 0)).toBe(0);
  });

  test('progress : part des carrés voulus déjà prêts, de 0 à 1', async () => {
    const m = new TileManager({ source: fakeSource({ height: 1000 }), queue: new RequestQueue({ concurrency: 64 }) });
    const cam = { x: 0, y: 1300, z: 0, ground: 1000, heading: 0 };
    const first = m.update(cam);
    expect(first.progress).toBe(0);
    for (let i = 0; i < 20; i++) { await flush(); m.update(cam); }
    expect(m.update(cam).progress).toBe(1);
  });

  test('progress : un carré qui échoue toujours ne bloque pas à 97 %, et n’est pas redemandé en boucle', async () => {
    const src = fakeSource({ height: 1000 });
    let bad = null;
    const elev = src.getElevation.bind(src);
    src.getElevation = (bbox, n, signal) => {
      if (bbox[2] - bbox[0] < 600) { // premier carré fin demandé : refusé à chaque fois
        bad ??= bbox.join();
        if (bbox.join() === bad) { src.started.push(bbox); return Promise.reject(Object.assign(new Error('500'), { noRetry: true })); }
      }
      return elev(bbox, n, signal);
    };
    const m = new TileManager({ source: src, queue: new RequestQueue({ concurrency: 64 }) });
    const cam = { x: 0, y: 1300, z: 0, ground: 1000, heading: 0 };
    for (let i = 0; i < 20; i++) { m.update(cam); await flush(); }
    expect(bad).not.toBeNull();
    expect(m.update(cam).progress).toBe(1);
    expect(src.started.filter((b) => b.join() === bad).length).toBe(1);
  });

  test('progress : les carrés derrière le planeur ne retiennent pas le départ', async () => {
    const behind = new Set();
    const parse = (k) => { const [level, ix, iy] = k.split('/').map(Number); return { level, ix, iy, key: k }; };
    const m = new TileManager({
      source: fakeSource({ height: 1000, ready: (b) => !behind.has(b.join()) }),
      queue: new RequestQueue({ concurrency: 64 }),
    });
    const cam = { x: 0, y: 1300, z: 0, ground: 1000, heading: 0 };
    const markBehind = () => {
      for (const k of m.wantedKeys(cam)) { const t = parse(k); if (isBehind(t, cam)) behind.add(tileBboxL93(t).join()); }
    };
    for (let i = 0; i < 20; i++) { markBehind(); m.update(cam); await flush(); }
    markBehind();
    const r = m.update(cam);
    expect(behind.size).toBeGreaterThan(0);
    expect(r.progress).toBe(1);
    expect(r.loading).toBeGreaterThan(0); // les carrés de derrière sont toujours demandés
  });

  test('bâtiments : demandés seulement pour les carrés fins sur relief LiDAR, et si le site les veut', async () => {
    const src = fakeSource({ height: 1000 });
    const asked = [];
    src.getObjects = async (bbox) => { asked.push(bbox); return { display: new Float32Array(N * N).fill(990), roofs: {}, walls: {}, count: 2 }; };
    const cam = { x: 0, y: 1100, z: 0, ground: 1000, heading: 0 };
    const m = new TileManager({ source: src, queue: new RequestQueue({ concurrency: 64 }), objects: true });
    for (let i = 0; i < 20; i++) { m.update(cam); await flush(); }
    const { visible } = m.update(cam);
    const fine = visible.filter((t) => t.level >= 8);
    expect(fine.length).toBeGreaterThan(0);
    for (const t of visible) expect(Boolean(t.objects)).toBe(t.level >= 8);
    expect(asked.length).toBe([...m.ready.values()].filter((t) => t.level >= 8).length);
    expect(m.heightAt(0, 0)).toBe(1000); // le planeur évite toujours la surface (toits compris)

    const off = new TileManager({ source: src, queue: new RequestQueue({ concurrency: 64 }) });
    asked.length = 0;
    for (let i = 0; i < 20; i++) { off.update(cam); await flush(); }
    expect(asked.length).toBe(0);
  });

  test('bâtiments : un échec laisse le carré sans bâtiments, mais prêt', async () => {
    const src = fakeSource({ height: 1000 });
    src.getObjects = async () => { throw new Error('WFS en panne'); };
    const cam = { x: 0, y: 1100, z: 0, ground: 1000, heading: 0 };
    const m = new TileManager({ source: src, queue: new RequestQueue({ concurrency: 64 }), objects: true });
    for (let i = 0; i < 20; i++) { m.update(cam); await flush(); }
    const r = m.update(cam);
    expect(r.progress).toBe(1);
    expect(r.visible.some((t) => t.level >= 8 && t.objects === null)).toBe(true);
  });

  test('hasGroundAt : faux tant que le carré sous le point n’est pas prêt', async () => {
    const m = new TileManager({ source: fakeSource({ height: 1000 }), queue: new RequestQueue() });
    expect(m.hasGroundAt(0, 0)).toBe(false);
    m.update({ x: 0, y: 1e6, z: 0, ground: 0 });
    await flush();
    expect(m.hasGroundAt(0, 0)).toBe(true);
    expect(m.hasGroundAt(500000, 0)).toBe(false); // hors de la racine chargée
  });

  test('le nombre de carrés en mémoire ne dépasse jamais maxTiles', async () => {
    const evicted = [];
    const m = new TileManager({
      source: fakeSource(), queue: new RequestQueue({ concurrency: 64 }), maxTiles: 40,
      onEvict: (t) => evicted.push(t.key),
    });
    for (let i = 0; i < 30; i++) {
      m.update({ x: -60000 + i * 4000, y: 2300, z: 0, ground: 2000 });
      await flush();
      expect(m.readyCount).toBeLessThanOrEqual(40);
    }
    expect(evicted.length).toBeGreaterThan(0);
  }, 20_000); // 2,5 s seul, jusqu'à 5 s quand toute la suite tourne en parallèle
});

describe('tilePriority', () => {
  test('un carré devant passe avant un carré derrière à distance égale', () => {
    const view = { x: 0, y: 3000, z: 0, ground: 0, heading: 0 };
    const north = { level: 8, ix: 128, iy: 100, key: '8/128/100' };
    const south = { level: 8, ix: 128, iy: 155, key: '8/128/155' };
    expect(tilePriority(north, view)).toBeLessThan(tilePriority(south, view));
  });
  test('les carrés de niveau 0 passent toujours en premier, le plus proche d’abord', () => {
    const view = { x: 0, y: 0, z: 0 };
    const here = tilePriority({ level: 0, ix: 0, iy: 0, key: '0/0/0' }, view);
    const next = tilePriority({ level: 0, ix: 1, iy: 0, key: '0/1/0' }, view);
    expect(here).toBeLessThan(0);
    expect(next).toBeLessThan(0);
    expect(here).toBeLessThan(next);
    expect(next).toBeLessThan(tilePriority({ level: 1, ix: 0, iy: 0, key: '1/0/0' }, view));
  });
});
