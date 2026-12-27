// Écran de départ du site France : carte de la couverture du relief, recherche, choix du point et du cap.
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './choose.css';
import { searchPlaces } from './search.js';
import { describePoint } from './pointInfo.js';
import { headingFromPointer, capName } from './heading.js';
import { loadRecent, addRecent, browserStorage } from './recent.js';
import { startSearch, HEIGHTS, OUT_OF_ZONE } from '../sites/start.js';
import { createPrefetcher } from './prefetch.js';

const ALLURES = ['Flânerie', 'Promenade', 'Voyage'];
const FRANCE_BOUNDS = [[-5.3, 41.2], [9.7, 51.2]];

const wmts = (layer, format) => 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0'
  + `&LAYER=${layer}&STYLE=normal&TILEMATRIXSET=PM&FORMAT=${format}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;

const STYLE = {
  version: 8,
  sources: {
    plan: { type: 'raster', tiles: [wmts('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png')], tileSize: 256, maxzoom: 19, attribution: '© IGN — cartes.gouv.fr' },
    photo: { type: 'raster', tiles: [wmts('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg')], tileSize: 256, maxzoom: 19 },
    relief: { type: 'raster', tiles: [wmts('IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW', 'image/png')], tileSize: 256, maxzoom: 18 },
  },
  layers: [
    { id: 'plan', type: 'raster', source: 'plan', paint: { 'raster-saturation': -0.5 } },
    { id: 'photo', type: 'raster', source: 'photo', layout: { visibility: 'none' } },
    // Pas de mode « multiplier » dans MapLibre : une opacité moyenne garde les noms du plan lisibles.
    { id: 'relief', type: 'raster', source: 'relief', paint: { 'raster-opacity': 0.55 } },
  ],
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmtM = (v) => `${Math.round(v).toLocaleString('fr-FR')} m`;

const TEMPLATE = `
  <header class="ch-bar">
    <h1>Survol de la France</h1>
    <div class="ch-search">
      <input id="ch-q" type="search" autocomplete="off" placeholder="Rechercher un lieu : commune, sommet, lac…" aria-label="Rechercher un lieu" />
      <ul id="ch-suggest" role="listbox" hidden></ul>
    </div>
  </header>
  <div id="ch-map"></div>
  <div class="ch-legend">
    <div><span class="sw lidar"></span>Relief LiDAR HD (très précis)</div>
    <div><span class="sw std"></span>Relief IGN standard (zones claires)</div>
  </div>
  <div class="ch-mode" role="group" aria-label="Fond de carte">
    <button type="button" data-mode="plan" aria-pressed="true">Plan</button><button type="button" data-mode="photo" aria-pressed="false">Photo</button>
  </div>
  <aside id="ch-panel" aria-live="polite"></aside>
  <footer class="ch-credits">© IGN — cartes.gouv.fr</footer>`;

/** Ouvre la carte de choix du départ. depuis : point à montrer (retour de vol), message : avertissement. */
export function openMap({ depuis = null, message = null, zone, storage = browserStorage() }) {
  const root = document.getElementById('choose');
  root.innerHTML = TEMPLATE;
  root.hidden = false;
  document.body.classList.add('choosing');
  const panel = root.querySelector('#ch-panel');

  const map = new maplibregl.Map({
    container: root.querySelector('#ch-map'), style: STYLE, bounds: FRANCE_BOUNDS,
    dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-left');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
  window.__map = map; // pour les tests

  // ----- Point choisi -----
  const choice = { lat: 0, lon: 0, cap: 0, h: 600, allure: 0, info: null, inZone: false };
  let marker = null;
  let token = 0;

  // Le paysage du départ se télécharge pendant qu'on règle le vol : le décollage sera presque immédiat.
  let prep = null;
  const showPrep = () => {
    const el = panel.querySelector('#ch-prep');
    if (!el || prep === null) return;
    el.textContent = prep >= 1 ? 'Paysage prêt pour le décollage' : `Préparation du paysage : ${Math.floor(prep * 100)} %`;
  };
  const prefetcher = createPrefetcher({ onProgress: (p) => { prep = p; showPrep(); } });

  const pinEl = document.createElement('div');
  pinEl.className = 'ch-pin';
  pinEl.innerHTML = '<div class="ch-arrow" title="Glisser la flèche pour choisir le cap"><svg viewBox="0 0 40 60" aria-hidden="true"><path d="M20 2 L36 28 L24 25 L24 52 L16 52 L16 25 L4 28 Z"/></svg></div><div class="ch-dot"></div><div class="ch-tip">glisser la flèche pour choisir le cap</div>';
  const arrow = pinEl.querySelector('.ch-arrow');
  const setArrow = () => { arrow.style.transform = `rotate(${choice.cap}deg)`; };

  arrow.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    arrow.setPointerCapture(e.pointerId);
    map.dragPan.disable(); // la carte ne bouge pas pendant qu'on oriente la flèche
    pinEl.classList.add('turned');
    const move = (ev) => {
      const r = pinEl.querySelector('.ch-dot').getBoundingClientRect();
      choice.cap = headingFromPointer({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, { x: ev.clientX, y: ev.clientY });
      setArrow();
      const capEl = panel.querySelector('#ch-cap');
      if (capEl) capEl.textContent = `${choice.cap}° (${capName(choice.cap)})`;
    };
    const up = () => { arrow.removeEventListener('pointermove', move); map.dragPan.enable(); prefetcher.update({ cap: choice.cap }); };
    arrow.addEventListener('pointermove', move);
    arrow.addEventListener('pointerup', up, { once: true });
    arrow.addEventListener('pointercancel', up, { once: true });
  });
  pinEl.addEventListener('click', (e) => e.stopPropagation());

  function choose(lat, lon, preset = {}) {
    Object.assign(choice, { lat, lon, info: null }, preset);
    choice.inZone = zone.containsLatLon(lat, lon);
    if (!marker) marker = new maplibregl.Marker({ element: pinEl, anchor: 'center' });
    marker.setLngLat([lon, lat]).addTo(map);
    setArrow();
    prep = null;
    renderPoint();
    if (!choice.inZone) { prefetcher.stop(); return; }
    prefetcher.start({ lat, lon, cap: choice.cap, h: choice.h });
    const mine = ++token;
    describePoint(lat, lon).then((info) => {
      if (mine !== token) return;
      choice.info = info;
      if (info.ground != null) prefetcher.update({ ground: info.ground });
      renderPoint();
    });
  }

  // ----- Panneau -----
  function renderEmpty(note = null) {
    const recent = loadRecent(storage);
    panel.innerHTML = `
      ${note ? `<p class="ch-note">${esc(note)}</p>` : ''}
      <h2>Où voulez-vous décoller ?</h2>
      <p>Cliquez sur la carte pour poser le point de départ, ou cherchez un lieu par son nom.</p>
      <p>Les zones ombrées ont le relief le plus précis ; ailleurs le relief reste correct, en moins détaillé.</p>
      ${recent.length ? `<h3>Derniers départs</h3><ul class="ch-recent">${recent.map((r, i) => `<li><button type="button" data-i="${i}">${esc(r.name)}<small>cap ${esc(capName(r.cap))} · ${esc(r.h)} m</small></button></li>`).join('')}</ul>` : ''}`;
    panel.querySelectorAll('.ch-recent button').forEach((b) => b.addEventListener('click', () => {
      const r = recent[Number(b.dataset.i)];
      map.flyTo({ center: [r.lon, r.lat], zoom: 12 });
      choose(r.lat, r.lon, { cap: r.cap, h: r.h, allure: r.allure });
    }));
  }

  function chips(name, values, current, label) {
    return `<div class="ch-chips" role="group" aria-label="${name}">${values.map((v, i) => `<button type="button" data-${name}="${i}" aria-pressed="${v === current || i === current}">${label(v)}</button>`).join('')}</div>`;
  }

  function renderPoint() {
    if (!choice.inZone) {
      panel.innerHTML = `<p class="ch-note">${esc(OUT_OF_ZONE)}</p><h2>Point hors de la zone</h2><p>Le survol couvre la France métropolitaine, la Corse et une bande de 30 km autour.</p>`;
      return;
    }
    const info = choice.info;
    const name = info ? info.name : 'Recherche du lieu…';
    panel.innerHTML = `
      <h2>${esc(name)}</h2>
      <p class="ch-sub">${esc(info?.sub || '')}</p>
      <dl>
        <dt>Sol</dt><dd>${info?.ground != null ? fmtM(info.ground) : '—'}</dd>
        <dt>Relief</dt><dd>${esc(info?.quality || '—')}</dd>
        <dt>Cap</dt><dd id="ch-cap">${choice.cap}° (${esc(capName(choice.cap))})</dd>
      </dl>
      <h3>Hauteur au-dessus du sol</h3>
      ${chips('h', HEIGHTS, choice.h, (v) => fmtM(v))}
      <h3>Allure</h3>
      ${chips('allure', ALLURES, choice.allure, (v) => v)}
      <button id="ch-go" type="button">Décoller</button>
      <p id="ch-prep" class="ch-prep" aria-live="off"></p>
      <button id="ch-cancel" type="button" class="ch-link">Choisir un autre point</button>`;
    panel.querySelectorAll('[data-h]').forEach((b) => b.addEventListener('click', () => { choice.h = HEIGHTS[Number(b.dataset.h)]; prefetcher.update({ h: choice.h }); renderPoint(); }));
    panel.querySelectorAll('[data-allure]').forEach((b) => b.addEventListener('click', () => { choice.allure = Number(b.dataset.allure); renderPoint(); }));
    panel.querySelector('#ch-cancel').addEventListener('click', () => { token++; prefetcher.stop(); prep = null; marker?.remove(); renderEmpty(); });
    panel.querySelector('#ch-go').addEventListener('click', takeoff);
    showPrep();
  }

  function takeoff() {
    const start = { lat: choice.lat, lon: choice.lon, cap: choice.cap, h: choice.h, allure: choice.allure };
    addRecent(storage, { ...start, name: choice.info?.name || 'Point choisi' });
    location.search = startSearch(start);
  }

  map.on('click', (e) => choose(e.lngLat.lat, e.lngLat.lng));

  // ----- Fond Plan / Photo -----
  root.querySelectorAll('.ch-mode button').forEach((b) => b.addEventListener('click', () => {
    const photo = b.dataset.mode === 'photo';
    map.setLayoutProperty('photo', 'visibility', photo ? 'visible' : 'none');
    map.setLayoutProperty('plan', 'visibility', photo ? 'none' : 'visible');
    root.querySelectorAll('.ch-mode button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));

  // ----- Recherche -----
  const q = root.querySelector('#ch-q');
  const list = root.querySelector('#ch-suggest');
  let results = [];
  let timer = 0;
  let asked = 0;
  const pick = (p) => {
    list.hidden = true;
    q.value = p.name;
    map.flyTo({ center: [p.lon, p.lat], zoom: 12 });
    choose(p.lat, p.lon);
  };
  const show = (html) => { list.innerHTML = html; list.hidden = !html; };
  q.addEventListener('input', () => {
    clearTimeout(timer);
    const text = q.value.trim();
    if (text.length < 3) { results = []; show(''); return; }
    timer = setTimeout(async () => {
      const mine = ++asked;
      try {
        const r = await searchPlaces(text);
        if (mine !== asked) return;
        results = r;
        show(r.length
          ? r.map((p, i) => `<li role="option"><button type="button" data-i="${i}">${esc(p.name)}<small>${esc([p.kind, p.detail].filter(Boolean).join(' · '))}</small></button></li>`).join('')
          : '<li class="ch-empty">Aucun lieu trouvé</li>');
        list.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => pick(results[Number(b.dataset.i)])));
      } catch {
        if (mine === asked) { results = []; show('<li class="ch-empty">Recherche indisponible</li>'); }
      }
    }, 250);
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && results[0]) pick(results[0]);
    if (e.key === 'Escape') show('');
  });

  // ----- État initial -----
  if (depuis) {
    map.jumpTo({ center: [depuis.lon, depuis.lat], zoom: 11 });
    if (message) renderEmpty(message); // point refusé (hors zone) : on le montre sans le poser
    else choose(depuis.lat, depuis.lon);
  } else {
    renderEmpty(message);
  }
  return map;
}
