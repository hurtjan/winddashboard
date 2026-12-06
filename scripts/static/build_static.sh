#!/bin/bash
# Statische Testversion (GitHub Pages) bauen: Kacheln als PMTiles, Labor-Raster,
# OSM-Windräder, SvelteKit mit adapter-static. Ausgabe: build/ (so wie sie ist
# in das Pages-Repository).
#
#   scripts/static/build_static.sh tiles   # Kacheln neu (lange: Band-Extraktion ~1 h)
#   scripts/static/build_static.sh site    # nur Seite + Daten kopieren
#   scripts/static/build_static.sh         # beides
#   scripts/static/build_static.sh check DIR   # Prüfungen über einen Ausgabeordner
#
# Pages-Ausgabe mit Vorschau: scripts/static/build_pages.sh
#
# Umgebung (Defaults in Klammern):
#   PRODUCER   Produzenten-Ausgabe (…/abschichtung/out)
#   PIPE_DIR   Arbeitsverzeichnis der Kachel-Pipeline (~/NoBackup/winddashboard/static-pipeline)
#   PY         Python mit rasterio/geopandas/shapely (abschichtung/.venv)
#   PY_TILES   Python mit pmtiles, mercantile, pillow, mbutil, rasterio
#   Bestandsanlagen: in der Kachel-Pipeline nur OSM (out/sandbox_wka_osm.json),
#              nie die lizenzierte Datei — auch nicht für abgeleitete Zahlen
#              wie n_existing_turbines.
#   BASE_PATH  (/iqopi-wk-test)
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PRODUCER="${PRODUCER:-/Users/jhurt/Documents/master_windkraft/abschichtung/out}"
PIPE_DIR="${PIPE_DIR:-$HOME/NoBackup/winddashboard/static-pipeline}"
PY="${PY:-/Users/jhurt/Documents/master_windkraft/abschichtung/.venv/bin/python}"
PY_TILES="${PY_TILES:-$HOME/NoBackup/winddashboard/pmtiles-venv/bin/python}"
BASE_PATH="${BASE_PATH:-/iqopi-wk-test}"
# Geteilte Datenwurzel; ungleich BASE_PATH = Vorschau ohne eigene Daten.
DATA_BASE="${DATA_BASE:-$BASE_PATH}"
WATERMARK="${WATERMARK:-ENTWURF}"
# Zielordner (optional); KEEP_SUBDIR wird dort beim Abgleich nicht gelöscht.
OUT="${OUT:-}"
LABOR_FILES="${LABOR_FILES:-flaechenlabor.json flaechenlabor.tif flaechenlabor_gelaende.tif sandbox_wind.tif sandbox_wind.json windrosen.json}"
STAGE="${STAGE:-$HOME/NoBackup/winddashboard/static-stage}"   # Kacheln + OSM-Anlagen
export PATH="$(dirname "$PY_TILES"):$PATH"
step="${1:-all}"

