// Cœur du vol, commun aux sites : entrées → pilote automatique → planeur → carrés → rendu.
import * as THREE from 'three';
import { RequestQueue, LOAD_CONCURRENCY } from '../tiles/queue.js';
import { TileManager, createSource } from '../tiles/manager.js';
import { SceneRenderer } from '../render/scene.js';
import { sunPosition } from '../sun/sun.js';
import { createGlider, stepGlider, setAllure, ALLURES, MAX_DT } from './glider.js';
import { createAutopilot, setTarget, autopilotInput } from './autopilot.js';
import { loadPlaces, nearestPlace } from '../ui/places.js';
import { createHud, reliefQuality } from '../ui/hud.js';
import { createControls, VIEWS } from '../ui/controls.js';
import { createPanel } from '../ui/panel.js';
import { makeFoldable } from '../ui/fold.js';
import { createDebugPanel } from '../ui/debug.js';
import { loadLabels, pickLabels, createLabelLayer } from '../ui/labels.js';
import { createWfsLabels } from '../labels/wfsLabels.js';
import { cachingFetch, limitFetch } from '../tiles/cache.js';
import { createMinimap, formatKm } from '../ui/minimap.js';
import { createOverflown } from '../ui/overflown.js';
import { canTakeOff } from './takeoff.js';
import { createFpsGuard } from './fpsGuard.js';
import { toLatLon } from '../geo/frame.js';

/**
 * Configuration d'un site (Écrins, France).
 * @typedef {object} SiteConfig
 * @property {'ecrins'|'france'} id
 * @property {string|null} placesUrl   destinations du panneau ; null = pas de destinations
 * @property {string|null} labelsUrl   noms des lieux préparés ; null = aucun
 * @property {boolean} [labelsWfs]      noms demandés en direct à la BD TOPO de l'IGN, autour du planeur
 * @property {(places: object[]) => {x: number, z: number, y: number|null, heading: number, agl: number, allure?: number}} start
 *           départ dans le repère local. Au décollage : y = max(y, sol + agl) ; y null = exactement sol + agl
 * @property {boolean} autoTakeoff     décollage automatique, sans l'écran d'accueil
 * @property {boolean} [objects]       bâtiments en volume près du planeur
 * @property {{contains: (x: number, z: number) => boolean, returnTarget: (x: number, z: number) => object, edgeMessage: string}} zone
 *           zone de vol, et point de retour quand on en sort
 * @property {((pos: {lat: number, lon: number}) => void)|null} onChangePlace
 *           « Changer de lieu » (bouton #change-place et touche Échap), à la position actuelle
 */

