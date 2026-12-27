import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { searchPlaces } from '../src/choose/search.js';

const sample = JSON.parse(readFileSync(new URL('./fixtures/completion-gavarn.json', import.meta.url), 'utf8'));
const ok = (body) => vi.fn(async () => ({ ok: true, json: async () => body }));

describe('recherche de lieux', () => {
  it('« gavarn » → Gavarnie-Gèdre, commune des Hautes-Pyrénées', async () => {
    const fetch = ok(sample);
    const r = await searchPlaces('gavarn', { fetch });
    expect(fetch.mock.calls[0][0]).toContain('/geocodage/completion?text=gavarn');
    expect(fetch.mock.calls[0][0]).toContain('maximumResponses=6');
    expect(r[0]).toEqual({ name: 'Gavarnie-Gèdre', kind: 'commune', detail: 'Hautes-Pyrénées', lat: 42.75679, lon: -0.001406 });
    expect(r[1].kind).toBe("cours d'eau");
    expect(r[2]).toMatchObject({ name: 'Gavarnie', kind: 'lieu-dit habité', detail: 'Gavarnie-Gèdre, Hautes-Pyrénées' });
  });
  it('garde seulement la métropole', async () => {
    const r = await searchPlaces('gavarn', { fetch: ok(sample) });
    expect(r).toHaveLength(3);
    expect(r.some((p) => p.name.includes('outre-mer'))).toBe(false);
  });
  it('échec du service → rejet', async () => {
    await expect(searchPlaces('gavarn', { fetch: vi.fn(async () => ({ ok: false, status: 502 })) })).rejects.toThrow();
    await expect(searchPlaces('gavarn', { fetch: vi.fn(async () => { throw new TypeError('réseau'); }) })).rejects.toThrow();
  });
});

it('la recherche abandonne un service qui ne répond pas', async () => {
  const fetch = ok(sample);
  await searchPlaces('gavarn', { fetch });
  expect(fetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
});
