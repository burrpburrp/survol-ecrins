// Site des Écrins : départ près du Pré de Madame Carle, cap sur la Barre des Écrins.
import { startFlight } from '../flight/app.js';
import { createEcrinsZone } from '../geo/zone.js';

/** @type {import('../flight/app.js').SiteConfig} */
export const ECRINS = {
  id: 'ecrins',
  placesUrl: './data/places.json',
  labelsUrl: './data/labels.json',
  start(places) {
    const byName = (n) => places.find((p) => p.name === n);
    const pmc = byName('Pré de Madame Carle');
    const barre = byName('Barre des Écrins');
    const x = pmc.x + 5500;
    const z = pmc.z - 1500;
    return { x, z, y: 3500, heading: Math.atan2(barre.x - x, -(barre.z - z)), agl: 300 };
  },
  autoTakeoff: false,
  zone: createEcrinsZone(),
  onChangePlace: null,
};

startFlight(ECRINS);
