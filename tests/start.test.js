import { describe, expect, test, it } from 'vitest';
import { parseStart, startSearch, franceRoute } from '../src/sites/start.js';

const zone = { containsLatLon: (lat, lon) => lat > 41 && lat < 52 && lon > -6 && lon < 10 };

describe('départ dans l’adresse', () => {
  test('aller-retour', () => {
    const s = { lat: 42.73, lon: -0.0097, cap: 200, h: 600, allure: 0 };
    expect(startSearch(s)).toBe('?lat=42.73000&lon=-0.00970&cap=200&h=600&allure=0');
    expect(parseStart(startSearch(s))).toEqual(s);
  });
  test('valeurs par défaut', () => {
    expect(parseStart('?lat=45&lon=6.3')).toEqual({ lat: 45, lon: 6.3, cap: 0, h: 600, allure: 0 });
  });
  test('valeurs invalides', () => {
    expect(parseStart('?lat=abc&lon=6')).toBeNull();
    expect(parseStart('?lon=6')).toBeNull();
    expect(parseStart('')).toBeNull();
    expect(parseStart('?lat=45&lon=6&h=999&cap=400&allure=7')).toEqual({ lat: 45, lon: 6, cap: 40, h: 600, allure: 0 });
  });
});

describe('franceRoute', () => {
  test('sans départ : la carte', () => {
    expect(franceRoute('', zone)).toEqual({ screen: 'map', depuis: null, message: null });
  });
  test('départ valide : le vol', () => {
    expect(franceRoute('?lat=45&lon=6', zone).screen).toBe('flight');
  });
  test('départ hors zone : la carte avec un message', () => {
    expect(franceRoute('?lat=40.4&lon=-3.7', zone)).toEqual({
      screen: 'map', depuis: { lat: 40.4, lon: -3.7 }, message: 'Choisissez un point en France ou sur ses côtes.',
    });
  });
  test('depuis=lat,lon : la carte centrée sur ce point', () => {
    expect(franceRoute('?depuis=45.1,6.2', zone)).toEqual({ screen: 'map', depuis: { lat: 45.1, lon: 6.2 }, message: null });
  });
});

describe('adresse abîmée', () => {
  const zone = { containsLatLon: () => true };
  it('lat ou lon illisible → carte avec un message', () => {
    expect(franceRoute('?lat=abc&lon=6', zone)).toEqual({ screen: 'map', depuis: null, message: 'Adresse de départ illisible : choisissez un point sur la carte.' });
  });
  it('depuis hors des bornes → ignoré', () => {
    expect(franceRoute('?depuis=999,999', zone)).toEqual({ screen: 'map', depuis: null, message: null });
  });
});
