import { describe, expect, test } from 'vitest';
import { createPrefetcher, startView } from '../src/choose/prefetch.js';
import { RequestQueue } from '../src/tiles/queue.js';
import { FRAME } from '../src/geo/frame.js';
import { toL93 } from '../src/geo/lambert93.js';

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

function fakeSource() {
  const src = {
    asked: 0,
    aborted: 0,
    hold: false,
    getElevation(bbox, n, signal) {
      src.asked++;
      if (src.hold) return new Promise((_, rej) => signal.addEventListener('abort', () => { src.aborted++; rej(new DOMException('a', 'AbortError')); }));
      return Promise.resolve({ heights: new Float32Array(n * n).fill(200), layers: ['MNS'] });
    },
    getOrtho(bbox, px, signal) {
      if (src.hold) return new Promise((_, rej) => signal.addEventListener('abort', () => rej(new DOMException('a', 'AbortError'))));
      return Promise.resolve({ close() {} });
    },
  };
  return src;
}

/** Minuterie manuelle : run() déclenche ce qui est programmé. */
function manualTimers() {
  let jobs = [];
  return {
    set: (f) => { jobs.push(f); return jobs.length; },
    clear: () => { jobs = []; },
    run: () => { const j = jobs; jobs = []; j.forEach((f) => f()); },
    get pending() { return jobs.length; },
  };
}

describe('startView', () => {
  test('planeur au point choisi, à la hauteur demandée au-dessus du sol, cap en radians', () => {
    expect(startView({ cap: 90, h: 300 }, 1200)).toEqual({ x: 0, z: 0, y: 1500, heading: Math.PI / 2, ground: 1200 });
  });
});

describe('createPrefetcher', () => {
  test('centre le repère sur le point et charge jusqu\'à 100 %', async () => {
    const source = fakeSource();
    const timers = manualTimers();
    const seen = [];
    const p = createPrefetcher({ makeSource: () => source, makeQueue: () => new RequestQueue({ concurrency: 64 }), timers, onProgress: (v) => seen.push(v) });
    p.start({ lat: 49.7, lon: 0.2, cap: 220, h: 150, ground: 80 });
    const [e, n] = toL93(49.7, 0.2);
    expect(FRAME.cx).toBe(Math.round(e));
    expect(FRAME.cy).toBe(Math.round(n));
    for (let i = 0; i < 30 && timers.pending; i++) { await flush(); timers.run(); }
    expect(source.asked).toBeGreaterThan(20);
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBe(1);
    expect(timers.pending).toBe(0); // fini : plus de relance
  });

  test('un nouveau point abandonne les téléchargements du précédent', async () => {
    const source = fakeSource();
    source.hold = true;
    const timers = manualTimers();
    const p = createPrefetcher({ makeSource: () => source, timers });
    p.start({ lat: 45, lon: 6, cap: 0, h: 600 });
    await flush();
    expect(source.asked).toBeGreaterThan(0);
    p.start({ lat: 48, lon: 2, cap: 0, h: 600 });
    await flush();
    expect(source.aborted).toBeGreaterThan(0);
    p.stop();
    expect(p.active).toBe(false);
  });

  test('update relance un préchargement fini quand le cap ou la hauteur changent', async () => {
    const source = fakeSource();
    const timers = manualTimers();
    const p = createPrefetcher({ makeSource: () => source, makeQueue: () => new RequestQueue({ concurrency: 64 }), timers });
    p.start({ lat: 45, lon: 6, cap: 0, h: 600, ground: 200 });
    for (let i = 0; i < 30 && timers.pending; i++) { await flush(); timers.run(); }
    const before = source.asked;
    p.update({ h: 50, cap: 180 }); // plus bas : des carrés plus fins sont voulus
    for (let i = 0; i < 30 && timers.pending; i++) { await flush(); timers.run(); }
    expect(source.asked).toBeGreaterThan(before);
  });
});
