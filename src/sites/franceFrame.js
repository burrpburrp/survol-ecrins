// Repère du site France : grille de racines alignée sur Lambert-93, centrée sur le départ.
import { toL93 } from '../geo/lambert93.js';

/** Grille de racines alignée sur Lambert-93, sans limite, et repère centré sur le départ. */
export function franceFrame(lat, lon) {
  const [e, n] = toL93(lat, lon);
  return { cx: Math.round(e), cy: Math.round(n), grid: { e0: 0, n0: 7340032, size: 131072, roots: null } };
}
