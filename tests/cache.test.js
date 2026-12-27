import { describe, expect, test, vi } from 'vitest';
import { LruCache, cachingFetch, CACHE_ORTHO } from '../src/tiles/cache.js';

describe('LruCache', () => {
  test('évince la clé la moins récemment vue', () => {
    const evicted = [];
    const c = new LruCache(2, (k, v) => evicted.push(k));
    c.set('a', 1);
    c.set('b', 2);
    expect(c.get('a')).toBe(1);
    c.set('c', 3);
    expect(evicted).toEqual(['b']);
    expect(c.has('b')).toBe(false);
    expect(c.size).toBe(2);
  });
  test('peek ne rafraîchit pas', () => {
    const evicted = [];
    const c = new LruCache(2, (k) => evicted.push(k));
    c.set('a', 1);
    c.set('b', 2);
    c.peek('a');
    c.set('c', 3);
    expect(evicted).toEqual(['a']);
  });
});

describe('cachingFetch (Cache API « ign-v1 »)', () => {
  function fakeCaches() {
    const caches = new Map(); // nom → { store, cache }
    const make = () => {
      const store = new Map(); // l'ordre d'insertion sert d'ordre d'ancienneté
      const cache = {
        match: vi.fn(async (url) => store.get(url)?.clone()),
        put: vi.fn(async (url, res) => { store.delete(url); store.set(url, res); }),
        keys: vi.fn(async () => [...store.keys()].map((url) => ({ url }))),
        delete: vi.fn(async (req) => store.delete(typeof req === 'string' ? req : req.url)),
      };
      return { store, cache };
    };
    const get = (name) => { if (!caches.has(name)) caches.set(name, make()); return caches.get(name); };
    const elev = get('ign-v1');
    return { open: vi.fn(async (name) => get(name).cache), cache: elev.cache, store: elev.store, named: get };
  }
  const BIL_URL = 'https://data.geopf.fr/wms-r/wms?FORMAT=image%2Fx-bil%3Bbits%3D32&X=1';
  const bilResponse = () => new Response(new ArrayBuffer(8), { headers: { 'content-type': 'image/x-bil;bits=32' } });

  test('emprises des bâtiments (WFS) gardées avec le relief, pas un XML d’erreur', async () => {
    const caches = fakeCaches();
    const url = 'https://data.geopf.fr/wfs/ows?SERVICE=WFS&TYPENAMES=BDTOPO_V3%3Abatiment&BBOX=1';
    let body = new Response('{"features":[]}', { headers: { 'content-type': 'application/json' } });
    const net = vi.fn(async () => body);
    const f = cachingFetch(net, { caches });
    await f(url);
    await f(url);
    expect(net).toHaveBeenCalledTimes(1);
    expect(caches.open).toHaveBeenCalledWith('ign-v1');
    body = new Response('<xml/>', { headers: { 'content-type': 'text/xml' } });
    await f(`${url}2`);
    expect(caches.store.has(`${url}2`)).toBe(false);
  });

  test('met en cache une réponse de relief, puis la ressert sans réseau', async () => {
    const caches = fakeCaches();
    const net = vi.fn(async () => bilResponse());
    const f = cachingFetch(net, { caches });
    await f(BIL_URL);
    const again = await f(BIL_URL);
    expect(net).toHaveBeenCalledTimes(1);
    expect(caches.open).toHaveBeenCalledWith('ign-v1');
    expect((await again.arrayBuffer()).byteLength).toBe(8);
  });

  test('ne met pas en cache un XML d’erreur', async () => {
    const caches = fakeCaches();
    const net = vi.fn(async () => new Response('<xml/>', { headers: { 'content-type': 'text/xml' } }));
    const f = cachingFetch(net, { caches });
    await f(BIL_URL);
    await f('https://data.geopf.fr/wms-r/wms?FORMAT=image%2Fjpeg');
    expect(caches.cache.put).not.toHaveBeenCalled();
    expect(caches.named(CACHE_ORTHO).cache.put).not.toHaveBeenCalled();
  });

  const jpeg = (url) => `https://data.geopf.fr/wms-r/wms?FORMAT=image%2Fjpeg&BBOX=${url}`;
  const jpegResponse = () => new Response('jpeg', { headers: { 'content-type': 'image/jpeg' } });

  test('orthophoto servie depuis le cache au second appel', async () => {
    const caches = fakeCaches();
    const net = vi.fn(async () => jpegResponse());
    const f = cachingFetch(net, { caches });
    await f(jpeg(1));
    const again = await f(jpeg(1));
    expect(net).toHaveBeenCalledTimes(1);
    expect(caches.open).toHaveBeenCalledWith(CACHE_ORTHO);
    expect(await again.text()).toBe('jpeg');
  });

  test('tuile WMTS d’orthophoto aussi gardée', async () => {
    const caches = fakeCaches();
    const net = vi.fn(async () => jpegResponse());
    const f = cachingFetch(net, { caches });
    const url = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&FORMAT=image/jpeg&TILEMATRIX=15';
    await f(url);
    await f(url);
    expect(net).toHaveBeenCalledTimes(1);
  });

  test('au-delà de maxOrtho, les plus anciennes sont effacées', async () => {
    const caches = fakeCaches();
    const f = cachingFetch(vi.fn(async () => jpegResponse()), { caches, maxOrtho: 2 });
    await f(jpeg(1));
    await f(jpeg(2));
    await f(jpeg(3));
    const store = caches.named(CACHE_ORTHO).store;
    expect([...store.keys()]).toEqual([jpeg(2), jpeg(3)]);
  });

  test('une erreur HTTP d’orthophoto n’est pas gardée', async () => {
    const caches = fakeCaches();
    const f = cachingFetch(vi.fn(async () => new Response('x', { status: 503, headers: { 'content-type': 'image/jpeg' } })), { caches });
    await f(jpeg(1));
    expect(caches.named(CACHE_ORTHO).store.size).toBe(0);
  });

  test('sans Cache API : simple passage au réseau', async () => {
    const net = vi.fn(async () => bilResponse());
    await cachingFetch(net, { caches: undefined })(BIL_URL);
    expect(net).toHaveBeenCalledTimes(1);
  });
});
