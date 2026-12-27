import { describe, it, expect } from 'vitest';
import { headingFromPointer, capName } from '../src/choose/heading.js';

describe('cap choisi à la flèche', () => {
  const pin = { x: 100, y: 100 };
  it('écran nord en haut', () => {
    expect(headingFromPointer(pin, { x: 100, y: 40 })).toBe(0);
    expect(headingFromPointer(pin, { x: 160, y: 100 })).toBe(90);
    expect(headingFromPointer(pin, { x: 100, y: 160 })).toBe(180);
    expect(headingFromPointer(pin, { x: 40, y: 100 })).toBe(270);
  });
  it('noms en toutes lettres', () => {
    expect(capName(0)).toBe('nord');
    expect(capName(200)).toBe('sud-sud-ouest');
    expect(capName(90)).toBe('est');
    expect(capName(350)).toBe('nord');
  });
});
