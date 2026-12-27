// Quand laisser décoller : le paysage autour du départ est chargé, ou l'attente a assez duré.
export const FULL_WAIT_MS = 60000; // IGN lent : on part dès que le sol sous le départ est connu
export const MAX_WAIT_MS = 90000; // IGN en panne : on part quand même (le planeur évite le relief)

export function canTakeOff({ progress, ground, elapsedMs }) {
  if (progress >= 1) return true;
  if (ground && elapsedMs >= FULL_WAIT_MS) return true;
  return elapsedMs >= MAX_WAIT_MS;
}
