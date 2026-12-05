#!/bin/bash
# GitHub-Pages-Ausgabe mit zwei Seiten und einmal abgelegten Daten:
#   /iqopi-wk-test/                   Hauptseite (dieser Zweig, Windradlabor),
#                                      trägt tiles/, data/, labor-data/
#   /iqopi-wk-test/flaechenlabor-pr/  Vorschau (Zweig feat/flaechenlabor-static),
#                                      nur die App, Daten von der Hauptseite
# Kacheln vorher einmal mit `build_static.sh tiles` (oder vorhandene in STAGE).
#
# Umgebung: OUT (Ausgabeordner), PREVIEW_REPO (Checkout der Vorschau),
#           ROOT_BASE (/iqopi-wk-test), PREVIEW_DIR (flaechenlabor-pr)
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${OUT:-$HOME/NoBackup/winddashboard/iqopi-wk-test-site}"
PREVIEW_REPO="${PREVIEW_REPO:-$HOME/NoBackup/worktrees/winddashboard/flaechenlabor-static}"
ROOT_BASE="${ROOT_BASE:-/iqopi-wk-test}"
PREVIEW_DIR="${PREVIEW_DIR:-flaechenlabor-pr}"

OUT="$OUT" KEEP_SUBDIR="/$PREVIEW_DIR" BASE_PATH="$ROOT_BASE" "$REPO/scripts/static/build_static.sh" site
OUT="$OUT/$PREVIEW_DIR" BASE_PATH="$ROOT_BASE/$PREVIEW_DIR" DATA_BASE="$ROOT_BASE" \
	WATERMARK="ENTWURF · Vorschlag Flächenlabor" "$PREVIEW_REPO/scripts/static/build_static.sh" site
# Prüfungen über die ganze Ausgabe
"$REPO/scripts/static/build_static.sh" check "$OUT"
# Die Vorschau darf keine Daten tragen
if find "$OUT/$PREVIEW_DIR" -type f \( -name '*.pmtiles' -o -name '*.tif' -o -path '*/data/*' -o -path '*/labor-data/*' \) | grep -q .; then
	echo "FEHLER: Datendateien in der Vorschau" >&2; exit 1
fi
du -sh "$OUT/$PREVIEW_DIR"
