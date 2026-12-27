// Site France : carte de choix du départ, puis vol sans limite à partir du point choisi.
import zoneData from '../geo/zone-france.json';
import { createFranceZone } from '../geo/zone.js';
import { initFrame } from '../geo/frame.js';
import { toL93 } from '../geo/lambert93.js';
import { franceRoute } from './start.js';

const zone = createFranceZone(zoneData);

/** Grille de racines alignée sur Lambert-93, sans limite, et repère centré sur le départ. */
export function franceFrame(lat, lon) {
  const [e, n] = toL93(lat, lon);
  return { cx: Math.round(e), cy: Math.round(n), grid: { e0: 0, n0: 7340032, size: 131072, roots: null } };
}

/** @returns {import('../flight/app.js').SiteConfig} */
export function franceSite(start) {
  return {
    id: 'france',
    placesUrl: null,
    labelsUrl: null,
    start: () => ({ x: 0, z: 0, y: null, heading: (start.cap * Math.PI) / 180, agl: start.h, allure: start.allure }),
    autoTakeoff: true,
    zone,
    onChangePlace: ({ lat, lon }) => { location.href = `./?depuis=${lat.toFixed(5)},${lon.toFixed(5)}`; },
  };
}

const route = franceRoute(location.search, zone);
if (route.screen === 'flight') {
  initFrame(franceFrame(route.start.lat, route.start.lon));
  const { startFlight } = await import('../flight/app.js');
  startFlight(franceSite(route.start));
} else {
  const { openMap } = await import('../choose/mapScreen.js');
  openMap({ depuis: route.depuis, message: route.message, zone });
}
