import { afterEach, describe, expect, test } from 'vitest';
import data from '../src/geo/zone-france.json';
import { createFranceZone, inRings } from '../src/geo/zone.js';
import { initFrame, ECRINS_FRAME, toLocal } from '../src/geo/frame.js';
import { createAutopilot, autopilotInput } from '../src/flight/autopilot.js';

afterEach(() => initFrame(ECRINS_FRAME));
const zone = createFranceZone(data);

describe('zone France', () => {
  test('inRings : carré simple', () => {
    const sq = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]];
    expect(inRings(5, 5, sq)).toBe(true);
    expect(inRings(15, 5, sq)).toBe(false);
  });

  test.each([
    ['Paris', 48.857, 2.352], ['Lyon', 45.764, 4.836], ['Ajaccio', 41.919, 8.738],
    ['20 km au large de Brest', 48.39, -4.75], ['Chamonix', 45.924, 6.869],
  ])('dedans : %s', (_, lat, lon) => expect(zone.containsLatLon(lat, lon)).toBe(true));

  test.each([
    ['Madrid', 40.417, -3.704], ['Turin', 45.07, 7.69], ['Londres', 51.507, -0.128],
  ])('dehors : %s', (_, lat, lon) => expect(zone.containsLatLon(lat, lon)).toBe(false));

  test('le point de retour depuis Madrid est dans la zone', () => {
    const m = toLocal(40.417, -3.704);
    const t = zone.returnTarget(m.x, m.z);
    expect(zone.contains(t.x, t.z)).toBe(true);
    expect(t.name).toBe('la France');
  });

  test('pilote automatique : hors zone, cap sur le point de retour', () => {
    const ap = createAutopilot();
    const m = toLocal(40.417, -3.704);
    const g = { x: m.x, y: 2000, z: m.z, heading: 0, allure: 0 };
    autopilotInput(ap, g, { manual: { roll: 0, pitch: 0 }, zone });
    expect(ap.active).toBe(true);
    expect(ap.reason).toBe('bord');
    expect(ap.target.name).toBe('la France');
  });
});
