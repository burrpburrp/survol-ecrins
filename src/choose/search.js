// Recherche d'un lieu par son nom (géocodage IGN, autocomplétion), métropole seulement.
import { departmentOfZip } from './departements.js';

export const TIMEOUT_MS = 8000; // au-delà : « Recherche indisponible »
const COMPLETION = 'https://data.geopf.fr/geocodage/completion';
// Familles trop générales pour décrire un lieu : on prend le type plus précis qui les accompagne.
const GENERIC = new Set(['administratif', "zone d'habitation", 'hydrographie', "zone d'activité ou d'intérêt", 'orographie']);

export const kindOf = (types = []) => types.find((t) => !GENERIC.has(t)) ?? types[0] ?? '';

/** Lieux dont le nom commence par le texte tapé. Rejette si le service échoue. */
export async function searchPlaces(text, { fetch = globalThis.fetch?.bind(globalThis) } = {}) {
  const url = `${COMPLETION}?text=${encodeURIComponent(text)}&maximumResponses=6&type=PositionOfInterest`;
  const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`recherche : ${r.status}`);
  const { results = [] } = await r.json();
  return results
    .filter((x) => x.metropole && Number.isFinite(x.x) && Number.isFinite(x.y))
    .map((x) => {
      const name = x.names?.[0] ?? x.fulltext;
      const dep = departmentOfZip(x.zipcode);
      const city = x.city && x.city !== name ? x.city : '';
      return { name, kind: kindOf(x.poiType), detail: [city, dep].filter(Boolean).join(', '), lat: x.y, lon: x.x };
    });
}
