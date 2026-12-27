"""Fabrique src/geo/zone-france.json : contour simplifié de la France métropolitaine et de la Corse,
et zone de vol autorisée (contour élargi de 30 km), en Lambert-93 (mètres entiers).

    pip install shapely pyproj
    python3 scripts/zone/fabriquer.py

Source : Natural Earth 10 m, pays (domaine public), lu sur GitHub.
"""
import json
import urllib.request

from pyproj import Transformer
from shapely.geometry import MultiPolygon, box, shape
from shapely.ops import transform, unary_union

URL = ('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/'
       'geojson/ne_10m_admin_0_countries.geojson')
SORTIE = 'src/geo/zone-france.json'

with urllib.request.urlopen(URL) as r:
    pays = json.load(r)
france = next(f for f in pays['features'] if f['properties'].get('ADM0_A3') == 'FRA')
# Métropole et Corse seulement : on laisse l'outre-mer.
geom = shape(france['geometry']).intersection(box(-6, 41, 10, 52))
vers_l93 = Transformer.from_crs('EPSG:4326', 'EPSG:2154', always_xy=True).transform
l93 = transform(vers_l93, geom)
# Petites îles (moins de 2 km²) : sans intérêt pour la zone, elles alourdiraient le fichier.
parts = [p for p in (l93.geoms if isinstance(l93, MultiPolygon) else [l93]) if p.area > 2e6]
contour = unary_union(parts).simplify(1000)
zone = contour.buffer(30000).simplify(2000)


def anneaux(g):
    polys = g.geoms if isinstance(g, MultiPolygon) else [g]
    out = []
    for p in polys:
        out.append([[round(x), round(y)] for x, y in p.exterior.coords])
        out.extend([[round(x), round(y)] for x, y in i.coords] for i in p.interiors)
    return out


json.dump({
    'source': 'Natural Earth 10 m (domaine public), Lambert-93',
    'outline': anneaux(contour),
    'zone': anneaux(zone),
}, open(SORTIE, 'w'), separators=(',', ':'))
print(SORTIE, len(open(SORTIE).read()) // 1024, 'ko')
