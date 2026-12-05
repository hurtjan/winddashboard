#!/usr/bin/env python3
"""Zusatzdaten der statischen Testversion.

1. OSM-Windräder (out/sandbox_wka_osm.json, EPSG:31287) → WGS84-GeoJSON
   OUT/data/osm_turbines.json. Ersetzt in der statischen Version den
   lizenzierten Anlagendatensatz, der nicht weitergegeben werden darf.
2. Gemeindegrenzen (out/gemeinden.geojson, Statistik Austria, CC BY 4.0) →
   Vektorkacheln RASTER/municipalities.mbtiles, Layer `municipalities`, Feld `AGS`
   (= GKZ) wie der Kachelsatz municipalities-at des Kachelservers.

Aufruf: python build_extras.py PRODUCER_OUT RASTER_DIR OUT_DIR
"""
import json
import os
import subprocess
import sys

import geopandas as gpd
from pyproj import Transformer

prod, raster, out = sys.argv[1:4]
os.makedirs(os.path.join(out, "data"), exist_ok=True)

osm = json.load(open(os.path.join(prod, "sandbox_wka_osm.json")))
t = Transformer.from_crs(osm.get("crs", "EPSG:31287"), 4326, always_xy=True)
feats = []
for x, y in osm["punkte"]:
    lon, lat = t.transform(x, y)
    feats.append({"type": "Feature", "properties": {},
                  "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]}})
json.dump({"type": "FeatureCollection",
           "attribution": "© OpenStreetMap-Mitwirkende, ODbL (" + osm.get("quelle", "") + ")",
           "features": feats},
          open(os.path.join(out, "data/osm_turbines.json"), "w"), separators=(",", ":"))
print(f"OSM-Windräder: {len(feats)}")

g = gpd.read_file(os.path.join(prod, "gemeinden.geojson")).to_crs(4326)
g = g.rename(columns={"GKZ": "AGS", "PG": "name"})[["AGS", "name", "geometry"]]
gj = os.path.join(raster, "municipalities.geojson")
g.to_file(gj, driver="GeoJSON")
subprocess.run(["tippecanoe", "--force", "-o", os.path.join(raster, "municipalities.mbtiles"),
                "-l", "municipalities", "--minimum-zoom=5", "--maximum-zoom=12",
                "--no-tile-size-limit", "--detect-shared-borders", "--simplification=4",
                "--no-tile-stats", gj], check=True)
print(f"Gemeinden: {len(g)}")
