// Fiche du point choisi sur la carte : nom du lieu, altitude du sol et précision du relief.
import { toL93 } from '../geo/lambert93.js';
import { decodeBil, isMissing } from '../tiles/bil.js';
import { departmentName } from './departements.js';

const REVERSE = 'https://data.geopf.fr/geocodage/reverse';
const WMS = 'https://data.geopf.fr/wms-r/wms';
const LAYERS = [
  { id: 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93', quality: 'LiDAR HD (50 cm)' },
  { id: 'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES', quality: 'IGN standard' },
  { id: 'ELEVATION.ELEVATIONGRIDCOVERAGE.SRTM3', quality: 'approximatif (hors de France)' },
];
const TIMEOUT_MS = 8000; // au-delà, la fiche affiche « Point choisi »
const NEAR_M = 1500; // un lieu-dit ou un sommet plus loin ne nomme plus le point : on garde la commune

export const UNKNOWN_POINT = { name: 'Point choisi', sub: '', ground: null, quality: null };

async function placeName(lat, lon, fetch) {
  const r = await fetch(`${REVERSE}?lon=${lon.toFixed(5)}&lat=${lat.toFixed(5)}&index=poi&limit=5`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`géocodage : ${r.status}`);
  const feats = ((await r.json()).features || []).map((f) => f.properties || {});
  const has = (p, c) => (p.category || []).includes(c);
  const commune = feats.find((p) => has(p, 'commune'));
  const local = feats.find((p) => !has(p, 'administratif') && (p.distance ?? 0) <= NEAR_M);
  const best = local || commune;
  if (!best) return { name: 'Point choisi', sub: '' };
  const name = best.toponym || best.name?.[0] || 'Point choisi';
  const town = commune ? commune.toponym || commune.name?.[0] : best.city?.[0];
  const dep = departmentName((best.depcode || commune?.depcode || [])[0])
    || feats.find((p) => has(p, 'département'))?.toponym || '';
  return { name, sub: [town !== name ? town : '', dep].filter(Boolean).join(', ') };
}

async function ground(lat, lon, fetch) {
  const [e, n] = toL93(lat, lon);
  const bbox = [e - 1, n - 1, e + 1, n + 1].map((v) => v.toFixed(1)).join(',');
  for (const layer of LAYERS) {
    const p = new URLSearchParams({
      SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: layer.id, STYLES: '', CRS: 'EPSG:2154',
      BBOX: bbox, WIDTH: '2', HEIGHT: '2', FORMAT: 'image/x-bil;bits=32',
    });
    const r = await fetch(`${WMS}?${p}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw new Error(`relief : ${r.status}`);
    const v = Array.from(decodeBil(await r.arrayBuffer(), 2) || []).find((x) => !isMissing(x));
    if (v === undefined) continue;
    const last = layer === LAYERS[LAYERS.length - 1];
    if (last && v <= 1) return { ground: 0, quality: 'Mer' };
    return { ground: Math.round(v), quality: layer.quality };
  }
  // Toutes les couches ont répondu sans donnée, SRTM compris : pleine mer.
  return { ground: 0, quality: 'Mer' };
}

/** Nom, sous-titre, sol et précision du relief au point. Un échec n'empêche jamais de décoller. */
export async function describePoint(lat, lon, { fetch = globalThis.fetch?.bind(globalThis) } = {}) {
  const [place, relief] = await Promise.allSettled([placeName(lat, lon, fetch), ground(lat, lon, fetch)]);
  return {
    ...(place.status === 'fulfilled' ? place.value : { name: UNKNOWN_POINT.name, sub: '' }),
    ...(relief.status === 'fulfilled' ? relief.value : { ground: null, quality: null }),
  };
}
