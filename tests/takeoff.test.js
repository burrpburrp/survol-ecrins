import { describe, expect, test } from 'vitest';
import { canTakeOff, FULL_WAIT_MS, MAX_WAIT_MS } from '../src/flight/takeoff.js';

describe('départ seulement quand le paysage autour est chargé', () => {
  test('tout est chargé → on part', () => {
    expect(canTakeOff({ progress: 1, ground: true, elapsedMs: 5000 })).toBe(true);
  });
  test('chargement en cours → on attend', () => {
    expect(canTakeOff({ progress: 0.8, ground: true, elapsedMs: 20000 })).toBe(false);
  });
  test('IGN lent : on part après 60 s si le sol sous le départ est connu', () => {
    expect(FULL_WAIT_MS).toBe(60000);
    expect(canTakeOff({ progress: 0.8, ground: true, elapsedMs: 60000 })).toBe(true);
    expect(canTakeOff({ progress: 0.8, ground: false, elapsedMs: 60000 })).toBe(false);
  });
  test('IGN en panne : on part quand même après 90 s', () => {
    expect(MAX_WAIT_MS).toBe(90000);
    expect(canTakeOff({ progress: 0, ground: false, elapsedMs: 90000 })).toBe(true);
  });
});
