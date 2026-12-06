#!/bin/bash
# Einen Branch des Forks als Testseite veröffentlichen.
#
#   scripts/static/publish_site.sh BRANCH [UNTERORDNER] [STAND]
#
#   BRANCH      Branch im Fork, z. B. feat/laerm-schatten (oder static-base selbst)
#   UNTERORDNER Ziel unter https://hurtjan.github.io/iqopi-wk-test/ ("" = Wurzel)
#   STAND       Datenstand im Daten-Repo (Vorgabe "aktuell")
#
# Ablauf: Wegwerf-Worktree aus BRANCH + static-base (nur für den Build, wird
# nie gepusht), statisch bauen mit Daten aus /iqopi-wk-data/STAND, in den
# Branch gh-pages von iqopi-wk-test kopieren, prüfen, committen, pushen.
# Die Seiten selbst sind klein (~5 MB); dort darf Historie entstehen.
#
# Umgebung:
#   SITE_REPO   Checkout von iqopi-wk-test (~/NoBackup/winddashboard/iqopi-wk-test)
#   STATIC_BRANCH static-base
#   WATERMARK   Text des Wasserzeichens (ENTWURF)
#   PUSH=0      nur bauen und prüfen
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
BRANCH="${1:?Branch angeben}"
SUB="${2:-}"
STAND="${3:-aktuell}"
STATIC_BRANCH="${STATIC_BRANCH:-static-base}"
SITE_REPO="${SITE_REPO:-$HOME/NoBackup/winddashboard/iqopi-wk-test}"
PAGES="$SITE_REPO-gh-pages"
WT="$HOME/NoBackup/winddashboard/publish-build"
BASE="/iqopi-wk-test${SUB:+/$SUB}"

# 1. Wegwerf-Worktree: BRANCH + static-base
git -C "$REPO" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"
git -C "$REPO" worktree add -q --detach "$WT" "$BRANCH"
cd "$WT"
if [ "$BRANCH" != "$STATIC_BRANCH" ]; then
	git -c user.name=publish -c user.email=publish@localhost merge -q --no-edit "$STATIC_BRANCH" \
		|| { echo "FEHLER: $BRANCH lässt sich nicht mit $STATIC_BRANCH mergen — Konflikte im Fork lösen" >&2; exit 1; }
fi
if [ -d "$REPO/node_modules" ]; then cp -c -R "$REPO/node_modules" node_modules 2>/dev/null || cp -R "$REPO/node_modules" node_modules; else npm ci; fi

# 2. Bauen: nur die App, Daten kommen aus dem Daten-Repo
PUBLIC_STATIC_TILES=1 BASE_PATH="$BASE" STATIC_DATA_BASE="/iqopi-wk-data/$STAND" \
	STATIC_WATERMARK="${WATERMARK:-ENTWURF}" npm run build
rm -rf build/data build/labor-data build/tiles
cp scripts/static/README.pages.md build/README.md 2>/dev/null || true
touch build/.nojekyll

# 3. In gh-pages kopieren (andere Unterordner bleiben)
[ -d "$PAGES/.git" ] || [ -f "$PAGES/.git" ] || git -C "$SITE_REPO" worktree add -q "$PAGES" gh-pages
T="$PAGES${SUB:+/$SUB}"
mkdir -p "$T"
if [ -z "$SUB" ]; then
	# Wurzel: alles ersetzen außer den Unterordnern anderer Seiten (Liste in .unterseiten)
	EXC=$(sed 's/^/--exclude=\//' "$PAGES/.unterseiten" 2>/dev/null || true)
	rsync -a --delete --exclude=.git --exclude=.unterseiten $EXC build/ "$T/"
else
	rsync -a --delete build/ "$T/"
	grep -qx "$SUB" "$PAGES/.unterseiten" 2>/dev/null || echo "$SUB" >> "$PAGES/.unterseiten"
fi

# 4. Prüfen: keine Daten, keine lokalen Pfade
if find "$T" -type f \( -name '*.pmtiles' -o -name '*.tif' -o -path '*/labor-data/*' \) | grep -q .; then
	echo "FEHLER: Datendateien in der Seite" >&2; exit 1
fi
"${PY_TILES:-$HOME/NoBackup/winddashboard/pmtiles-venv/bin/python}" "$REPO/scripts/static/check_no_local_paths.py" "$T"
du -sh "$T"

[ "${PUSH:-1}" = 1 ] || exit 0
cd "$PAGES"
git add -A .
git commit -q -m "Seite ${SUB:-/} aus $BRANCH ($(git -C "$WT" rev-parse --short HEAD)), Daten $STAND" || echo "keine Änderung"
git push -q origin gh-pages
git -C "$REPO" worktree remove --force "$WT"
echo "→ https://hurtjan.github.io$BASE/"
