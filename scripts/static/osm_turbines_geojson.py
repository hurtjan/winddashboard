#!/usr/bin/env python3
"""OSM-Windräder des Produzenten (out/sandbox_wka_osm.json, EPSG:31287) als
WGS84-GeoJSON im Format von geodata/existing_turbines.geojson.

Nur für die statische Testversion: Die Kachel-Pipeline zählt damit
n_existing_turbines je Potenzialfläche, ohne die lizenzierte Datei.

Aufruf: python osm_turbines_geojson.py IN.json OUT.geojson
"""
import json
import sys

from pyproj import Transformer

src, dst = sys.argv[1], sys.argv[2]
osm = json.load(open(src))
t = Transformer.from_crs(osm.get("crs", "EPSG:31287"), 4326, always_xy=True)
feats = []
for x, y in osm["punkte"]:
    lon, lat = t.transform(x, y)
    feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]},
                  "properties": {"quelle": "OSM"}})
json.dump({"type": "FeatureCollection", "features": feats}, open(dst, "w"), separators=(",", ":"))
print(f"{len(feats)} OSM-Windräder → {dst}")
