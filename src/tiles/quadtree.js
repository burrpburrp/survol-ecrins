// Arbre de carrés emboîtés sur le carré racine. iy compte vers le sud, comme z.
import { FRAME, gridOrigin } from '../geo/frame.js';

export const SAMPLES = 256; // intervalles par côté ; 257 × 257 échantillons avec la bordure partagée

const key = (level, ix, iy) => `${level}/${ix}/${iy}`;

/** Emprise d'un carré dans le repère local. */
export function tileBounds({ level, ix, iy }) {
  const size = FRAME.grid.size / 2 ** level;
  const { x0, z0 } = gridOrigin();
  return { x0: x0 + ix * size, z0: z0 + iy * size, size };
}

/** Racines dont le carré est à moins de radius du point de vue (à l'horizontale). */
export function rootsNear(cam, radius = 150000) {
  const size = FRAME.grid.size;
  const { x0, z0 } = gridOrigin();
  const allowed = FRAME.grid.roots;
  const out = [];
  for (let iy = Math.floor((cam.z - radius - z0) / size); iy <= Math.floor((cam.z + radius - z0) / size); iy++) {
    for (let ix = Math.floor((cam.x - radius - x0) / size); ix <= Math.floor((cam.x + radius - x0) / size); ix++) {
      if (allowed && !allowed.some(([a, b]) => a === ix && b === iy)) continue;
      const bx = x0 + ix * size;
      const bz = z0 + iy * size;
      const dx = Math.max(bx - cam.x, 0, cam.x - (bx + size));
      const dz = Math.max(bz - cam.z, 0, cam.z - (bz + size));
      if (Math.hypot(dx, dz) < radius) out.push({ ix, iy });
    }
  }
  return out;
}

/**
 * Bbox Lambert-93 à demander au WMS. Le WMS renvoie des centres de pixels : on étend
 * le carré d'un demi-échantillon de chaque côté pour que les 257 échantillons tombent
 * exactement sur les bords et soient partagés avec les voisins.
 */
export function tileBboxL93(tile) {
  const { x0, z0, size } = tileBounds(tile);
  const d = size / SAMPLES / 2;
  const xmin = FRAME.cx + x0;
  const ymax = FRAME.cy - z0;
  return [xmin - d, ymax - size - d, xmin + size + d, ymax + d];
}

/**
 * Distance du point de vue au carré : max de l'écart horizontal et de l'écart vertical.
 * L'écart vertical se mesure au relief du carré lui-même quand on le connaît (range = {min, max}) :
 * une paroi à hauteur du planeur est proche même si le fond de vallée est 600 m plus bas.
 * Sinon, à défaut, à la hauteur du planeur au-dessus du sol.
 */
export function tileDistance(tile, cam, range = null) {
  const { x0, z0, size } = tileBounds(tile);
  const dx = Math.max(x0 - cam.x, 0, cam.x - (x0 + size));
  const dz = Math.max(z0 - cam.z, 0, cam.z - (z0 + size));
  const dy = range ? Math.max(0, range.min - cam.y, cam.y - range.max) : Math.abs(cam.y - (cam.ground ?? 0));
  return Math.max(Math.hypot(dx, dz), dy);
}

const BEHIND_COS = Math.cos((100 * Math.PI) / 180);

/**
 * Le carré est-il derrière le planeur ? Angle entre le cap (0 = nord, au sol (sin h, −cos h))
 * et la direction du carré supérieur à 100°, et carré à plus d’un quart de son côté.
 * Sans cap connu, jamais.
 */
export function isBehind(tile, cam) {
  if (cam.heading === undefined || cam.heading === null) return false;
  const { x0, z0, size } = tileBounds(tile);
  const dx = Math.max(x0 - cam.x, 0, cam.x - (x0 + size));
  const dz = Math.max(z0 - cam.z, 0, cam.z - (z0 + size));
  if (Math.hypot(dx, dz) <= size / 4) return false;
  const vx = x0 + size / 2 - cam.x;
  const vz = z0 + size / 2 - cam.z;
  const len = Math.hypot(vx, vz);
  const cos = (vx * Math.sin(cam.heading) - vz * Math.cos(cam.heading)) / len;
  return cos < BEHIND_COS;
}

/**
 * Carrés à afficher : un carré est découpé tant que sa distance au point de vue est < k × côté
 * (kBehind × côté s'il est derrière le planeur : moins de détail là où l'on ne regarde pas).
 */
export function selectTiles(cam, { maxLevel = 9, k = 1.0, kBehind = 0.5, heightRange = null } = {}) {
  const out = [];
  const visit = (level, ix, iy) => {
    const t = { level, ix, iy, key: key(level, ix, iy) };
    const size = FRAME.grid.size / 2 ** level;
    const kk = isBehind(t, cam) ? kBehind : k;
    if (level < maxLevel && tileDistance(t, cam, heightRange?.(t)) < kk * size) {
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) visit(level + 1, ix * 2 + i, iy * 2 + j);
    } else {
      out.push(t);
    }
  };
  for (const { ix, iy } of rootsNear(cam)) visit(0, ix, iy);
  return out;
}
