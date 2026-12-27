// Repère 3D local : x = E − cx (vers l'est), z = −(N − cy) (vers le sud), y = altitude.
// Le terrain est découpé sur une grille de racines carrées alignées sur Lambert-93.
import { toL93, fromL93 } from './lambert93.js';

/** Écrins : origine près de la Meije, une seule racine de 131 072 m centrée dessus. */
export const ECRINS_FRAME = {
  cx: 962000, cy: 6439000,
  grid: { e0: 962000 - 65536, n0: 6439000 + 65536, size: 131072, roots: [[0, 0]] },
};

/**
 * Repère courant (objet vivant : lu à chaque appel).
 * grid.e0, grid.n0 : coin nord-ouest de la racine (0, 0) en Lambert-93 ; ix vers l'est, iy vers le sud.
 * grid.roots : racines autorisées [[ix, iy], …], ou null pour toutes.
 */
export const FRAME = { cx: 0, cy: 0, grid: { e0: 0, n0: 0, size: 131072, roots: null } };

export function initFrame({ cx, cy, grid }) {
  FRAME.cx = cx;
  FRAME.cy = cy;
  FRAME.grid = { ...grid, roots: grid.roots ? grid.roots.map((r) => [...r]) : null };
  ROOT.cx = cx;
  ROOT.cy = cy;
  ROOT.size = grid.size;
}

/** Compatibilité : centre du repère et côté d'une racine. */
export const ROOT = { cx: 0, cy: 0, size: 131072 };

/** Coin nord-ouest de la racine (0, 0) dans le repère local. */
export const gridOrigin = () => ({ x0: FRAME.grid.e0 - FRAME.cx, z0: -(FRAME.grid.n0 - FRAME.cy) });

export const ZONE = { latMin: 44.6, latMax: 45.4, lonMin: 5.8, lonMax: 6.85 };

export const l93ToLocal = (e, n) => ({ x: e - FRAME.cx, z: -(n - FRAME.cy) });
export const localToL93 = (x, z) => [x + FRAME.cx, FRAME.cy - z];

export function toLocal(lat, lon) {
  return l93ToLocal(...toL93(lat, lon));
}

export function toLatLon(x, z) {
  const [lat, lon] = fromL93(...localToL93(x, z));
  return { lat, lon };
}

export function inZone(x, z) {
  const { lat, lon } = toLatLon(x, z);
  return lat >= ZONE.latMin && lat <= ZONE.latMax && lon >= ZONE.lonMin && lon <= ZONE.lonMax;
}

initFrame(ECRINS_FRAME);
