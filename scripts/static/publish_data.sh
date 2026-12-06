#!/bin/bash
# Datenstand für die Testseite veröffentlichen: Kacheln, Kartendaten und
# Labor-Dateien in einen Ordner des Daten-Repos (GitHub Pages), immer als
# einziger Commit (keine Historie mit großen Dateien).
#
#   scripts/static/publish_data.sh [STAND]      # STAND = Ordnername, Vorgabe "aktuell"
#
# Vorher: Kacheln mit `build_static.sh tiles` (landen in STAGE).
# Andere Stände im Daten-Repo bleiben erhalten; der neue ersetzt nur seinen Ordner.
#
# Umgebung:
#   DATA_REPO   Checkout des Daten-Repos (~/NoBackup/winddashboard/iqopi-wk-data)
#   DATA_REMOTE git@github.com:hurtjan/iqopi-wk-data.git
#   PRODUCER    Produzenten-Ausgabe (…/abschichtung/out)
#   STAGE       Kacheln + OSM-Anlagen (~/NoBackup/winddashboard/static-stage)
#   PUSH=0      nur zusammenstellen und prüfen, nicht pushen
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
STAND="${1:-aktuell}"
DATA_REPO="${DATA_REPO:-$HOME/NoBackup/winddashboard/iqopi-wk-data}"
DATA_REMOTE="${DATA_REMOTE:-git@github.com:hurtjan/iqopi-wk-data.git}"
PRODUCER="${PRODUCER:-/Users/jhurt/Documents/master_windkraft/abschichtung/out}"
STAGE="${STAGE:-$HOME/NoBackup/winddashboard/static-stage}"
PY_TILES="${PY_TILES:-$HOME/NoBackup/winddashboard/pmtiles-venv/bin/python}"
LABOR_FILES="${LABOR_FILES:-flaechenlabor.json flaechenlabor.tif flaechenlabor_gelaende.tif sandbox_wind.tif sandbox_wind.json windrosen.json}"

[ -d "$DATA_REPO/.git" ] || git clone "$DATA_REMOTE" "$DATA_REPO"
D="$DATA_REPO/$STAND"
rm -rf "$D"; mkdir -p "$D/data" "$D/labor-data"
cp -R "$STAGE/tiles" "$D/tiles"
cp "$REPO"/static/data/*.json "$D/data/"
cp "$STAGE/data/osm_turbines.json" "$D/data/"
for f in $LABOR_FILES; do cp "$PRODUCER/$f" "$D/labor-data/"; done
cat > "$D/STAND.md" <<EOF
Datenstand \`$STAND\`, erstellt $(date +%Y-%m-%d).
Quell-TIF sha256: $(python3 -c "import json;print(json.load(open('$PRODUCER/flaechenlabor.json')).get('quelle_sha256','?')[:12])")
Dashboard-Commit (Kachel-Skripte): $(git -C "$REPO" rev-parse --short HEAD)
EOF
touch "$DATA_REPO/.nojekyll"

# Prüfungen: keine lizenzierten Anlagen, keine lokalen Pfade, keine Datei > 99 MB
if grep -rl --include='*.json' -e '"existing_turbines"' "$D" >/dev/null 2>&1; then
	echo "FEHLER: lizenzierte Bestandsanlagen im Datenstand" >&2; exit 1
fi
"$PY_TILES" "$REPO/scripts/static/check_no_local_paths.py" "$D"
if [ -n "$(find "$D" -type f -size +99M)" ]; then echo "FEHLER: Datei über 99 MB" >&2; exit 1; fi
du -sh "$DATA_REPO"/*/ 2>/dev/null
total=$(du -sm "$DATA_REPO" --exclude .git 2>/dev/null | cut -f1 || du -sm "$DATA_REPO" | cut -f1)
echo "Daten-Repo gesamt ca. ${total} MB (GitHub Pages: max. ~1 GB)"

[ "${PUSH:-1}" = 1 ] || exit 0
cd "$DATA_REPO"
git checkout -q --orphan neu
git add -A .
git commit -q -m "Datenstände: $(ls -d */ | tr -d / | tr '\n' ' ')"
git branch -D main >/dev/null 2>&1 || true
git branch -m main
git push -f origin main
git gc -q --prune=now
echo "→ https://hurtjan.github.io/iqopi-wk-data/$STAND/"
