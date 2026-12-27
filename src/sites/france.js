// Site France : carte de choix du départ, puis vol sans limite à partir du point choisi.
import zoneData from '../geo/zone-france.json';
import { createFranceZone } from '../geo/zone.js';
import { initFrame } from '../geo/frame.js';
import { franceFrame } from './franceFrame.js';
import { franceRoute } from './start.js';

const zone = createFranceZone(zoneData);

export { franceFrame };

/** @returns {import('../flight/app.js').SiteConfig} */
export function franceSite(start) {
  return {
    id: 'france',
    placesUrl: null,
    labelsUrl: null,
    labelsWfs: true, // noms demandés en direct à la BD TOPO (touche i)
    start: () => ({ x: 0, z: 0, y: null, heading: (start.cap * Math.PI) / 180, agl: start.h, allure: start.allure }),
    autoTakeoff: true,
    objects: true,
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
