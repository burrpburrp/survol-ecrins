// Derniers départs, gardés dans le navigateur.
export const RECENT_KEY = 'survol.france.departs';
const MAX = 5;
const SAME_M = 1000;

const metres = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180));

/** localStorage, ou null quand le navigateur le refuse (cookies bloqués, mode privé strict). */
export function browserStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** Liste des derniers départs, le plus récent d'abord ; [] si le stockage manque ou est illisible. */
export function loadRecent(storage) {
  try {
    const list = JSON.parse(storage?.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((e) => e && Number.isFinite(e.lat) && Number.isFinite(e.lon)) : [];
  } catch {
    return [];
  }
}

/** Ajoute un départ en tête ; un ancien départ à moins de 1 km est remplacé. Ne lève jamais d'erreur. */
export function addRecent(storage, entry) {
  const item = { ...entry, date: new Date().toISOString() };
  const list = [item, ...loadRecent(storage).filter((e) => metres(e, item) >= SAME_M)].slice(0, MAX);
  try { storage?.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* stockage plein ou refusé : tant pis */ }
  return list;
}