tiles() {
	# Pipeline in einer Kopie, damit die versionierten geodata/ unberührt bleiben.
	rm -rf "$PIPE_DIR"; mkdir -p "$PIPE_DIR/scripts/raster" "$PIPE_DIR/geodata"
	cp "$REPO"/scripts/*.py "$PIPE_DIR/scripts/"
	cp "$REPO"/geodata/* "$PIPE_DIR/geodata/"
	# Bestandsanlagen nur aus OSM (lizenzierte Datei darf nicht in Abgeleitetes)
	rm -f "$PIPE_DIR/geodata/existing_turbines.geojson"
	"$PY" "$REPO/scripts/static/osm_turbines_geojson.py" "$PRODUCER/sandbox_wka_osm.json" "$PIPE_DIR/geodata/existing_turbines.geojson"
	cp "$PRODUCER/abschichtung.tif" "$PRODUCER/abschichtung.bands.json" "$PIPE_DIR/scripts/raster/"
	cd "$PIPE_DIR"
	"$PY" scripts/extract_band_geojson.py
	LAYERS=$("$PY" -c "
import json,sys; sys.path.insert(0,'scripts')
from generate_bands_config import MANIFEST, select_bands, variant_layer_bands
m=json.load(open(MANIFEST))
print(' '.join(f'-L {b[\"name\"]}:geodata/{b[\"name\"]}.geojson' for b in list(select_bands(m))+list(variant_layer_bands(m))))
")
	tippecanoe --output scripts/raster/windkraft_exclusion_bands.mbtiles --force \
		--minimum-zoom=5 --maximum-zoom=14 --no-tile-size-limit --simplification=4 \
		--detect-shared-borders --no-tile-stats $LAYERS
	"$PY" scripts/extract_possible_zones.py
	"$PY" scripts/build_zone_tiles.py
	"$PY" scripts/create_classification_from_simplified.py
	(cd scripts/raster && "$PY_TILES" ../convert_raster.py)
	rm -f "$PIPE_DIR/geodata/existing_turbines.geojson"
	mkdir -p "$STAGE"
	"$PY" "$REPO/scripts/static/build_extras.py" "$PRODUCER" "$PIPE_DIR/scripts/raster" "$STAGE"
	R="$PIPE_DIR/scripts/raster"
	"$PY_TILES" "$REPO/scripts/static/pack_pmtiles.py" "$STAGE/tiles" \
		windkraft_exclusion_bands="$R/windkraft_exclusion_bands.mbtiles" \
		windkraft_possible_zones="$R/windkraft_possible_zones.mbtiles" \
		windkraft_possible_zones_1km="$R/windkraft_possible_zones_1km.mbtiles" \
		windkraft_possible_zones_1d2km="$R/windkraft_possible_zones_1d2km.mbtiles" \
		windkraft_possible_zones_800m="$R/windkraft_possible_zones_800m.mbtiles" \
		windkraft_classification="$R/windkraft_classification.mbtiles" \
		municipalities-at="$R/municipalities.mbtiles"
}

site() {
	cd "$REPO"
	rm -rf build
	PUBLIC_STATIC_TILES=1 BASE_PATH="$BASE_PATH" STATIC_DATA_BASE="$DATA_BASE" STATIC_WATERMARK="$WATERMARK" npm run build
	if [ "$DATA_BASE" = "$BASE_PATH" ]; then
		# Hauptseite: trägt die geteilten Daten (Kacheln, Kartendaten, Labordaten).
		cp -R "$STAGE/tiles" build/tiles
		cp "$STAGE/data/osm_turbines.json" build/data/
		rm -rf build/labor-data; mkdir -p build/labor-data
		for f in $LABOR_FILES; do cp "$PRODUCER/$f" build/labor-data/; done
		cp "$REPO/scripts/static/README.pages.md" build/README.md
		touch build/.nojekyll
	else
		# Vorschau unter der Hauptseite: nur die App, Daten kommen von $DATA_BASE.
		rm -rf build/data build/labor-data build/tiles
	fi
	if [ -n "$OUT" ]; then
		mkdir -p "$OUT"
		rsync -a --delete --exclude "${KEEP_SUBDIR:-__none__}" build/ "$OUT/"
		echo "→ $OUT"
	fi
}

check() {
	# Prüfungen über die ganze Ausgabe (auch zusammengesetzte Seiten).
	local dir="${1:-$REPO/build}"
	# Der lizenzierte Anlagendatensatz darf nie im Build liegen.
	if grep -rl --include='*.json' -e '"existing_turbines"' "$dir" >/dev/null 2>&1 || [ -e "$dir/data/existing_turbines.json" ]; then
		echo "FEHLER: lizenzierte Bestandsanlagen im Build" >&2; exit 1
	fi
	"$PY_TILES" "$REPO/scripts/static/check_no_local_paths.py" "$dir"
	big=$(find "$dir" -type f -size +99M)
	if [ -n "$big" ]; then echo "FEHLER: Dateien über 99 MB (GitHub-Grenze 100 MB):" >&2; ls -lh $big >&2; exit 1; fi
	du -sh "$dir"
	find "$dir" -type f -size +10M -exec ls -lh {} \; | awk '{print $5, $9}' | sort -h
}

case "$step" in
	tiles) tiles ;;
	site) site; check "${OUT:-$REPO/build}" ;;
	check) check "${2:-}" ;;
	all) tiles; site; check "${OUT:-$REPO/build}" ;;
esac
