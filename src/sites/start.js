// Départ du site France, écrit dans l'adresse : ?lat=…&lon=…&cap=…&h=…&allure=…

export const HEIGHTS = [150, 600, 1500];
export const OUT_OF_ZONE = 'Choisissez un point en France ou sur ses côtes.';
export const BAD_ADDRESS = 'Adresse de départ illisible : choisissez un point sur la carte.';

const num = (v) => (v === null || v.trim() === '' ? NaN : Number(v));

/** Départ lu dans l'adresse, ou null si lat ou lon manque ou n'est pas un nombre. */
export function parseStart(search) {
  const p = new URLSearchParams(search);
  const lat = num(p.get('lat'));
  const lon = num(p.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const capRaw = Math.round(num(p.get('cap')));
  const cap = Number.isFinite(capRaw) ? ((capRaw % 360) + 360) % 360 : 0;
  const h = HEIGHTS.includes(num(p.get('h'))) ? num(p.get('h')) : 600;
  const allure = [0, 1, 2].includes(num(p.get('allure'))) ? num(p.get('allure')) : 0;
  return { lat, lon, cap, h, allure };
}

/** Adresse (partie « ? ») d'un départ. */
export function startSearch({ lat, lon, cap, h, allure }) {
  return `?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&cap=${cap}&h=${h}&allure=${allure}`;
}

/** Écran à ouvrir d'après l'adresse : le vol, ou la carte (centrée, avec un message éventuel). */
export function franceRoute(search, zone) {
  const start = parseStart(search);
  if (start) {
    if (zone.containsLatLon(start.lat, start.lon)) return { screen: 'flight', start };
    return { screen: 'map', depuis: { lat: start.lat, lon: start.lon }, message: OUT_OF_ZONE };
  }
  const p = new URLSearchParams(search);
  const d = (p.get('depuis') || '').split(',').map(num);
  const valid = d.length === 2 && d.every(Number.isFinite) && Math.abs(d[0]) <= 90 && Math.abs(d[1]) <= 180;
  const depuis = valid ? { lat: d[0], lon: d[1] } : null;
  return { screen: 'map', depuis, message: p.has('lat') || p.has('lon') ? BAD_ADDRESS : null };
}
