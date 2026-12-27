import { describe, expect, test } from 'vitest';
import { createFpsGuard } from '../src/flight/fpsGuard.js';

/** Fait tourner la garde à fps images par seconde pendant ms millisecondes. */
function run(guard, fps, ms, t0 = 0, active = true) {
  let cut = false;
  for (let t = t0; t <= t0 + ms; t += 1000 / fps) cut = guard.tick(t, active) || cut;
  return cut;
}

describe('createFpsGuard', () => {
  test('affichage fluide : on ne coupe jamais', () => {
    const g = createFpsGuard();
    expect(run(g, 50, 60000)).toBe(false);
  });
  test('trop lent pendant une fenêtre entière après le début du vol : on coupe, une seule fois', () => {
    const g = createFpsGuard();
    expect(run(g, 15, 9000)).toBe(false); // début de vol : pas compté
    expect(run(g, 15, 8000, 9000)).toBe(true);
    expect(g.tripped).toBe(true);
    expect(run(g, 10, 20000, 20000)).toBe(false);
  });
  test('page masquée ou arbres absents : pas de mesure', () => {
    const g = createFpsGuard();
    expect(run(g, 5, 60000, 0, false)).toBe(false);
  });
  test('page ralentie par le navigateur (une image toutes les quelques secondes) : on ne coupe pas', () => {
    const g = createFpsGuard();
    expect(run(g, 0.3, 120000)).toBe(false);
  });
});
