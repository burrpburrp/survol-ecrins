// Cap choisi en faisant tourner la flèche autour du repère (carte nord en haut).
const NAMES = ['nord', 'nord-nord-est', 'nord-est', 'est-nord-est', 'est', 'est-sud-est', 'sud-est', 'sud-sud-est',
  'sud', 'sud-sud-ouest', 'sud-ouest', 'ouest-sud-ouest', 'ouest', 'ouest-nord-ouest', 'nord-ouest', 'nord-nord-ouest'];

/** Cap en degrés (0 à 359) du repère vers le pointeur, en coordonnées d'écran (y vers le bas). */
export function headingFromPointer(pin, pointer) {
  const deg = Math.round((Math.atan2(pointer.x - pin.x, pin.y - pointer.y) * 180) / Math.PI);
  return ((deg % 360) + 360) % 360;
}

/** Nom du cap sur 16 directions, en toutes lettres. */
export const capName = (deg) => NAMES[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
