// Caches : en mémoire (LRU) et dans le navigateur (Cache API « ign-v1 »).

export class LruCache {
  constructor(maxEntries, onEvict = () => {}) {
    this.max = maxEntries;
    this.onEvict = onEvict;
    this.map = new Map(); // l'ordre d'insertion sert d'ordre d'usage
  }
  get size() { return this.map.size; }
  has(k) { return this.map.has(k); }
  peek(k) { return this.map.get(k); }
  get(k) {
    if (!this.map.has(k)) return undefined;
    const v = this.map.get(k);
    this.map.delete(k);
    this.map.set(k, v);
    return v;
  }
  set(k, v) {
    this.map.delete(k);
    this.map.set(k, v);
    while (this.map.size > this.max) {
      const [oldK, oldV] = this.map.entries().next().value;
      this.map.delete(oldK);
      this.onEvict(oldK, oldV);
    }
  }
  delete(k) {
    const v = this.map.get(k);
    if (this.map.delete(k)) this.onEvict(k, v);
  }
  values() { return this.map.values(); }
}

/** Requêtes IGN simultanées au plus, pour toute la page (5 carrés × relief et photo). */
export const MAX_REQUESTS = 10;

export const CACHE_NAME = 'ign-v1';
export const CACHE_ORTHO = 'ign-ortho-v1';
const isElevationUrl = (url) => /FORMAT=image%2Fx-bil/i.test(url);
// Emprises des bâtiments (WFS BD TOPO), gardées avec le relief.
const isBuildingsUrl = (url) => /data\.geopf\.fr\/wfs/.test(url) && /batiment/i.test(url);
// Orthophotos de l'IGN : WMS-R (FORMAT encodé) ou tuiles WMTS (FORMAT en clair).
const isOrthoUrl = (url) => /data\.geopf\.fr/.test(url) && /FORMAT=image(%2F|\/)(jpeg|png)/i.test(url);

/**
 * Enveloppe fetch : les réponses valides de relief (Cache API « ign-v1 ») et d'orthophoto
 * (« ign-ortho-v1 », au plus maxOrtho entrées, les plus anciennes effacées d'abord) sont gardées
 * sous l'URL de la requête, pour qu'un second passage soit presque instantané.
 */
export function cachingFetch(fetchFn, { caches = globalThis.caches, maxOrtho = 3000 } = {}) {
  const opening = new Map();
  const open = (name) => {
    if (!opening.has(name)) opening.set(name, caches.open(name).catch(() => null));
    return opening.get(name);
  };
  let orthoCount = null; // lu une fois, puis suivi en mémoire

  const trimOrtho = async (cache) => {
    if (orthoCount === null) orthoCount = (await cache.keys()).length;
    else orthoCount++;
    if (orthoCount <= maxOrtho) return;
    const keys = await cache.keys();
    const excess = keys.length - maxOrtho;
    for (let i = 0; i < excess; i++) await cache.delete(keys[i]).catch(() => {});
    orthoCount = Math.min(keys.length, maxOrtho);
  };

  return async (url, opts) => {
    const kind = !caches ? null : isElevationUrl(url) ? 'elev' : isBuildingsUrl(url) ? 'wfs' : isOrthoUrl(url) ? 'ortho' : null;
    if (!kind) return fetchFn(url, opts);
    const cache = await open(kind === 'ortho' ? CACHE_ORTHO : CACHE_NAME);
    const hit = cache && (await cache.match(url).catch(() => undefined));
    if (hit) return hit;
    const res = await fetchFn(url, opts);
    const type = res.headers?.get?.('content-type') || '';
    if (!cache || !res.ok) return res;
    if ((kind === 'elev' && type.startsWith('image/x-bil')) || (kind === 'wfs' && type.includes('json'))) {
      await cache.put(url, res.clone()).catch(() => {});
    } else if (kind === 'ortho' && type.startsWith('image/')) {
      try {
        await cache.put(url, res.clone());
        await trimOrtho(cache);
      } catch { /* quota plein ou cache indisponible : on s'en passe */ }
    }
    return res;
  };
}

// Réponse 429 (trop de requêtes) : pause de toutes les requêtes, 1 s puis 2, 4, 8 s au plus ; la
// requête refusée repart ensuite, au plus MAX_429 fois avant d'être rendue telle quelle (échec).
const PAUSE_MIN_MS = 1000;
const PAUSE_MAX_MS = 8000;
const MAX_429 = 5;

/**
 * Enveloppe fetch : au plus `max` requêtes réseau en même temps (politesse envers l'IGN).
 * Une requête annulée pendant qu'elle attend sa place n'est jamais envoyée. Un refus 429 met tout en
 * pause un moment, puis la requête refusée est renvoyée.
 */
export function limitFetch(fetchFn, max = MAX_REQUESTS) {
  let active = 0;
  let pausedUntil = 0; // IGN débordé (429) : plus rien ne part avant cette heure
  let pause = 0; // durée de la dernière pause, doublée à chaque refus de suite
  let timer = null;
  const waiting = [];
  const next = () => {
    const wait = pausedUntil - Date.now();
    if (wait > 0) {
      timer ??= setTimeout(() => { timer = null; next(); }, wait);
      return;
    }
    while (active < max && waiting.length) {
      const w = waiting.shift();
      if (w.signal?.aborted) { w.reject(new DOMException('requête annulée', 'AbortError')); continue; }
      active++;
      Promise.resolve().then(() => fetchFn(w.url, w.opts)).then(
        (res) => {
          if (res?.status === 429 && w.tries < MAX_429) {
            // Refusé pour excès de requêtes : pause générale, puis on la renvoie en tête de file.
            w.tries++;
            pause = Math.min(PAUSE_MAX_MS, pause ? pause * 2 : PAUSE_MIN_MS);
            pausedUntil = Math.max(pausedUntil, Date.now() + pause);
            waiting.unshift(w);
            return;
          }
          if (res?.status !== 429) pause = 0;
          w.resolve(res);
        },
        w.reject,
      ).finally(() => { active--; next(); });
    }
  };
  return (url, opts) => new Promise((resolve, reject) => {
    const signal = opts?.signal;
    if (signal?.aborted) { reject(new DOMException('requête annulée', 'AbortError')); return; }
    const w = { url, opts, signal, resolve, reject, tries: 0 };
    waiting.push(w);
    signal?.addEventListener('abort', () => {
      const i = waiting.indexOf(w);
      if (i >= 0) { waiting.splice(i, 1); reject(new DOMException('requête annulée', 'AbortError')); }
    }, { once: true });
    next();
  });
}
