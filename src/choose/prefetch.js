// Préchargement : pendant qu'on lit la fiche du point et qu'on règle le cap, on télécharge déjà le
// paysage du départ. Les réponses de l'IGN restent dans le cache du navigateur : au décollage, le
// simulateur les y retrouve presque instantanément.
import { initFrame } from '../geo/frame.js';
import { franceFrame } from '../sites/franceFrame.js';
import { TileManager, createSource } from '../tiles/manager.js';
import { RequestQueue, LOAD_CONCURRENCY } from '../tiles/queue.js';

export const TICK_MS = 300;

/** Point de vue du planeur au départ, dans le repère centré sur le point choisi. */
export function startView({ cap, h }, ground) {
  return { x: 0, z: 0, y: ground + h, heading: (cap * Math.PI) / 180, ground };
}

/**
 * Précharge le paysage autour du point choisi. update() change le cap ou la hauteur sans repartir
 * de zéro ; un nouveau point (start) abandonne le précédent. onProgress(p) reçoit l'avancement 0..1.
 */
export function createPrefetcher({
  onProgress = () => {},
  makeSource = () => createSource(),
  makeQueue = () => new RequestQueue({ concurrency: LOAD_CONCURRENCY }),
  timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) },
} = {}) {
  let source = null;
  let run = null; // { tiles, queue, params, timer }

  const tick = () => {
    if (!run) return;
    const { tiles, params } = run;
    // Sol au départ : celui de la fiche, sinon celui des carrés déjà reçus.
    const ground = params.ground ?? (tiles.hasGroundAt(0, 0) ? tiles.heightAt(0, 0) : 0);
    const { progress } = tiles.update(startView(params, ground));
    onProgress(progress);
    if (progress < 1) run.timer = timers.set(tick, TICK_MS);
    else run.timer = null;
  };

  const stop = () => {
    if (!run) return;
    if (run.timer !== null) timers.clear(run.timer);
    run.queue.reprioritize(() => null); // annule ce qui attend encore
    run = null;
  };

  return {
    /** Nouveau point : { lat, lon, cap, h, ground? }. */
    start(params) {
      stop();
      source ??= makeSource();
      initFrame(franceFrame(params.lat, params.lon));
      const queue = makeQueue();
      run = { tiles: new TileManager({ source, queue, objects: true }), queue, params: { ...params }, timer: null };
      tick();
    },
    /** Cap, hauteur ou sol connus après coup, pour le même point. */
    update(changes) {
      if (!run) return;
      Object.assign(run.params, changes);
      if (run.timer === null) tick();
    },
    stop,
    get active() { return run !== null; },
  };
}
