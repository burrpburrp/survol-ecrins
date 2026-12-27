// Bâtiments en volume (version 3 de l'essai de Richebourg) : murs verticaux sur les emprises de la
// BD TOPO, toits pris tels quels dans le relief de surface (MNS), sol nu (MNT) sous les emprises.
// Rien n'est inventé : la forme du toit est celle que le laser a vue.
// Module sans DOM : il tourne dans le worker de chargement et dans les tests.
import { isMissing } from '../tiles/bil.js';

/** Couleurs d'enduit des murs (sRGB 0..1), choisies par bâtiment. */
const WALLS = [[0.85, 0.81, 0.75], [0.8, 0.76, 0.69], [0.76, 0.73, 0.68], [0.83, 0.78, 0.7]];
const WALL_SINK = 0.3; // m : le pied des murs descend un peu sous le sol nu (pas de jour)
const INSIDE = 1; // m : le haut d'un mur prend le toit à 1 m à l'intérieur de l'emprise
const VEG_MIN = 1.5; // m au-dessus du sol nu, hors bâtiments : végétation
const TREE_MIN = 3; // m : hauteur minimale d'une cime retenue
/** Part de végétation au-delà de laquelle le carré est une forêt dense, laissée en relief de surface. */
export const DENSE_FOREST = 0.6;
/** Rayon de couronne (m) d'un arbre de hauteur h, comme dans l'essai de Richebourg. */
export const crownRadius = (h) => Math.max(1.5, Math.min(6, h * 0.36));
/** Hauteur de couronne (m). */
export const crownHeight = (h) => Math.max(1.8, h * 0.5);
/** Arbres au plus par carré (les plus hauts d'abord). */
export const MAX_TREES = 2500;
const TREE_FIELDS = 4; // x, sol, z, hauteur

/**
 * Emprises GeoJSON (Lambert-93) → anneaux en coordonnées de grille (i vers l'est, j vers le sud,
 * pas = 1 échantillon). bbox : celle demandée au WMS, étendue d'un demi-échantillon de chaque côté.
 */
export function parseBuildings(geojson, bbox, n) {
  const step = (bbox[2] - bbox[0]) / n;
  const e0 = bbox[0] + step / 2; // centre du premier échantillon
  const n0 = bbox[3] - step / 2;
  const out = [];
  for (const f of geojson?.features || []) {
    const g = f.geometry;
    const polys = g?.type === 'MultiPolygon' ? g.coordinates : g?.type === 'Polygon' ? [g.coordinates] : [];
    for (const p of polys) {
      const ring = (p[0] || []).map(([e, nn]) => [(e - e0) / step, (n0 - nn) / step]);
      if (ring.length >= 4) out.push(ring);
    }
  }
  return out;
}

/** Point dans un anneau (règle pair-impair). */
export function inRing(x, y, ring) {
  let c = false;
  for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
    const [xa, ya] = ring[a], [xb, yb] = ring[b];
    if ((ya > y) !== (yb > y) && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) c = !c;
  }
  return c;
}

/** Masque n × n des échantillons situés dans une emprise : 0 = dehors, k + 1 = dans l'emprise k. */
export function buildingMask(rings, n) {
  const mask = new Int32Array(n * n);
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    for (const [i, j] of ring) { i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
    for (let j = Math.max(0, Math.ceil(j0)); j <= Math.min(n - 1, Math.floor(j1)); j++) {
      for (let i = Math.max(0, Math.ceil(i0)); i <= Math.min(n - 1, Math.floor(i1)); i++) {
        if (inRing(i, j, ring)) mask[j * n + i] = r + 1;
      }
    }
  }
  return mask;
}

function sample(g, n, fi, fj) {
  const i = Math.max(0, Math.min(n - 1.001, fi)), j = Math.max(0, Math.min(n - 1.001, fj));
  const i0 = Math.floor(i), j0 = Math.floor(j), u = i - i0, v = j - j0;
  const k = j0 * n + i0;
  return (g[k] * (1 - u) + g[k + 1] * u) * (1 - v) + (g[k + n] * (1 - u) + g[k + n + 1] * u) * v;
}

/**
 * Construit les bâtiments d'un carré.
 * mns, mnt : n × n altitudes ; rings : parseBuildings ; size : côté du carré en mètres.
 * Rend :
 *  - display : altitudes à afficher (MNS, sauf MNT sous les emprises) ;
 *  - roofs : { position, normal, uv } (uv = celles du terrain : la photo drape les toits) ;
 *  - walls : { position, normal, color } ;
 *  - count : nombre de bâtiments retenus.
 * Positions dans le repère du carré : x = i × pas, z = j × pas, y = altitude.
 */
