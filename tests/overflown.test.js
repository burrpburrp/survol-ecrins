import { describe, expect, test, vi } from 'vitest';
import { createOverflown } from '../src/ui/overflown.js';

const answer = (features) => ({ ok: true, json: async () => ({ features }) });
const feat = (name, category) => ({ properties: { name, toponym: name, category } });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('lieu survolé', () => {
  test('retient la commune', async () => {
    const fetch = vi.fn(async () => answer([feat('Gavarnie', ['lieu-dit habité']), feat('Gavarnie-Gèdre', ['administratif', 'commune'])]));
    const o = createOverflown({ fetch });
    o.update(42.73, -0.01, 0);
    await flush();
    expect(o.name()).toBe('Gavarnie-Gèdre');
    expect(fetch.mock.calls[0][0]).toContain('/geocodage/reverse?lon=-0.01');
  });
  test('au plus un appel toutes les 5 s, et seulement après 500 m', async () => {
    const fetch = vi.fn(async () => answer([feat('A', ['commune'])]));
    const o = createOverflown({ fetch });
    o.update(45, 6, 0);
    await flush();
    o.update(45.1, 6, 1000); // trop tôt
    o.update(45.001, 6, 6000); // 110 m seulement
    expect(fetch).toHaveBeenCalledTimes(1);
    o.update(45.1, 6, 6000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  test('erreur réseau : le nom ne change pas', async () => {
    let fail = false;
    const fetch = vi.fn(async () => { if (fail) throw new Error('réseau'); return answer([feat('A', ['commune'])]); });
    const o = createOverflown({ fetch });
    o.update(45, 6, 0);
    await flush();
    fail = true;
    o.update(46, 6, 10000);
    await flush();
    expect(o.name()).toBe('A');
  });
});

test('lieu survolé : un service qui ne répond pas est abandonné', () => {
  const fetch = vi.fn(() => new Promise(() => {}));
  createOverflown({ fetch }).update(45, 6, 0);
  expect(fetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
});

test('lieu survolé : plus de commune dans la réponse (en mer) → plus de nom', async () => {
  let feats = [feat('Jurançon', ['administratif', 'commune'])];
  const fetch = vi.fn(async () => answer(feats));
  const o = createOverflown({ fetch });
  o.update(43.28, -0.39, 0);
  await flush();
  expect(o.name()).toBe('Jurançon');
  feats = [];
  o.update(43.33, 4.53, 10000);
  await flush();
  expect(o.name()).toBeNull();
});
