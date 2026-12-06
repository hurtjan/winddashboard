# Testseite und Entwicklung (Fork hurtjan/winddashboard)

Wie Entwicklung, Testseite und Vorschläge an David zusammenpassen.
Diese Datei liegt nur im Branch `static-base` des Forks und geht nicht an David.

## Überblick

```
Code (mit Historie)                                   Veröffentlichung (GitHub Pages)
────────────────────                                  ───────────────────────────────
klimadashboard/winddashboard  (David, upstream)
   ▲ Pull Request / Branch
   │
hurtjan/winddashboard  (dieser Fork)
   main                  = Davids main
   feat/flaechenlabor    → bei David als Branch
   feat/windradlabor     → bei David als Branch (baut auf feat/flaechenlabor auf)
   feat/<neu>            eigene Entwicklungen
   static-base           nur Testseite: statischer Build, PMTiles,     ──► publish_site.sh ──► hurtjan/iqopi-wk-test
                         OSM-Anlagen, Wasserzeichen, Skripte, diese Doku                         (Branch gh-pages, je Seite ein Ordner)
                                                                                                    │ lädt Daten aus
hurtjan/windkraft-oe-abschichtung  (Produzent, Python)                                              ▼
   make … → out/abschichtung.tif, flaechenlabor*, sandbox_wind*, windrosen.json
          └─ build_static.sh tiles (Davids Kachel-Skripte) ──► publish_data.sh ──► hurtjan/iqopi-wk-data
                                                                                   (ein Commit, je Datenstand ein Ordner)

hurtjan/iqopi-wk-test (Branch main) hält beide Code-Repos als Submodule zusammen:
   winddashboard/ → dieser Fork, abschichtung/ → Produzent
```

Regeln:

- **Daten nie in Code-Repos.** TIFs, Kacheln, GeoJSON liegen nur im Daten-Repo,
  dort immer als einziger Commit (`publish_data.sh` ersetzt die Historie).
- **Lizenzierte Windrad-Datei nie verwenden**, auch nicht für abgeleitete Zahlen.
  Die Kachel-Pipeline zählt Bestandsanlagen aus OSM (`osm_turbines_geojson.py`).
- **`static-base` geht nie zu David.** Funktions-Branches enthalten nur echten Code.
- Zu David nur nach ausdrücklicher Freigabe pushen.

## Adressen

| Was | Wo |
|---|---|
| Testseite (Hauptversion) | https://hurtjan.github.io/iqopi-wk-test/ |
| weitere Seiten | https://hurtjan.github.io/iqopi-wk-test/<unterordner>/ |
| Daten | https://hurtjan.github.io/iqopi-wk-data/<stand>/ (`tiles/`, `data/`, `labor-data/`) |

Beide liegen unter `hurtjan.github.io`, daher gehen HTTP-Range und Zugriff aus
dem Browser ohne Zusatzaufwand. Die Seiten lesen ihre Daten über
`STATIC_DATA_BASE=/iqopi-wk-data/<stand>`.

## Typische Abläufe

**Neue Funktion**

```bash
cd winddashboard                                   # Fork (oder Submodul in iqopi-wk-test)
git fetch upstream && git switch -c feat/xyz feat/windradlabor   # bzw. upstream/main
# … entwickeln, testen: npm run dev (normale Dashboard-Version, Daten lokal in static/labor-data)
git push fork feat/xyz                             # Sicherung / anderer Rechner / Server
scripts/static/publish_site.sh feat/xyz xyz        # → …/iqopi-wk-test/xyz/
```

`publish_site.sh` merged `static-base` nur in einen Wegwerf-Worktree; der
Branch selbst bleibt sauber. Fertig: Branch zu David pushen bzw. Pull Request
vom Fork aus.

Hinweis: `static-base` enthält derzeit das Windradlabor (es baut darauf auf).
Funktions-Branches deshalb von `feat/windradlabor` abzweigen. Eine Vorschau nur
mit dem Flächenlabor baut der Branch `static-flaechenlabor`. Sobald David die
Labore in `main` übernimmt, wird `static-base` auf `main` umgesetzt.

**Änderung an der Abschichtung (Produzent)**

1. Branch im Produzenten-Repo, Lauf → neues `out/`.
2. `PRODUCER=<out> scripts/static/build_static.sh tiles` (Davids Kachel-Skripte, ~1 h).
3. `PRODUCER=<out> scripts/static/publish_data.sh exp-<name>` → neuer Datenstand neben `aktuell`.
4. `scripts/static/publish_site.sh <branch> <unterordner> exp-<name>` → Seite mit diesen Daten.

**Änderung an Davids Aufbereitung** (`scripts/*.py`, die aus dem TIF Kacheln machen)

Wie eine Funktion: Branch im Fork, `build_static.sh tiles` aus diesem Branch
laufen lassen (die Skripte werden aus dem Repo kopiert, in dem das Skript liegt),
dann `publish_data.sh`.

**Davids neue Commits übernehmen**

```bash
git fetch upstream
git switch feat/windradlabor && git merge upstream/main   # bzw. rebase
git switch static-base && git merge feat/windradlabor
```

## Skripte (`scripts/static/`)

| Skript | Zweck |
|---|---|
| `build_static.sh tiles` | Kacheln aus `abschichtung.tif` mit Davids Pipeline, als PMTiles (< 100 MB je Datei) nach `STAGE` |
| `build_static.sh site\|check` | alte Ein-Repo-Variante (Seite mit Daten), nur noch zum lokalen Testen |
| `publish_data.sh [STAND]` | Datenstand ins Daten-Repo, ein Commit, mit Prüfungen |
| `publish_site.sh BRANCH [ORDNER] [STAND]` | Seite aus einem Branch nach `gh-pages` von iqopi-wk-test |
| `serve.mjs` | lokaler Server mit HTTP-Range zum Testen von `build/` |
| `pack_pmtiles.py` | MBTiles → PMTiles, teilt große Sätze nach Zoom |
| `osm_turbines_geojson.py` | OSM-Windräder des Produzenten als GeoJSON für die Kachel-Pipeline |
| `build_extras.py` | OSM-Windräder für die Karte (`data/osm_turbines.json`) |
| `check_no_local_paths.py` | bricht ab bei lokalen Pfaden (auch in PMTiles-Metadaten) |

Voraussetzungen: `tippecanoe`, Python des Produzenten (`PY`, rasterio/geopandas),
Python mit `pmtiles` (`PY_TILES`), Node wie im Dashboard.

## Grenzen

- GitHub: Datei < 100 MB, Pages-Seite ~1 GB. Ein Datenstand hat ~310 MB,
  also höchstens 2–3 Stände gleichzeitig.
- Nicht in der statischen Version: Gemeindesuche und Gemeindeseiten
  (brauchen Davids Server).
