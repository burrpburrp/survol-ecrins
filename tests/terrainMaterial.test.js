import { describe, expect, test } from 'vitest';
import { createTerrainMaterial, SEA_SRGB } from '../src/render/terrainMaterial.js';

describe('matériau du terrain', () => {
  test('la mer blanche des orthophotos fines est repeinte avec le bleu de mer de l’IGN', () => {
    const m = createTerrainMaterial();
    expect(SEA_SRGB).toEqual([10, 59, 89]); // couleur de la mer sur les orthophotos IGN à petite échelle
    const v = m.uniforms.uSea.value;
    expect(v.x).toBeCloseTo(0.0030, 3); // passé en linéaire (texture sRGB)
    expect(v.y).toBeCloseTo(0.0437, 3);
    expect(v.z).toBeCloseTo(0.0999, 3);
    // Seulement le blanc pur et seulement au niveau de la mer : neige et glaciers ne sont pas touchés.
    expect(m.fragmentShader).toMatch(/vW\.y\s*<\s*SEA_MAX_H/);
    expect(m.fragmentShader).toMatch(/min\(min\(t\.r, t\.g\), t\.b\)\s*>\s*0\.98/);
  });
});
