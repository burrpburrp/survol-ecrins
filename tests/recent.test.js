import { describe, it, expect } from 'vitest';
import { loadRecent, addRecent, browserStorage } from '../src/choose/recent.js';

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
const entry = (name, lat, lon) => ({ name, lat, lon, cap: 0, h: 600, allure: 0 });

describe('derniers départs', () => {
  it('5 au plus, le plus récent d’abord', () => {
    const s = memory();
    for (let i = 0; i < 6; i++) addRecent(s, entry(`L${i}`, 44 + i, 5));
    const r = loadRecent(s);
    expect(r.map((e) => e.name)).toEqual(['L5', 'L4', 'L3', 'L2', 'L1']);
    expect(r[0].date).toMatch(/^\d{4}-\d\d-\d\d/);
  });
  it('un départ à 500 m d’un ancien le remplace', () => {
    const s = memory();
    addRecent(s, entry('A', 45, 6));
    addRecent(s, entry('B', 44, 6));
    addRecent(s, entry('A bis', 45.0045, 6));
    expect(loadRecent(s).map((e) => e.name)).toEqual(['A bis', 'B']);
  });
  it('JSON illisible → liste vide', () => {
    const s = memory();
    s.setItem('survol.france.departs', '{pas du json');
    expect(loadRecent(s)).toEqual([]);
    s.setItem('survol.france.departs', '{"a":1}');
    expect(loadRecent(s)).toEqual([]);
  });
  it('stockage indisponible → liste vide, sans plantage', () => {
    const broken = { getItem: () => { throw new Error('refusé'); }, setItem: () => { throw new Error('refusé'); } };
    expect(loadRecent(broken)).toEqual([]);
    expect(() => addRecent(broken, entry('A', 45, 6))).not.toThrow();
    expect(loadRecent(null)).toEqual([]);
  });
});

describe('accès au stockage', () => {
  it('stockage bloqué par le navigateur → null, sans lever d’erreur', () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
    try { expect(browserStorage()).toBeNull(); } finally {
      if (saved) Object.defineProperty(globalThis, 'localStorage', saved); else delete globalThis.localStorage;
    }
  });
});
