// Garde-fou de fluidité : si l'affichage reste sous minFps pendant une fenêtre entière, alors que les
// arbres en volume sont affichés, on les coupe (une seule fois). Les débuts de vol (chargements,
// construction des maillages) et les pages masquées ne comptent pas.
export const MIN_FPS = 25;
const MAX_GAP_MS = 250;

export function createFpsGuard({ minFps = MIN_FPS, windowMs = 5000, graceMs = 10000 } = {}) {
  let since = null; // début du vol mesuré
  let winStart = null;
  let frames = 0;
  let tripped = false;
  let prev = null;
  return {
    /** À chaque image. active : vol en cours, page visible, arbres affichés. Rend true au moment de couper. */
    tick(now, active) {
      if (tripped) return false;
      const gap = prev === null ? 0 : now - prev;
      prev = now;
      if (!active) { winStart = null; frames = 0; return false; }
      // Image espacée de plus d'un quart de seconde : page ralentie par le navigateur (fenêtre
      // cachée, onglet en arrière-plan), pas une carte graphique lente. On recommence la mesure.
      if (gap > MAX_GAP_MS) { winStart = null; frames = 0; return false; }
      since ??= now;
      if (now - since < graceMs) return false;
      if (winStart === null) { winStart = now; frames = 0; return false; }
      frames++;
      if (now - winStart < windowMs) return false;
      const fps = (frames * 1000) / (now - winStart);
      winStart = now;
      frames = 0;
      if (fps < minFps) { tripped = true; return true; }
      return false;
    },
    get tripped() { return tripped; },
  };
}
