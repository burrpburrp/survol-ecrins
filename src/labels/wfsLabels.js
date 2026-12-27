// Noms des lieux du site France (touche i), demandés en direct à la BD TOPO de l'IGN (WFS) par
// carrés de 10 km autour du planeur, seulement quand les noms sont affichés.
import { l93ToLocal, localToL93 } from '../geo/frame.js';

const WFS = 'https://data.geopf.fr/wfs/ows';
/** Côté d'un carré de noms (m, Lambert-93). */
export const CELL = 10000;
/** Rayon (m) autour du planeur dans lequel on charge les carrés de noms. */
export const RADIUS = 25000;

/** Couches BD TOPO interrogées, avec le filtre qui ne garde que ce qu'on affiche. */
export const LAYERS = [
  { type: 'BDTOPO_V3:detail_orographique', filter: "nature IN ('Sommet','Pic','Montagne','Col')" },
  { type: 'BDTOPO_V3:zone_d_habitation', filter: "nature IN ('Lieu-dit habité')" },
  { type: 'BDTOPO_V3:plan_d_eau', filter: "nature IN ('Lac','Retenue','Glacier, névé')" },
  { type: 'BDTOPO_V3:zone_d_activite_ou_d_interet', filter: "nature IN ('Refuge')" },
];

export function labelsUrl({ type, filter }, [e0, n0, e1, n1]) {
  const p = new URLSearchParams({
    SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: type, COUNT: '2000',
    OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:2154', PROPERTYNAME: 'toponyme,nature,importance,geometrie',
    CQL_FILTER: `BBOX(geometrie,${e0},${n0},${e1},${n1},'EPSG:2154') AND toponyme IS NOT NULL AND ${filter}`,
  });
  return `${WFS}?${p}`;
}

// Portée (km) selon le genre et l'importance BD TOPO (1 = la plus grande), proche de celle des Écrins.
const pick = (imp, table) => table[Math.min(Math.max(imp, 1), table.length) - 1];
export function kindAndReach(nature, importance) {
  const imp = Number(importance) || 5;
  switch (nature) {
    case 'Sommet': case 'Pic': case 'Montagne': return ['sommet', pick(imp, [40, 25, 15, 8, 8, 8])];
    case 'Col': return ['col', pick(imp, [15, 15, 15, 10, 10, 10])];
    case 'Lieu-dit habité': return ['village', pick(imp, [25, 15, 10, 5, 5, 3])];
    case 'Lac': case 'Retenue': return ['lac', pick(imp, [12, 12, 12, 12, 4, 4])];
    case 'Glacier, névé': return ['glacier', pick(imp, [15, 15, 15, 8, 8, 8])];
    case 'Refuge': return ['refuge', 8];
    default: return null;
  }
}

/** Point représentatif : le point lui-même, ou le centre du plus grand anneau extérieur. */
export function anchorL93(geom) {
  if (!geom) return null;
  if (geom.type === 'Point') return geom.coordinates;
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  let best = null;
  let bestArea = -1;
  for (const poly of polys) {
    const ring = poly[0];
    if (!ring?.length) continue;
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      a += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f;
    }
    const area = Math.abs(a / 2);
    const c = a ? [cx / (3 * a), cy / (3 * a)] : ring[0];
    if (area > bestArea) { bestArea = area; best = c; }
  }
  return best;
}

/** Réponse WFS → noms au format de src/ui/labels.js (x, z dans le repère local ; altitude lue plus tard sur le relief). */
export function parseLabels(geojson) {
  const out = [];
  for (const f of geojson?.features ?? []) {
    const { toponyme, nature, importance } = f.properties ?? {};
    const kr = toponyme && kindAndReach(nature, importance);
    const p = kr && anchorL93(f.geometry);
    if (!p) continue;
    out.push({ name: toponyme, kind: kr[0], alt: null, reach: kr[1] * 1000, ...l93ToLocal(p[0], p[1]) });
  }
  return out;
}

/**
 * Noms autour du planeur. update(x, z) lance le chargement des carrés manquants (une seule fois par
 * carré ; un échec est retenté au passage suivant, 30 s après) et rend la liste des noms connus.
 */
export function createWfsLabels({ fetch, now = () => Date.now() }) {
  const cells = new Map(); // "i/j" → { labels, failedAt, loading }
  let all = [];
  const rebuild = () => {
    const seen = new Set();
    all = [];
    for (const c of cells.values()) for (const l of c.labels ?? []) {
      const key = `${l.kind}|${l.name}|${Math.round(l.x / 500)}|${Math.round(l.z / 500)}`;
      if (!seen.has(key)) { seen.add(key); all.push(l); } // un même lac à cheval sur deux carrés
    }
  };
  async function load(key, bbox) {
    const c = { loading: true, labels: null, failedAt: null };
    cells.set(key, c);
    try {
      const parts = await Promise.all(LAYERS.map(async (layer) => {
        const res = await fetch(labelsUrl(layer, bbox));
        if (!res.ok) throw new Error(`noms indisponibles (${res.status})`);
        return parseLabels(await res.json());
      }));
      c.labels = parts.flat();
      rebuild();
    } catch {
      c.failedAt = now();
    } finally {
      c.loading = false;
    }
  }
  return {
    update(x, z) {
      const [e, n] = localToL93(x, z);
      const r = Math.ceil(RADIUS / CELL);
      const ci = Math.floor(e / CELL), cj = Math.floor(n / CELL);
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          const i = ci + di, j = cj + dj;
          // Distance du planeur au carré : on ne charge que ceux qui touchent le rayon.
          const dx = Math.max(i * CELL - e, 0, e - (i + 1) * CELL);
          const dy = Math.max(j * CELL - n, 0, n - (j + 1) * CELL);
          if (Math.hypot(dx, dy) > RADIUS) continue;
          const key = `${i}/${j}`;
          const c = cells.get(key);
          if (c && (c.loading || c.labels || now() - c.failedAt < 30000)) continue;
          load(key, [i * CELL, j * CELL, (i + 1) * CELL, (j + 1) * CELL]);
        }
      }
      return all;
    },
    get count() { return all.length; },
  };
}
