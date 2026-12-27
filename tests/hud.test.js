import { describe, expect, test } from 'vitest';
import { reliefQuality } from '../src/ui/hud.js';

describe('reliefQuality', () => {
  test('LiDAR HD dès qu’une couche LiDAR a servi', () => {
    expect(reliefQuality(['MNS'])).toBe('LiDAR HD');
    expect(reliefQuality(['MNT', 'RGE ALTI'])).toBe('LiDAR HD');
  });
  test('IGN standard avec le RGE ALTI seul', () => {
    expect(reliefQuality(['RGE ALTI', 'SRTM'])).toBe('IGN standard');
  });
  test('approximatif avec SRTM seul ou rien', () => {
    expect(reliefQuality(['SRTM'])).toBe('approximatif');
    expect(reliefQuality([])).toBe('approximatif');
  });
});