export function buildBuildings({ mns, mnt, rings, n, size }) {
  const step = size / (n - 1);
  const ground = Float32Array.from(mnt, (v, k) => (isMissing(v) ? mns[k] : v));
  const mask = buildingMask(rings, n);
  const display = Float32Array.from(mns, (v, k) => (mask[k] ? ground[k] : v));
  const trees = buildTrees({ mns, ground, mask, display, n, step });

  // --- Toits : le relief de surface sur les cellules qui touchent une emprise ---
  // Un coin hors de l'emprise est ramené sur son contour, à l'altitude du toit prise 1 m à l'intérieur :
  // le toit s'arrête au ras des murs.
  const rp = [], rn = [], ru = [];
  const inward = INSIDE / step;
  const H = (i, j) => mns[j * n + i];
  const normalAt = (i, j) => {
    const il = Math.max(Math.floor(i) - 1, 0), ir = Math.min(Math.floor(i) + 1, n - 1);
    const jt = Math.max(Math.floor(j) - 1, 0), jb = Math.min(Math.floor(j) + 1, n - 1);
    const jj = Math.min(n - 1, Math.max(0, Math.round(j))), ii = Math.min(n - 1, Math.max(0, Math.round(i)));
    const dx = (H(ir, jj) - H(il, jj)) / ((ir - il) * step), dz = (H(ii, jb) - H(ii, jt)) / ((jb - jt) * step);
    const l = Math.hypot(dx, 1, dz);
    return [-dx / l, 1 / l, -dz / l];
  };
  const corner = (i, j, r, from) => {
    if (mask[j * n + i] === r) return [i, j, H(i, j)];
    const [pi, pj] = closestOnRing(rings[r - 1], i, j);
    const d = Math.hypot(from[0] - pi, from[1] - pj) || 1;
    const t = Math.min(1, inward / d);
    return [pi, pj, sample(mns, n, pi + (from[0] - pi) * t, pj + (from[1] - pj) * t)];
  };
  const push = ([i, j, y]) => {
    rp.push(i * step, y, j * step);
    rn.push(...normalAt(i, j));
    ru.push(i / (n - 1), j / (n - 1));
  };
  const hasRoof = new Uint8Array(rings.length + 1);
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const ks = [j * n + i, j * n + i + 1, (j + 1) * n + i, (j + 1) * n + i + 1];
      const r = mask[ks[0]] || mask[ks[1]] || mask[ks[2]] || mask[ks[3]];
      if (!r) continue;
      hasRoof[r] = 1;
      const inK = ks.find((k) => mask[k] === r);
      const from = [inK % n, Math.floor(inK / n)];
      const c00 = corner(i, j, r, from), c10 = corner(i + 1, j, r, from), c01 = corner(i, j + 1, r, from), c11 = corner(i + 1, j + 1, r, from);
      push(c00); push(c01); push(c10);
      push(c10); push(c01); push(c11);
    }
  }
  // Bâtiment plus petit qu'une cellule : un toit plat à l'altitude de surface en son centre.
  rings.forEach((ring, r) => {
    if (hasRoof[r + 1]) return;
    let cx = 0, cy = 0;
    for (const [i, j] of ring) { cx += i; cy += j; }
    cx /= ring.length; cy /= ring.length;
    if (cx < 0 || cy < 0 || cx > n - 1 || cy > n - 1) return;
    const y = sample(mns, n, cx, cy);
    for (let a = 0; a < ring.length - 1; a++) { push([cx, cy, y]); push([ring[a + 1][0], ring[a + 1][1], y]); push([ring[a][0], ring[a][1], y]); }
  });

  // --- Murs : le long de chaque côté d'emprise, du sol nu jusqu'au toit pris 1 m à l'intérieur ---
  const wp = [], wn = [], wc = [];
  let count = 0;
  for (const ring of rings) {
    let cx = 0, cy = 0;
    for (const [i, j] of ring) { cx += i; cy += j; }
    cx /= ring.length; cy /= ring.length;
    if (cx < -2 || cy < -2 || cx > n + 1 || cy > n + 1) continue; // emprise hors du carré
    count++;
    const col = WALLS[(Math.abs(Math.round(cx * 7 + cy * 13))) % WALLS.length];
    for (let a = 0; a < ring.length - 1; a++) {
      const [i1, j1] = ring[a], [i2, j2] = ring[a + 1];
      const len = Math.hypot(i2 - i1, j2 - j1);
      if (len < 0.05) continue;
      // Normale vers l'intérieur (vers le centre de l'emprise).
      let nx = -(j2 - j1) / len, ny = (i2 - i1) / len;
      if ((cx - i1) * nx + (cy - j1) * ny < 0) { nx = -nx; ny = -ny; }
      const steps = Math.max(1, Math.round(len));
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps, t1 = (s + 1) / steps;
        const ai = i1 + (i2 - i1) * t0, aj = j1 + (j2 - j1) * t0, bi = i1 + (i2 - i1) * t1, bj = j1 + (j2 - j1) * t1;
        const topA = sample(mns, n, ai + nx * inward, aj + ny * inward), topB = sample(mns, n, bi + nx * inward, bj + ny * inward);
        const botA = sample(ground, n, ai, aj) - WALL_SINK, botB = sample(ground, n, bi, bj) - WALL_SINK;
        const A = [ai * step, aj * step], B = [bi * step, bj * step];
        wp.push(A[0], botA, A[1], B[0], botB, B[1], A[0], topA, A[1], A[0], topA, A[1], B[0], botB, B[1], B[0], topB, B[1]);
        for (let q = 0; q < 6; q++) {
          wn.push(-nx, 0, -ny); // vers l'extérieur
          const shade = q === 0 || q === 1 || q === 4 ? 0.78 : 1; // pied du mur plus sombre
          wc.push(col[0] * shade, col[1] * shade, col[2] * shade);
        }
      }
    }
  }
  return {
    display,
    roofs: { position: new Float32Array(rp), normal: new Float32Array(rn), uv: new Float32Array(ru) },
    walls: { position: new Float32Array(wp), normal: new Float32Array(wn), color: new Float32Array(wc) },
    count,
    trees,
  };
}