/** Lance le simulateur pour ce site. */
export async function startFlight(site) {
  const canvas = document.getElementById('view');
  const params = new URLSearchParams(location.search);
  // Finesse du maillage : 2 par défaut (mesuré le 22/11/2026 sur carte graphique intégrée Intel :
  // 25 images/s en finesse 1, 53 en finesse 2, sans différence visible). ?stride=1 pour la pleine finesse.
  const stride = [1, 2, 4, 8, 16].includes(Number(params.get('stride'))) ? Number(params.get('stride')) : 2;
  const renderer = new SceneRenderer(canvas, { stride });
  const camera = new THREE.PerspectiveCamera(60, 1, 1, 400000);
  camera.rotation.order = 'YXZ';
  const resize = () => {
    renderer.resize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  // 5 carrés à la fois = 10 requêtes (relief + orthophoto) ; la limite stricte est dans la source.
  const queue = new RequestQueue({ concurrency: LOAD_CONCURRENCY });
  const source = createSource({ orthoMode: params.get('ortho') === 'wmts' ? 'wmts' : 'wms' });
  // Bâtiments en volume près du planeur (site France) ; ?objets=0 les coupe.
  const tiles = new TileManager({ source, queue, objects: Boolean(site.objects) && params.get('objets') !== '0' });
  const debug = params.has('debug') ? createDebugPanel({ source, tiles, queue }) : null;
  const heightAt = (x, z) => tiles.heightAt(x, z);
  const hud = createHud();
  let viewName = 'devant';
  const toggles = { labels: false, map: false, immersive: false };
  let paused = false;
  const pausedEl = document.getElementById('paused');
  const helpEl = document.getElementById('help');
  const unhideEl = document.getElementById('unhide');
  const setPaused = (p) => { paused = p; pausedEl.hidden = !p || !helpEl.hidden; };
  const setImmersive = (on) => {
    toggles.immersive = on;
    document.body.classList.toggle('immersive', on);
    unhideEl.hidden = !on;
  };
  const openHelp = () => { helpEl.hidden = false; setPaused(true); };
  const closeHelp = () => { helpEl.hidden = true; setPaused(false); };
  document.getElementById('help-btn').addEventListener('click', openHelp);
  document.getElementById('help-close').addEventListener('click', closeHelp);
  unhideEl.addEventListener('click', () => setImmersive(false));
  const controls = createControls({
    onAllure: (d) => setAllure(glider, glider.allure + d),
    onView: (name) => { viewName = name; },
    onToggle: (what) => {
      if (what === 'labels' && !site.labelsUrl && !site.labelsWfs) { hud.flash('Noms des lieux : bientôt.', last / 1000); return; }
      if (what === 'immersive') setImmersive(!toggles.immersive);
      else toggles[what] = !toggles[what];
    },
    onPause: () => (helpEl.hidden ? setPaused(!paused) : closeHelp()),
  });
  const ap = createAutopilot();

  const places = site.placesUrl ? await loadPlaces(site.placesUrl) : [];
  const start = site.start(places);
  const glider = createGlider({ x: start.x, y: start.y ?? 2000, z: start.z });
  glider.heading = start.heading;
  if (start.allure !== undefined) setAllure(glider, start.allure);

  // Noms des lieux (touche i) : chargés à part, le vol n'en dépend pas.
  let labels = [];
  if (site.labelsUrl) loadLabels(site.labelsUrl).then((l) => { labels = l; }).catch((e) => console.warn(e));
  // Site France : noms chargés autour du planeur, seulement quand ils sont affichés (3 requêtes à la fois).
  const wfsLabels = site.labelsWfs ? createWfsLabels({ fetch: cachingFetch(limitFetch(globalThis.fetch.bind(globalThis), 3)) }) : null;
  const labelLayer = createLabelLayer(document.getElementById('labels'));
  let shownLabels = [];
  let lastLabels = -Infinity;
  const minimapCanvas = document.getElementById('minimap');
  const minimap = createMinimap(minimapCanvas);
  let lastMap = -Infinity;
  const vTmp = new THREE.Vector3();
  // Position à l'écran d'un point du paysage, ou null s'il est derrière la caméra.
  const toScreen = (x, y, z) => {
    vTmp.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
    if (vTmp.z > -1) return null;
    vTmp.applyMatrix4(camera.projectionMatrix);
    return { sx: ((vTmp.x + 1) / 2) * window.innerWidth, sy: ((1 - vTmp.y) / 2) * window.innerHeight };
  };

  const qGlider = new THREE.Quaternion();
  const qView = new THREE.Quaternion();
  const eGlider = new THREE.Euler();
  const eView = new THREE.Euler();
  let flying = false;
  let visible = [];
  let loading = 0;
  let lastTiles = -Infinity;
  let lastRelief = -Infinity;
  let lastSun = -Infinity;
  let sunTime = null;
  // Soleil calculé pour la position du planeur (recalculé toutes les 10 s en vol).
  const updateSun = () => {
    if (!sunTime) return;
    const { lat, lon } = toLatLon(glider.x, glider.z);
    renderer.setSun(sunPosition(sunTime, lat, lon).dir);
  };
  let relief = '—';
  let last = performance.now();

  makeFoldable(document.getElementById('hud'), { key: 'survol.replie.hud', name: 'le tableau de bord' });
  makeFoldable(document.getElementById('panel'), { key: 'survol.replie.panneau', name: 'le panneau destination et heure' });

  const panel = createPanel({
    places,
    onGo: (p) => { setTarget(ap, p); hud.flash(`Pilote automatique : cap sur ${p.name}`, last / 1000); },
    onTime: (t) => { sunTime = t; updateSun(); },
  });
  if (!places.length) {
    // Pas de destinations (site France) : le panneau ne garde que l'heure.
    document.getElementById('dest').closest('.row').hidden = true;
    document.querySelector('#panel .title').textContent = 'Heure';
    for (const el of [document.getElementById('hud-target'), document.getElementById('hud-target').previousElementSibling]) el.hidden = true;
  }
  if (site.onChangePlace) {
    const changePlace = () => site.onChangePlace(toLatLon(glider.x, glider.z));
    document.getElementById('change-place')?.addEventListener('click', changePlace);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && helpEl.hidden) changePlace(); });
  }
  const overflown = places.length ? null : createOverflown();

  // On ne décolle qu'une fois le paysage autour du départ chargé (voir takeoff.js), avec une barre d'avancement.
  const takeoff = document.getElementById('takeoff');
  takeoff.disabled = true;
  takeoff.textContent = 'Chargement du paysage…';
  const bar = document.createElement('div');
  bar.className = 'load';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', 'Chargement du paysage');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.innerHTML = '<div class="load-bar"></div>';
  takeoff.before(bar);
  const showProgress = (p) => {
    const pct = Math.floor(p * 100);
    bar.firstChild.style.width = `${pct}%`;
    bar.setAttribute('aria-valuenow', String(pct));
    takeoff.textContent = `Chargement du paysage : ${pct} %`;
  };
  let progress = 0;
  const readyToFly = () => {
    takeoff.disabled = false;
    takeoff.textContent = 'Décoller';
    bar.hidden = true;
  };
  takeoff.addEventListener('click', () => {
    document.getElementById('start').hidden = true;
    const ground = heightAt(glider.x, glider.z);
    glider.y = start.y === null ? ground + start.agl : Math.max(glider.y, ground + start.agl);
    flying = true;
  });

  const fpsGuard = createFpsGuard();
  function frame(now) {
    const dt = Math.min((now - last) / 1000, MAX_DT);
    last = now;
    if (takeoff.disabled) {
      const ground = tiles.hasGroundAt(start.x, start.z);
      // Avant le départ, on se place déjà à la hauteur de décollage : on charge ce qu'on verra vraiment.
      if (ground) {
        const g = heightAt(glider.x, glider.z);
        glider.y = start.y === null ? g + start.agl : Math.max(start.y, g + start.agl);
      }
      if (canTakeOff({ progress, ground, elapsedMs: now })) {
        readyToFly();
        if (site.autoTakeoff) takeoff.click();
      } else showProgress(progress);
    }
    if (flying && !paused) {
      const manual = controls.input();
      const wasEdge = ap.active && ap.reason === 'bord';
      const input = autopilotInput(ap, glider, { manual, heightAt, zone: site.zone }) ?? manual;
      if (!wasEdge && ap.active && ap.reason === 'bord') hud.flash(site.zone.edgeMessage, now / 1000);
      stepGlider(glider, input, dt, heightAt);
    }
    // Le choix des carrés est recalculé dix fois par seconde.
    if (now - lastTiles > 100) {
      lastTiles = now;
      ({ visible, loading, progress } = tiles.update({ x: glider.x, y: glider.y, z: glider.z, heading: glider.heading }));
    }
    renderer.syncTiles(visible);
    camera.position.set(glider.x, glider.y, glider.z);
    // Orientation du planeur, puis direction du regard choisie (vue latérale, arrière, dessous).
    qGlider.setFromEuler(eGlider.set(glider.pitch, -glider.heading, -glider.bank, 'YXZ'));
    const v = VIEWS[viewName];
    qView.setFromEuler(eView.set(v.pitch, v.yaw, 0, 'YXZ'));
    camera.quaternion.copy(qGlider).multiply(qView);
    camera.updateMatrixWorld();
    if (toggles.labels) {
      if (now - lastLabels > 200) {
        lastLabels = now;
        if (wfsLabels) labels = wfsLabels.update(glider.x, glider.z);
        shownLabels = pickLabels(labels, {
          cam: camera.position, project: toScreen, heightAt, width: window.innerWidth, height: window.innerHeight,
        });
        // Noms BD TOPO : altitude des sommets, cols et refuges lue sur le relief chargé (affinée à mesure).
        if (wfsLabels) for (const { label: l } of shownLabels) if (l.kind === 'sommet' || l.kind === 'col' || l.kind === 'refuge') l.alt = Math.round(heightAt(l.x, l.z));
      }
      labelLayer.show(shownLabels, toScreen);
    } else if (shownLabels.length) {
      shownLabels = [];
      labelLayer.hide();
    }
    if (now - lastSun > 10000) { lastSun = now; updateSun(); }
    if (overflown) { const { lat, lon } = toLatLon(glider.x, glider.z); overflown.update(lat, lon, now); }
    if (now - lastRelief > 500) {
      lastRelief = now;
      const layers = tiles.layersAt(glider.x, glider.z);
      relief = layers.length ? reliefQuality(layers) : '—';
    }
    const dest = ap.active ? ap.target : panel.selected();
    const destDistance = dest ? Math.hypot(dest.x - glider.x, dest.z - glider.z) : 0;
    minimapCanvas.hidden = !toggles.map;
    if (toggles.map && now - lastMap > 100) {
      lastMap = now;
      minimap.draw({ glider, target: dest, distance: destDistance });
    }
    renderer.render(camera);
    if (fpsGuard.tick(now, flying && !paused && !document.hidden && renderer.treesVisible && renderer.treeCount > 0)) {
      renderer.setTreesVisible(false);
      hud.flash('Affichage trop lent : arbres en volume coupés.', now / 1000);
    }
    hud.update({
      glider, autopilot: ap, loading, now: now / 1000, viewName, allureName: ALLURES[glider.allure].name,
      near: overflown
        ? (overflown.name() ? { place: { name: overflown.name() }, distance: 0 } : null)
        : nearestPlace(places, glider.x, glider.z),
      reliefDown: !!tiles.lastError,
      relief,
      target: dest ? { place: dest, distanceText: formatKm(destDistance) } : null,
    });
    debug?.frame(now, visible.length);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Accès pour les tests et le panneau de mesure.
  window.__sim = {
    isPaused: () => paused,
    glider, autopilot: ap, tiles, queue, source, toggles, visibleCount: () => visible.length, progress: () => progress,
    treeCount: () => renderer.treeCount, treesVisible: () => renderer.treesVisible,
    setTreesVisible: (on) => renderer.setTreesVisible(on),
    labelCount: () => labels.length, shownLabels: () => shownLabels.map((l) => l.label.name),
  };
}
