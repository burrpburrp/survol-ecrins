// Lieu survolé (site France) : la commune sous le planeur, par le géocodage inverse de l'IGN.
const REVERSE = 'https://data.geopf.fr/geocodage/reverse';

const metres = (a, b) => {
  const dy = (a.lat - b.lat) * 111320;
  const dx = (a.lon - b.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
};

export function createOverflown({ fetch = globalThis.fetch?.bind(globalThis), minIntervalMs = 5000, minMoveM = 500 } = {}) {
  let current = null;
  let last = null; // { lat, lon, t } du dernier appel
  let busy = false;
  return {
    update(lat, lon, nowMs) {
      if (busy) return;
      if (last && (nowMs - last.t < minIntervalMs || metres(last, { lat, lon }) < minMoveM)) return;
      last = { lat, lon, t: nowMs };
      busy = true;
      fetch(`${REVERSE}?lon=${lon.toFixed(5)}&lat=${lat.toFixed(5)}&index=poi&limit=5`, { signal: AbortSignal.timeout(8000) })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (!j) return; // service en erreur : on garde le dernier nom
          // Réponse sans commune (en mer, loin des côtes) : plus de nom plutôt qu'un nom resté loin derrière.
          const f = j.features?.find((x) => (x.properties?.category || []).includes('commune'));
          current = f ? f.properties.toponym || f.properties.name?.[0] || null : null;
        })
        .catch(() => {})
        .finally(() => { busy = false; });
    },
    name: () => current,
  };
}
