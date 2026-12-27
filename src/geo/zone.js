// Zones de vol : où le planeur peut aller, et où le ramener s'il en sort.
import { localToL93, l93ToLocal, inZone, toLocal } from './frame.js';
import { toL93 } from './lambert93.js';

/** Le point (e, n) est-il dans l'ensemble d'anneaux (règle pair-impair, trous compris) ? */
export function inRings(e, n, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > n) !== (yj > n) && e < ((xj - xi) * (n - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/**
 * Zone France : contour élargi de 30 km (data.zone). Hors zone, retour vers le sommet
 * le plus proche du contour de la France (data.outline).
 */
export function createFranceZone(data) {
  const vertices = data.outline.flat();
  return {
    contains: (x, z) => inRings(...localToL93(x, z), data.zone),
    containsLatLon: (lat, lon) => inRings(...toL93(lat, lon), data.zone),
    returnTarget(x, z) {
      const [e, n] = localToL93(x, z);
      let best = vertices[0];
      let bestD = Infinity;
      for (const v of vertices) {
        const d = (v[0] - e) ** 2 + (v[1] - n) ** 2;
        if (d < bestD) { bestD = d; best = v; }
      }
      return { name: 'la France', kind: 'lieu', alt: null, ...l93ToLocal(best[0], best[1]) };
    },
    edgeMessage: 'Hors de la zone : retour vers la France.',
  };
}

/** Zone des Écrins : le rectangle historique, retour vers le centre du massif. */
export function createEcrinsZone() {
  const center = { name: 'centre du massif', kind: 'lieu', alt: null, ...toLocal(45.0, 6.325) };
  return {
    contains: inZone,
    returnTarget: () => center,
    edgeMessage: 'Bord de la carte : retour vers le centre du massif.',
  };
}