/**
 * Arbres : une cime à chaque maximum local de la hauteur de végétation (surface − sol nu, hors
 * bâtiments), lissée sur un échantillon. Sous la végétation, l'affichage passe au sol nu (display,
 * modifié en place). Forêt dense (plus de DENSE_FOREST de végétation) : rien, le relief de surface reste.
 * Rend un Float32Array de TREE_FIELDS valeurs par arbre : x, altitude du sol, z (repère du carré), hauteur.
 */
export function buildTrees({ mns, ground, mask, display, n, step }) {
  const veg = new Float32Array(n * n);
  let vegCount = 0;
  for (let k = 0; k < veg.length; k++) {
    const d = mns[k] - ground[k];
    if (!mask[k] && d > VEG_MIN) { veg[k] = d; vegCount++; }
  }
  if (vegCount > DENSE_FOREST * n * n) return new Float32Array(0);
  // Lissage 3 × 3, puis maxima locaux dans une fenêtre d'environ 5 m.
  const soft = new Float32Array(n * n);
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      let sum = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += veg[(j + dj) * n + i + di];
      soft[j * n + i] = sum / 9;
    }
  }
  const W = Math.max(1, Math.round(2.5 / step));
  const tops = [];
  for (let j = W; j < n - W; j++) {
    for (let i = W; i < n - W; i++) {
      const v = soft[j * n + i];
      if (v < TREE_MIN) continue;
      let best = true;
      for (let dj = -W; dj <= W && best; dj++) {
        for (let di = -W; di <= W; di++) {
          if ((di || dj) && soft[(j + dj) * n + i + di] > v) { best = false; break; }
        }
      }
      if (best) tops.push([i, j, veg[j * n + i] || v]);
    }
  }
  tops.sort((a, b) => b[2] - a[2]);
  if (tops.length > MAX_TREES) tops.length = MAX_TREES;
  // Sous la couronne de chaque arbre retenu : sol nu (l'arbre en volume remplace le relief moulé).
  // Le reste de la végétation (petits buissons, murets) garde le relief de surface.
  for (const [i, j, h] of tops) {
    const r = crownRadius(h) / step;
    const R = Math.ceil(r);
    for (let dj = -R; dj <= R; dj++) {
      for (let di = -R; di <= R; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= n || jj >= n || di * di + dj * dj > r * r) continue;
        const k = jj * n + ii;
        if (veg[k] > 0) display[k] = ground[k];
      }
    }
  }
  const out = new Float32Array(tops.length * TREE_FIELDS);
  tops.forEach(([i, j, h], t) => out.set([i * step, ground[j * n + i], j * step, h], t * TREE_FIELDS));
  return out;
}

/** Point du contour le plus proche de (x, y). */
function closestOnRing(ring, x, y) {
  let best = null, bd = Infinity;
  for (let a = 0; a < ring.length - 1; a++) {
    const [x1, y1] = ring[a], [x2, y2] = ring[a + 1];
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2)) : 0;
    const px = x1 + dx * t, py = y1 + dy * t, d = (px - x) ** 2 + (py - y) ** 2;
    if (d < bd) { bd = d; best = [px, py]; }
  }
  return best;
}

/** Tampons transférables du résultat (pour postMessage). */
export function transferables(b) {
  return [b.display.buffer, b.trees.buffer, ...Object.values(b.roofs).map((a) => a.buffer), ...Object.values(b.walls).map((a) => a.buffer)];
}
