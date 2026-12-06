# Datenpipeline — Windkraft Österreich

Dieses Dokument beschreibt alle Schritte, die beim Einspielen neuer Quelldaten durchzuführen sind.

> **Kurzfassung:** Neue `abschichtung.tif` ablegen → Schritte 1–5c ausführen →
> MBTiles hochladen (Ausschlussbänder, Potenzialflächen je Variante, bei neuen
> Anlagen auch Bestandsanlagen; Klassifikation nur noch als Rückfall) → bei
> Schemaänderungen unter neuer Kachel-ID (siehe Lieferung varianten-50) →
> App-Konstanten prüfen (Schritt 6).

---

## Flächenlabor (Branch `feat/flaechenlabor`)

Der Branch fügt eine eigene Seite **`/flaechenlabor`** hinzu: Man wählt auf der
Karte ein Gebiet (Rechteck, höchstens 400 km², am Telefon 200 km²) und spielt
dort die Annahmen der Abschichtung selbst durch — Abstände je Quelle, feste
Kriterien ein/aus, Schwellen für Hangneigung, Seehöhe und Windleistungsdichte,
eigene Flächen per Lasso (Quelle dazu/weg, Ausschluss, Freigabe), mit
Rückgängig. Die Bilanz zeigt die Restfläche gegenüber der Vorgabe. Export als
GeoJSON, Shapefile, PNG/PDF und Szenario-JSON; Teilen per Link
(`/flaechenlabor#s=…`, alles im Hash, nichts geht an einen Server). Gerechnet
wird im Browser (Web Worker) auf einem Ausschnitt des 25-m-Rasters, der per
HTTP-Range aus `flaechenlabor.tif` gelesen wird (Daten: Schritt 7).

Neuer Code liegt unter `src/lib/labor/` (Rechenkern `core/` mit vitest-Tests,
`worker/`, `export/`, `ui/`) und `src/routes/flaechenlabor/`. Geänderte
bestehende Dateien:

| Datei | Warum |
|---|---|
| `src/lib/components/MapControlPanel.svelte` | Eintrag „Flächenlabor →" in der Legende (am Telefon eigener Knopf darunter) |
| `src/routes/(app)/+layout.svelte` | Solange die Gebietswahl offen ist, ersetzt sie die Legende (`LaborSelect`) |
| `src/lib/components/Map.svelte` | Rückkehr aus dem Labor im selben Kartenausschnitt (`laborReturnView`) |
| `src/routes/+layout.svelte` | Spendenbanner auf `/flaechenlabor` ausblenden (überdeckt sonst die Werkzeuge) |
| `src/lib/mapExport.ts` | `renderMapImage()` abgespalten: Labor zeichnet Legende/Maßstab ins Bild; `exportMapImage` verhält sich wie bisher |
| `scripts/stage_static_data.py` | Optionaler Labor-Teil (`LABOR_OUT=…`): prüfen und kopieren, siehe Schritt 7 |
| `wrangler.jsonc` | Neue Variable `PUBLIC_LABOR_DATA_BASE` (Ort der Labordaten) |
| `package.json` | `geotiff`, `proj4` (Raster lesen, EPSG:31287); `vitest` + `npm test` |
| `.gitignore` | `static/labor-data/` (lokale Kopie der Labordaten) |

Fehlen die Daten, zeigt `/flaechenlabor` „Labordaten nicht verfügbar"; der Rest
des Dashboards ist nicht betroffen.

Hintergrund, Designentscheidungen und Betrieb: [`docs/flaechenlabor.md`](docs/flaechenlabor.md).

---

## Überblick

```
osm_wka_distance_zones_widmung.tif  (Quelldaten, extern generiert, "widmung_v1")
        │
        ├─ Schritt 1: scripts/create_classification_from_simplified.py
        │         └─▶ scripts/raster/classification.tif
        │
        ├─ Schritt 2: scripts/convert_raster.py
        │         └─▶ windkraft_classification.mbtiles  ──▶  Tileserver
        │
        ├─ Schritt 3: scripts/extract_exclusion_geojson.py
        │         └─▶ geodata/exclusion_{schutz,siedlung,sonstige,wind}.geojson
        │
        ├─ Schritt 4: scripts/extract_band_geojson.py  +  tippecanoe
        │         └─▶ windkraft_exclusion_bands.mbtiles  ──▶  Tileserver
        │
        └─ Schritt 5: scripts/fetch_water_bodies.py (GGN + OSM, unabhängig vom .tif)
                       + scripts/extract_possible_zones.py
                  └─▶ geodata/possible_zones.geojson
                      geodata/zone_centroids.geojson
                      geodata/zone_stats.json
```

Danach in Schritt 6 die App-Konstanten aktualisieren.

---

## Lieferung varianten-55 (3.12.2026) — Siedlungsabstand an Landesgrenzen, Variante 800 m

Paket `dashboard-data-jan` (Zip vom 3.12.2026): `abschichtung.tif` (76 MB, sha256
`7def042e84adefaaf654f49a7e61ee0ba4b432a6adf7e311d24c4422bac928d3`),
`abschichtung.bands.json`, `LAYER.md`, `LAYER-MANIFEST.md`. **Schema 3.1.0**,
Bandschema `varianten-55-dez-2026`, **55 Bänder**, Raster, CRS und Transform
unverändert. Die Vorlieferung liegt als `scripts/raster/abschichtung.tif.bak-varianten-50`
(Manifest `abschichtung.bands.varianten-50.json`).

Keine Indexverschiebung: Bänder 1–50 heißen gleich, neu sind 51–55, die Variante
`800m` (Siedlungsabstand, Ausschluss Mensch, Ausschluss gesamt, verfügbar roh,
Eignungsflächen).

Geprüft Band für Band gegen varianten-50 (Pixel für Pixel):

| | |
|---|---|
| `settlement_buffer` | −7.020 ha, reiner Abgang: **die 1.200 m in NÖ und Bgld gelten nur noch innerhalb des eigenen Landes**, über die Landesgrenze hinaus 1.000 m |
| `exclusion_human` / `all_exclusions` | −1.411 / −707 ha (der Rest lag schon unter anderen Ausschlüssen) |
| **`available_cleaned_min_10ha`** | **355.967 → 356.635 ha (+668)** |
| Varianten `1km`, `1d2km` | identisch (gleicher Abstand an jeder Grenze) |
| alle übrigen 44 Bänder | identisch |

Ergebnis Vektor (Default): **4.032 → 4.036 Flächen, 355.105 → 355.772 ha.**
NÖ +125, Bgld +206, Stmk +229, OÖ +66, Wien +42 ha; Kärnten, Salzburg, Tirol,
Vorarlberg unverändert. Fünf Flächen ganz neu (Wien-Penzing, Berg, Edelstal,
Mariazell, Rohr bei Hartberg), zwei steirische zusammengewachsen. 35 Gemeinden
gewinnen, keine verliert (größter Zuwachs Parndorf +92 ha). Variante `800m`:
4.842 Flächen, 504.115 ha.

Neu nach der Pipeline: Story-Konstanten (`SCHUTZ_HA` 902.750, `SIEDLUNG_HA`
4.593.746, `SONSTIGE_HA` 2.427.464, `WIND_HA` 41.469, `POTENTIAL_HA` 355.806,
`POTENTIAL_VECTOR_HA` 355.772, `BUNDESLAENDER`, `BUNDESLAND_HA`), Inspector-Fallback,
Methodik-Regeltext, Legende, `VARIANT_TEXT` für `800m` in `MapControlPanel.svelte`,
`VARIANT_SUFFIXES` in `build_zone_tiles.py`. Öffentliche Seite `/changelog`.

**Kacheln mit neuer ID `_v4`** (gleiches Vorgehen wie bei varianten-50):

| lokal | auf dem Tileserver |
|---|---|
| `windkraft_exclusion_bands.mbtiles` | `windkraft_exclusion_bands_v4.mbtiles` |
| `windkraft_possible_zones.mbtiles` | `windkraft_possible_zones_v4.mbtiles` |
| `windkraft_possible_zones_1km.mbtiles` | `windkraft_possible_zones_v4_1km.mbtiles` |
| `windkraft_possible_zones_1d2km.mbtiles` | `windkraft_possible_zones_v4_1d2km.mbtiles` |
| `windkraft_possible_zones_800m.mbtiles` | `windkraft_possible_zones_v4_800m.mbtiles` |

**Hochgeladen am 3.12.2026.** So läuft das Hochladen tatsächlich (bisher nur
als `user@tileserver:/data/`-Platzhalter dokumentiert):

- Server `root@data.klimadashboard.org` (= `tiles.klimadashboard.org`),
  Verzeichnis `/var/www/tiles`. Dort liegen MBTiles und `config.json`.
- **Zwei** TileServer-GL-Instanzen unter pm2, `tileserver` (Port 8080) und
  `tileserver-2` (8081), siehe `ecosystem.config.js`. Apache verteilt per
  `mod_proxy_balancer`. **Beide neu starten** — sonst liefert jede zweite Anfrage
  für neue IDs 404.
- Apache cacht `/data/` auf Platte (`mod_cache_disk`, `s-maxage=86400`), **auch 404**.
  Wer neue IDs abruft, bevor beide Instanzen laufen, friert die 404 für einen Tag
  ein. Eine Anfrage mit `Cache-Control: no-cache` aktualisiert den Eintrag.
  `tiles.winddashboard.at` hängt zusätzlich hinter Cloudflare und cacht genauso.

```bash
S=root@data.klimadashboard.org; T=/var/www/tiles
# 1. Hochladen unter neuer ID, erst als .part, dann umbenennen
scp scripts/raster/windkraft_possible_zones.mbtiles $S:$T/windkraft_possible_zones_v4.mbtiles.part
#    … je Datei, danach: ssh $S "cd $T && for f in *.part; do mv \$f \${f%.part}; done"
# 2. config.json sichern und mit node (JSON.parse/stringify) um die IDs ergänzen,
#    nie per sed/sqlite-Einzeiler; alte IDs drinlassen, bis die Seite deployt ist
# 3. ssh $S 'pm2 restart tileserver && pm2 restart tileserver-2 && pm2 save'
# 4. Erst jetzt öffentlich prüfen, z. B.
curl -sI https://tiles.klimadashboard.org/data/windkraft_possible_zones_v4/11/1120/711.pbf
```

Backup der Konfiguration: `config.json.bak-20261203`. Die `_v3`-Dateien bleiben,
bis die Seite mit `_v4` deployt ist; danach können sie samt Config-Eintrag weg.

**Vor dem Hochladen prüfen:** `npm run dev` liefert Kachelsätze mit
Versionsteil aus den lokalen Dateien unter `scripts/raster/`, solange es sie dort
gibt (`src/lib/server/localTiles.ts`; nur im Entwicklungsserver). So lässt sich
eine Lieferung im Browser ansehen, bevor sie auf dem Tileserver liegt.

---

## Lieferung varianten-50 (19.11.2026) — Burgenland 1,2 km, Siedlungsabstands-Varianten

Paket `dashboard-data-jan`: `abschichtung.tif` (117 MB, sha256
`ae987406999aa978e30b209dd25b8177facb20694f0b647ad58a1074f6c2d961`),
`abschichtung.bands.json`, `LAYER.md`, `LAYER-MANIFEST.md`. **Schema 3.0.0**,
Bandschema `varianten-50-nov-2026`, **50 Bänder**, EPSG:31287, 24001×14001, 25 m.
Die Vorlieferung liegt als `scripts/raster/abschichtung.tif.bak-clean44-ohne-lsg`.

**Schemabruch:** Die vier Unschärfebänder (`available_blur_sigma_*`) sind
entfallen, dadurch rutschen die Bänder ab 32 um vier Nummern nach unten
(`official_wind_zoning` 36 → 32, `power_lines_110kv_plus` 44 → 40 usw.). Neu sind
die Bänder 41–50: je Variante Siedlungsabstand, Ausschluss Mensch, Ausschluss
gesamt, verfügbare Fläche roh und Eignungsflächen. Die Skripte ordnen über Namen
zu, die Verschiebung schadet nicht; `band_id` in den Kacheln ändert sich aber
(deshalb neue Kachel-IDs, siehe unten).

**Siedlungsabstands-Varianten** (`varianten` im Manifest, Feld `variante_von` an
den Bändern):

| Schlüssel | Anbieter-Label | Im Dashboard | Abstand | Flächen | Eignungsfläche |
|---|---|---|---|---:|---:|
| `default` | Länderregel | Gesetzliche Abstände | NÖ und Bgld 1.200 m, sonst 1.000 m | 4.032 | 355.105 ha |
| `1km` | 1 km überall | 1 km überall | 1.000 m | 4.311 | 416.353 ha |
| `1d2km` | 1,2 km überall | 1,2 km überall | 1.200 m | 3.821 | 341.685 ha |

Story, Gemeindetexte und alle Zahlen außerhalb der Detailansicht rechnen mit dem
Default (Entscheidung 19.11.2026). Die Detailansicht hat ein Dropdown
„Siedlungsabstand“, das die Potenzialflächen und die Ebene „Siedlungsabstand“
tauscht und darunter Flächenzahl und Hektar der Variante nennt.

Geprüft Band für Band gegen clean-44-ohne-lsg (Pixel für Pixel):

| | |
|---|---|
| `settlement_buffer` | +29.452 ha: **Burgenland jetzt 1.200 m** (vorher 1.000 m) |
| `nature_protection_areas`, `exclusion_nature` | −24.875 ha: **Ramsar-Gebiete sind kein Ausschlusskriterium mehr** (deckt sich mit dem Methodik-Text, der Ramsar nie nannte) |
| OSM-Bänder (Straßen, Bahn, Seilbahnen, Militär, Gebäude, Gewässer, Freileitungen) | kleine Änderungen (20–2.600 ha): **OpenStreetMap jetzt Stand 12.11.2026** statt 30.3.2026 |
| Geografie (Hang, Seehöhe, Wind), Widmung, Häuser im Grünen, Flughäfen, `official_wind_zoning`, `wka_bestand_ausserhalb_zonen` | identisch |
| **`available_cleaned_min_10ha`** | **366.846 → 355.967 ha (−10.879)**; Burgenland −14.207 ha, NÖ +2.600 ha (Ramsar an March und Thaya) |

Neu nach der Pipeline: Story-Konstanten (`SCHUTZ_HA` 902.213, `SIEDLUNG_HA`
4.596.367, `SONSTIGE_HA` 2.426.339, `WIND_HA` 41.417, `POTENTIAL_HA` 355.139,
`POTENTIAL_VECTOR_HA` 355.105, `BUNDESLAENDER`, `BUNDESLAND_HA`), Inspector-Fallback,
Methodik (Schutzgebiete 15.435 km², 18,4 %).

**Kacheln mit neuer ID.** Bis zum Deploy liest die Live-Seite die alten Kacheln;
würden die überschrieben, passten Flächen und `band_id` nicht mehr zu ihren Texten.
Deshalb wird hochgeladen als:

| lokal | auf dem Tileserver |
|---|---|
| `windkraft_exclusion_bands.mbtiles` | `windkraft_exclusion_bands_v3.mbtiles` (18 Layer + 2 Varianten-Layer) |
| `windkraft_possible_zones.mbtiles` | `windkraft_possible_zones_v3.mbtiles` |
| `windkraft_possible_zones_1km.mbtiles` | `windkraft_possible_zones_v3_1km.mbtiles` |
| `windkraft_possible_zones_1d2km.mbtiles` | `windkraft_possible_zones_v3_1d2km.mbtiles` |

je mit Eintrag in `/var/www/tiles/config.json`. Die IDs stehen in
`src/lib/config/tiles.ts` (`POSSIBLE_ZONES_ID`) und
`scripts/generate_bands_config.py` (`TILESET_ID`). Nach dem Deploy können die
alten Dateien vom Server.

**Metadaten ohne lokale Pfade.** tippecanoe schreibt die Kommandozeile
(`generator_options`) und den Ausgabepfad (`name`, `description`) mit
Benutzernamen in die MBTiles, und TileServer GL liefert das öffentlich im
TileJSON aus. Die drei `build_*_tiles.py` bereinigen das seit 19.11.2026 selbst.

> **Nie die Metadaten auf dem Server per `sqlite3`-Einzeiler ändern.** Am
> 19.11.2026 machte ein `… where name in ("name","description")` in doppelten
> Anführungszeichen daraus Spaltennamen — die Bedingung galt für jede Zeile, alle
> Metadaten inklusive `json` wurden überschrieben, und TileServer GL stürzte beim
> Start in einer Schleife ab. **Rund fünf Minuten lang lieferte der ganze
> Tileserver nichts aus** (alle Klimadashboard-Karten). Metadaten lokal
> bereinigen und die Datei neu hochladen.

---

## Lieferung clean-44-ohne-lsg (21.10.2026) — Steiermark amtlich, Landschaftsschutz raus

Aktuelles Paket: `abschichtung.tif` (155 MB, sha256
`f507dd8573f16df123cc94ab4d626361a67683ef6ca723359c8cfd790bac1cf4`),
`abschichtung.bands.json`, `LAYER.md`, `LAYER-MANIFEST.md`. Schema-Version
2.5.0, Bandschema `clean-44-ohne-lsg-okt-2026`, **44 Bänder**, EPSG:31287,
24001×14001, 25 m. Eingespielt am 11.11.2026.

Geprüft durch Band-für-Band-Vergleich gegen clean-45 (Pixel für Pixel, nicht nur
Flächensummen): Raster, CRS und Transform sind identisch. **Genau zwei
Eingangsbänder haben sich geändert, 35 sind bitgleich.**

| | |
|---|---|
| `osm_nature_protection_areas` | **entfallen** — das einzige gestrichene Band. Alle Bänder danach rutschen um eine Nummer nach unten (45 → 44 usw.) |
| `nature_protection_areas` | 1.452.987 → 1.568.607 ha (+115.620, reiner Zuwachs): die amtliche UBA-Abgrenzung umfasst jetzt auch geschützte Landschaftsteile, Naturdenkmäler, Biotope, örtliche Schutzgebiete, Ruhegebiete und Pflanzenschutzgebiete |
| `exclusion_nature` | 1.728.579 → 1.568.322 ha (−160.257): **Landschaftsschutzgebiete sind kein Ausschlusskriterium mehr**, und die OSM-Schutzgebiete fallen ganz weg |
| `all_exclusions` | 7.971.001 → 7.958.794 ha (−12.207) |
| **`available_cleaned_min_10ha`** | **358.586 → 366.846 ha (+8.261, +2,3 %)** |
| `official_wind_zoning` | 39.618 → 43.808 ha (+4.189) — **Steiermark jetzt amtlich**, siehe unten |
| `wka_bestand_ausserhalb_zonen` | 14.758 → 14.723 ha (−35), Folge der neuen steirischen Zonen |
| alle übrigen 35 Bänder | identisch, Pixel für Pixel |

**Steiermark ist jetzt amtlich.** Die einzige Änderung im Quellenverzeichnis:
`data/zonen/luca_zonen/Stmk.shp` („Stand unbekannt — zu klären,
handdigitalisiert, nicht amtlich bezogen") ist ersetzt durch
`data/zonen/stmk_sapro2026/SAPRO_Windenergie_zone.shp`, **SAPRO Windenergie
2026, Stmk. LGBl. Nr. 87/2026, in Kraft seit 13.10.2026**. In
`official_zoning.geojson` wächst die Steiermark damit von 17 Zonen / 4.924 ha
auf **28 Zonen / 8.564 ha**. Salzburg bleibt handdigitalisiert ohne bekannten
Stand, Kärnten und Burgenland kommen weiterhin aus eigenen Shapefiles.

> **Erledigt am 16.11.2026:** Das Band ist binär (nur Wert 1) — ohne
> Ausschlusszone und ohne Unterscheidung von Vorrang und Eignung. Beides kommt
> jetzt direkt aus dem Landesdatensatz, siehe „Steiermark aus dem
> Landesdatensatz (SAPRO 2026)" in Schritt 5. Das Inkrafttreten ist laut Land der
> **15.10.2026** (`Von_Dat`), nicht der 13.10. aus dem Manifest des Anbieters.

**Falle beim Einbau — die Klassifikation hat jetzt mehr Löcher.** Die
Klassenzuweisung läuft nach Priorität: eine Zelle, auf die keine Regel passt,
bleibt Code 0, auch wenn sie innerhalb Österreichs liegt. Flächen, die vorher
nur wegen der OSM-Schutzgebiete ausgeschlossen waren und jetzt als
Splitterfläche unter 10 ha übrig bleiben, fallen damit aus der Klassifikation
heraus. `compute_bundesland_areas.py` zählt genau diese Zellen (`classification
!= 0`), weshalb `BUNDESLAND_HA` um rund 0,2 % sinkt. Gegen Statistik Austria
liegen die Werte jetzt bis zu ~1,2 % zu niedrig (vorher ~1 %) — für die
„% der Bundeslandfläche"-Balken unkritisch, aber keine Flächenangabe für Dritte.

**Was das in der App bewegt** (Schritt 6):

| Konstante | clean-45 | clean-44-ohne-lsg |
|---|---:|---:|
| `SCHUTZ_HA` (Code 1) | 1.007.705 | **915.085** |
| `SIEDLUNG_HA` (Code 2) | 4.569.390 | 4.569.390 |
| `SONSTIGE_HA` | 2.350.851 | **2.429.613** |
| `WIND_HA` (Code 11) | 39.879 | **41.399** |
| `POTENTIAL_HA` (Code 14) | 357.769 | **365.978** |
| `POTENTIAL_VECTOR_HA` | 357.740 | **365.949** |
| Potenzialflächen | 3.895 | **4.064** |

Der Naturausschluss verliert 92.620 ha, das Potenzial gewinnt aber nur 8.209 ha:
der Rest landet wegen der Prioritätsreihenfolge in „Sonstige" (+78.762 ha) und
„Wind zu gering" (+1.520 ha) — diese Flächen waren schon vorher aus anderen
Gründen ausgeschlossen, der Naturausschluss lag nur obenauf.

Steiermark überholt in der Potenzialfläche Tirol; das `BUNDESLAENDER`-Array ist
absteigend sortiert und wurde entsprechend umgestellt (Salzburg 19.605 ha vor
Tirol 18.840 ha).

**Mangel in der mitgelieferten Doku:** `LAYER-MANIFEST.md` beschreibt noch das
45-Band-Schema — sie nennt „Schutzgebiete aus OpenStreetMap (Band 22)" und
nummeriert die Ergebnisbänder um eins zu hoch (32 statt 31, 37 statt 36). Die
Bandnamen in `abschichtung.bands.json` und im TIF stimmen dagegen exakt überein
(geprüft, 0 Abweichungen). Maßgeblich ist das JSON; die Skripte ordnen ohnehin
über Namen zu.

---

## Lieferung clean-45 (30.9.2026) — Freileitungen zurück

Vorgängerpaket: `abschichtung.tif` (161 MB, sha256
`b596fd021dbc42eb4bfa19b9caf8fead78cad6489f6f91e344dd3e645cf87700`),
`abschichtung.bands.json`, `LAYER.md`, `LAYER-MANIFEST.md`. Bandschema
`clean-45-freileitungen-110kv-sep-2026`, **45 Bänder**, EPSG:31287,
24001×14001, 25 m.

Geprüft durch Band-für-Band-Vergleich gegen die Vorlieferung: Raster, CRS,
Transform und die ersten 44 Bandnamen sind identisch, keine Indexverschiebung,
kein Band entfallen. **Alle 26 Eingangsbänder sind unverändert** — die Lieferung
fügt genau eine Bedingung hinzu.

| | |
|---|---|
| Band 45 `power_lines_110kv_plus` | 277.544 ha Leitungskorridore, Rolle `bedingung` |
| davon neu in `exclusion_human` | +14.271 ha (der Rest lag schon unter anderen Ausschlüssen) |
| `all_exclusions` | +7.390 ha |
| **`available_cleaned_min_10ha`** | **366.012 → 358.586 ha (−7.426 ha, −2,0 %)** |
| Bänder 37 (Zonierung) und 38 (Bestandsflächen) | unverändert |

Puffer ab der Leitungsachse: **116 m bei 110 kV, 136 m ab 220 kV**, hergeleitet
aus der Referenzanlage Vestas V172 (halber Rotordurchmesser 86 m + Sicherheits-
abstand zum äußersten Leiter + Versatz Mastachse–Leiter). Quelle OpenStreetMap
(`austria-260330.osm.pbf`, Stand 30.3.2026). Erdkabel und Mittelspannung unter
110 kV erzeugen keine Zone.

**Achtung, Entscheidungsänderung:** Am 8.9.2026 war entschieden worden, nur
380 kV auszuschließen. Dieses Band schließt **ab 110 kV** aus und ist damit
weiter gefasst als die damalige Festlegung.

### Was beim Einbau zu beachten war

Die Bandzuordnung in `create_classification_from_simplified.py` und
`extract_exclusion_geojson.py` läuft über **Namen**, und ein unbekannter Name
wird kommentarlos übersprungen. Ohne die beiden folgenden Einträge wären die
Leitungskorridore still durch die Klassifikation gefallen und hätten die
Flächenbilanz der Story verfälscht:

- `create_classification_from_simplified.py`: `("power_lines_110kv_plus", 10)`
- `extract_exclusion_geojson.py`: Code `10` zurück in `SONSTIGE_CODES`

Code 10 hieß in widmung_v1 „Freileitung 380/400 kV", lag in widmung_v2 brach und
ist jetzt wieder belegt — dieselbe Sache, niedrigere Spannungsschwelle.

**Stand: vollständig auf widmung_v2 umgestellt (10.9.2026)**

| Schritt | Stand |
|---|---|
| 1 Klassifikationsraster | neu — Codes 9 und 10 stillgelegt, 15 (Nicht-Wohn-Hüllen) und 16 (Gewässer) neu |
| 2 Rasterkacheln | **nicht gelaufen, bewusst** — der Layer `classification-raster` wird in der App nie sichtbar geschaltet |
| 3 Ausschluss-GeoJSONs (Story) | neu |
| 4 Detailansicht-Vektorkacheln | neu — **18 Layer** (clean-45 bringt die Freileitungen dazu), Layernamen sind die Bandnamen des Manifests |
| 5 Potenzialflächen | neu — 3.895 Flächen, 357.740 ha (clean-44: 3.812 / 365.161; widmung_v1: 4.093 / 351.912) |
| 5b Gemeinde-Kennzahlen | neu |
| 6 App-Konstanten | alle fünf Balkenwerte plus `POTENTIAL_VECTOR_HA` und `BUNDESLAENDER` |

**Die Layerliste ist nicht mehr handgepflegt.** `scripts/generate_bands_config.py`
erzeugt `src/lib/config/bands.ts` aus dem Manifest, `extract_band_geojson.py` liest
dieselbe Auswahl, und die Methodik-Seite rendert die Bandtabelle direkt aus
`src/lib/data/abschichtung.bands.json`. Nach einer neuen Lieferung genügt es, das
Manifest zu ersetzen und die Skripte laufen zu lassen.

**Klassencodes:** 9 (Wichtige Objekte) ist stillgelegt und wird nicht neu
vergeben, damit ältere Kacheln lesbar bleiben. 10 ist seit clean-45 wieder
belegt (Freileitung ab 110 kV).

**Was noch aussteht — und warum**

- Das Manifest-Dokument beschreibt in Abschnitt 6 ein Ziel-Dashboard mit 17 Layern
  und setzt dafür drei neue Sammelbänder 45–47 voraus (`gebaeude_zone`,
  `verkehr_zone`, `luftfahrt_zone`). Die sind in diesem TIF **nicht enthalten**.
  Wir kommen mit den Detailbändern auf dieselben 17 Layer; sobald W7.8 kommt,
  ersetzen die drei Sammelbänder die neun Detailbänder von Gebäuden, Verkehr und
  Luftfahrt. `generate_bands_config.py` zieht das dann automatisch nach.
- Der Bedienfeld-Baum aus dem Manifest (Kategorie → Familie → Stufe) ist **nicht**
  umgesetzt; das Panel gruppiert weiter nach `BandGroup`. Das ist die eigentliche
  W7.8-Arbeit.

**Offene Punkte beim Anbieter**

| | |
|---|---|
| Siedlungsabstands-Varianten | `SETTLEMENT_BUFFER_VARIANTS` ist `{}`, die Kategorie „Siedlungsabstand-Varianten" hat 0 Bänder. **Am 10.9.2026 auf Entscheidung ersatzlos entfernt** — die zehn `possible_zones_*`/`zone_centroids_*`-Dateien, `variants.ts`, der `settlementVariant`-Store und die Variantenspalten in `region_stats.json` sind weg. Ein Szenario, ein Datensatz |
| `wka_bestand_punkte.geojson` | in der Übergabetabelle des Manifests genannt, im Paket nicht enthalten; `existing_turbines.geojson` bleibt auf dem alten Stand |
| Siedlungsabstand je Bundesland | neu NÖ 1.200 m, alle übrigen 1.000 m (vorher Kärnten 1.500, Burgenland/NÖ 1.200). Erklärt den Sprung in Burgenland (48.457 → 71.014 ha) und Kärnten (19.613 → 25.420 ha); mit clean-45 wieder leicht zurück auf 69.436 bzw. 25.615 ha |
| Windschwelle | jetzt 150 W/m² bei **130 m** Nabenhöhe (≙ 159,5 W/m² @150 m), vorher @150 m. Legende und FAQ sagen noch „@150 m" |
| ~~Freileitungen ganz entfallen~~ | **Erledigt mit clean-45 (30.9.2026):** Band 45 `power_lines_110kv_plus` ist da, ab 110 kV statt erst ab 380 kV. Siehe Abschnitt oben |
| Windleistungsdichte je Fläche | das Raster liefert nur ein binäres „Wind zu gering"-Band. Laut `LAYER.md` liegt beim Anbieter `data/gelaende/AUT_power-density_150m.tif` (Stand 29.3.2026) — genau das bräuchten wir für `pd_mean_w_m2` |
| ~~Steiermark handdigitalisiert~~ | **Erledigt mit clean-44-ohne-lsg (21.10.2026):** SAPRO Windenergie 2026, Stmk. LGBl. Nr. 87/2026. Siehe Abschnitt oben |
| Steiermark: Ausschlusszonen | das SAPRO kennt Vorrang-, Eignungs-, neutrale und Ausschlusszonen. Geliefert wird nur die Vereinigung der Positivzonen. Für die Gemeindetexte und die Karte bräuchten wir die Ausschlusszonen als eigene Geometrie |
| `official_wind_zoning` ohne `zone_type` | das Band ist binär (nur Wert 1), fünf Bundesländer in einer Ebene. Vorrang- vs. Eignungszone (Steiermark) und Beschleunigungsgebiet (Kärnten) lassen sich daraus nicht lesen; `regionIntro.ts` hat die Textzweige dafür, sie greifen nur für Kärnten und das Burgenland, wo die Zonen aus eigenen Shapefiles kommen |
| Salzburg handdigitalisiert | `data/zonen/luca_zonen/Sbg.shp`, „Stand unbekannt — zu klären". Als einzige der fünf Zonierungen noch nicht amtlich bezogen |
| `LAYER-MANIFEST.md` veraltet | beschreibt noch das 45-Band-Schema (nennt „Band 22" OSM-Schutzgebiete, nummeriert Ergebnisbänder um eins zu hoch). `abschichtung.bands.json` und das TIF stimmen überein — das JSON ist maßgeblich |

---

## Quelldaten

Die Datei `osm_wka_distance_zones_widmung.tif` nach
`scripts/raster/osm_wka_distance_zones_widmung.tif` kopieren. Das Verzeichnis ist per
`.gitignore` ausgeschlossen — die Datei liegt nicht im Repository.

**Achtung, Größenordnung:** Die Datei ist ~850 MB (vorheriger Stand: ~150 MB) und hat
**54 Bänder** (vorher 23) bei gleicher Auflösung (25 m, EPSG:31287, 24.001×14.001 Zellen).
Alle Pipeline-Schritte laufen dadurch spürbar länger — mehrere Minuten statt Sekunden pro
Skript, insbesondere `extract_band_geojson.py` (vektorisiert 18 Bänder bei voller
Auflösung) und `convert_raster.py`s Tile-Erzeugung (~28.000 PNG-Kacheln). Rechne mit
15–30 Minuten für den gesamten Lauf, abhängig von der Maschine.

Metadaten-Tag `PIPELINE=widmung_v1` im File markiert die Pipeline-Version. Wichtigste
Unterschiede zur vorherigen `simplified_300w.tif`-Generation:

- Siedlungsquelle ist jetzt **österreichweit auf amtlicher Flächenwidmung** basierend
  (`settlement_widmung_*`), mit OSM-Adress-Seed-Fallback nur für Wien & Burgenland
  (Tag `WIEN_BGLD_FALLBACK`).
- Siedlungsabstand ist **bundeslandspezifisch** (Tag `SETTLEMENT_BUFFER_BY_BL`: Kärnten
  1.500 m, Burgenland/Niederösterreich 1.200 m, restliche Bundesländer 1.000 m) —
  **plus 5 zusätzliche uniforme Vergleichsvarianten** (800/1000/1200/1500/2000 m,
  Tag `SETTLEMENT_BUFFER_VARIANTS`), die den neuen Siedlungsabstands-Schieberegler in
  der App speisen.
- Wind-Schwelle jetzt **150 W/m²** @150 m (vorher 300 W/m²), Hangneigungs-Schwelle
  **>15°** (vorher >20°).
- **110-kV-Freileitungen werden nicht mehr gepuffert** (nur noch 380/400 kV).
- **4 neue Objekt-Kategorien** ohne bisheriges Gegenstück: `important_objects` (250 m
  Puffer), `cableway_buildings` (50 m), `haeuser_im_gruenen` (750 m, ersetzt das alte
  "Einzelobjekt/Greenland-Buildings"-Konzept), `general_buildings` (25 m). Die genaue
  fachliche Definition dieser vier Kategorien ist aktuell **nicht dokumentiert** — nur
  Bandname und Pufferwert sind bekannt (siehe `src/lib/config/bands.ts`, `legend.ts`).

Das TIF hat **54 Bänder** (binär uint8, EPSG:31287, 25 m Auflösung):

| Bänder | Name | Bedeutung |
|---:|---|---|
| 1–2 | settlement_widmung_source/buffer | Siedlungsabstand (bundeslandspezifisch) |
| 3–4 | important_objects_source/buffer | Wichtige Objekte (250 m) — undokumentierte Kategorie |
| 5–6 | cableway_buildings_source/buffer | Gebäude an Seilbahnen (50 m) — undokumentierte Kategorie |
| 7–8 | haeuser_im_gruenen_source/buffer | Haus im Grünen (750 m) |
| 9–10 | general_buildings_source/buffer | Allgemeine Gebäude (25 m) — undokumentierte Kategorie |
| 11 | power_380_400kv | Freileitungspuffer (nur 380/400 kV) |
| 12–13 | road_motorway_trunk / road_federal_state | Straßenpuffer |
| 14 | rail_main | Bahnpuffer |
| 15 | cableway_people_150m | Seilbahnpuffer |
| 16 | military_restricted_area | Militärische Sperrzone |
| 17–18 | airport_area / airport_lateral_check_6km | Flughafenzone |
| 19–20 | nature_protection_areas / osm_nature_protection_areas | Schutzgebiete |
| 21 | geography_slope_too_steep | Hangneigung >15° |
| 22 | geography_elevation_too_high | Seehöhe >2.500 m |
| 23 | geography_wind_too_low | Wind <150 W/m² @150 m |
| 24–27 | exclusion_human/nature/geography, all_exclusions | Summierte Ausschlüsse |
| 28 | available_after_all_exclusions_raw | Verfügbar (vor Größenfilter) |
| **29** | **available_cleaned_min_10ha** | **Verfügbar ≥10 ha (Default-Variante) ← Hauptband** |
| 30 | official_wind_zoning | Offizielle Eignungszonen NÖ+Stmk+Sbg (Referenz) |
| 31–34 | Variante `default` | settlement_widmung_buffer/exclusion_human/raw/cleaned |
| 35–38 | Variante `800m` | dito |
| 39–42 | Variante `1000m` | dito |
| 43–46 | Variante `1200m` | dito |
| 47–50 | Variante `1500m` | dito |
| 51–54 | Variante `2000m` | dito |

> ⚠️ Die mitgelieferte README des Datenpakets war beim Einspielen dieser Version bereits
> veraltet (beschrieb ein älteres 48-Band-Schema) — die obige Tabelle stammt aus
> `rasterio`/`gdalinfo` direkt gegen das File, nicht aus der README.

---

## Schritt 1 – Klassifikationsraster ableiten

```bash
python scripts/create_classification_from_simplified.py
```

Liest die 18 "Default"-Bänder (Bundesland-spezifischer Siedlungsabstand) mit
Prioritätsreihenfolge (letzte gewinnt) und schreibt `scripts/raster/classification.tif`
(1 Band, uint8, Codes 0–14). **Maskiert anschließend auf `geodata/austria_outline.geojson`**
— wichtig, weil `geography_wind_too_low` in dieser Datei nicht auf Österreich geclippt ist
(fehlende Winddaten außerhalb der Landesgrenze werden als "zu wenig Wind" markiert; ohne
Maskierung würde die rechteckige Rasterausdehnung rund um Österreich fälschlich als riesige
Windausschlussfläche erscheinen).

Das Skript gibt am Ende die **Pixelverteilung** aus (× 0,0625 ha/px = Hektar). Diese Zahlen
werden in Schritt 6 für `Scrollytelling.svelte` benötigt.

| Code | Bedeutung | Quelleband |
|---:|---|---|
| 0 | Außerhalb Österreichs / kein Datum | — |
| 1 | Schutzgebiet | 19, 20 |
| 2 | Siedlungsabstand | 2 |
| 3 | Haus im Grünen | 8 |
| 4 | Sperrzone | 16, 17, 18 |
| 5 | Verkehrsweg 150 m | 12, 13, 15 |
| 6 | Eisenbahn 150 m | 14 |
| 7 | Hangneigung >15° | 21 |
| 8 | Seehöhe >2.500 m | 22 |
| 9 | Wichtige Objekte | 4 |
| 10 | Freileitung 380/400 kV | 11 |
| 11 | Wind zu gering (<150 W/m²) | 23 |
| 12 | Allgemeine Gebäude | 10 |
| 13 | Gebäude an Seilbahnen | 6 |
| **14** | **Geeignet (Default-Variante)** | **29** |

---

## Schritt 2 – Klassifikations-MBTiles erzeugen

```bash
cd scripts/raster
python ../convert_raster.py
```

Erzeugt `classification_rgba_3857.tif`, `tiles/` (PNG, Zoom 6–13) und
`windkraft_classification.mbtiles`. `COLORMAP` in diesem Skript ist an die 15 Codes aus
Schritt 1 angepasst und muss mit `src/lib/config/legend.ts` synchron gehalten werden.

**Auf den Tileserver hochladen:**

```bash
scp scripts/raster/windkraft_classification.mbtiles user@tileserver:/data/
# TileServer GL neu starten
```

Prüfen: `https://tiles.klimadashboard.org/data/windkraft_classification/8/136/89.png`

> Dieser Layer wird aktuell nur noch intern genutzt (als Fallback); die Detailansicht
> verwendet stattdessen die Vektorkacheln aus Schritt 4.

---

## Schritt 3 – Ausschluss-GeoJSONs (Story-Modus)

```bash
python scripts/extract_exclusion_geojson.py
```

Liest `scripts/raster/classification.tif` (Band 1) und schreibt vier vereinfachte
GeoJSONs für die animierten Ausschluss-Overlays im Scrollytelling:

- `geodata/exclusion_schutz.geojson` (Code 1 — Schutzgebiete)
- `geodata/exclusion_siedlung.geojson` (Code 2 — Siedlungsabstand)
- `geodata/exclusion_sonstige.geojson` (Codes 3–10, 12–13 — Infrastruktur/Gelände)
- `geodata/exclusion_wind.geojson` (Code 11 — Wind zu gering, <150 W/m²; eigener Scrollytelling-Schritt)

---

## Schritt 4 – Detailansicht-Vektorkacheln erzeugen

Die 18 Ausschluss-Ebenen werden als **Vektor-MBTiles** für die interaktive Detailansicht
aufgebaut — 18 Layer in einer einzigen mbtiles. Die GeoJSONs werden bei
**voller 25-m-Auflösung** erzeugt, damit die Grenzen exakt mit den Potenzialzonen aus
Schritt 5 übereinstimmen.

### 4a – GeoJSONs extrahieren

```bash
python scripts/extract_band_geojson.py
```

Schreibt `geodata/band_01_human_settlement.geojson` … `band_18_geo_wind.geojson`
(18 Bänder). Die früheren fünf Siedlungsabstands-Varianten-Layer entfielen am
10.9.2026 zusammen mit dem Rest der Variantenlogik.

Jedes Band wird vor dem Vektorisieren auf `geodata/austria_outline.geojson` maskiert
(`load_austria_mask()`) — mehrere Quellbänder (v. a. `geography_wind_too_low`) sind
selbst nicht auf Österreich geclippt und würden sonst weit ins benachbarte Ausland
(Bayern, Südtirol, Slowenien …) hineinreichen, sichtbar z. B. im Experten-Panel als
riesige „Wind zu gering"-Fläche außerhalb der Landesgrenze.

Alle Features tragen eine stabile `band_id` (1–18, s. Tabelle unten), an der Legende und
Hover-Tooltip hängen.

| Slug | band_id | Quellband (Default) |
|---|---:|---:|
| band_01_human_settlement(_800/_1000/_1200/_1500/_2000) | 1 | 2 (bzw. 31/35/39/43/47/51) |
| band_02_human_important_objects | 2 | 4 |
| band_03_human_cableway_buildings | 3 | 6 |
| band_04_human_haeuser_im_gruenen | 4 | 8 |
| band_05_human_general_buildings | 5 | 10 |
| band_06_human_power_380kv | 6 | 11 |
| band_07_human_road_motorway | 7 | 12 |
| band_08_human_road_federal | 8 | 13 |
| band_09_human_rail | 9 | 14 |
| band_10_human_cableway_people | 10 | 15 |
| band_11_human_military | 11 | 16 |
| band_12_human_airport | 12 | 17 |
| band_13_human_airport_lateral | 13 | 18 |
| band_14_nature_protection | 14 | 19 |
| band_15_nature_osm | 15 | 20 |
| band_16_geo_slope | 16 | 21 |
| band_17_geo_elevation | 17 | 22 |
| band_18_geo_wind | 18 | 23 |

### 4b – MBTiles mit Tippecanoe packen

```bash
# Layerliste kommt aus dem Manifest — nie von Hand pflegen, sonst laufen
# Kacheln, bands.ts und Legende auseinander.
LAYERS=$(python3 -c "
import json,sys; sys.path.insert(0,'scripts')
from generate_bands_config import MANIFEST, select_bands
m=json.load(open(MANIFEST))
print(' '.join(f'-L {b[\"name\"]}:geodata/{b[\"name\"]}.geojson' for b in select_bands(m)))
")

tippecanoe \
  --output scripts/raster/windkraft_exclusion_bands.mbtiles \
  --force \
  --minimum-zoom=5 --maximum-zoom=14 \
  --no-tile-size-limit --simplification=4 --detect-shared-borders --no-tile-stats \
  $LAYERS
```

### 4c – Metadaten setzen & hochladen

```bash
python3 -c "
import sqlite3
con = sqlite3.connect('scripts/raster/windkraft_exclusion_bands.mbtiles')
con.execute(\"UPDATE metadata SET value='windkraft-exclusion-bands' WHERE name='name'\")
con.commit(); con.close()
print('Metadaten OK')
"

scp scripts/raster/windkraft_exclusion_bands.mbtiles user@tileserver:/data/
# TileServer GL neu starten
```

**TileServer GL `config.json`** (einmalig, falls noch nicht vorhanden):
```json
"windkraft_exclusion_bands": { "mbtiles": "windkraft_exclusion_bands.mbtiles" }
```

> ⚠️ Der Name auf dem Tileserver verwendet **Unterstriche** (`windkraft_exclusion_bands`),
> nicht Bindestriche. Die App-Konfiguration in `src/lib/config/bands.ts` (`EXCLUSION_BANDS_TILES`)
> muss damit übereinstimmen.

Prüfen: `https://tiles.klimadashboard.org/data/windkraft_exclusion_bands/10/560/356.pbf`

**Erwartete Ausgabe:** 23 `source-layer`, Zoom 5–14.

---

## Schritt 5 – Potenzialzonen-GeoJSONs

```bash
python scripts/fetch_water_bodies.py     # einmalig / bei Bedarf neu — siehe unten
python scripts/extract_possible_zones.py
```

`fetch_water_bodies.py` schreibt `scripts/raster/water_bodies.geojson` (gitignored)
und vereint dafür **zwei** Quellen — jede für das, was sie tatsächlich gut modelliert:

1. **Seen/Speicher: "Stehende Gewässer des Gesamtgewässernetz Österreich (GGN)"**
   (Umweltbundesamt, CC BY 4.0, ~34.800 Polygone, bereits in EPSG:31287 — keine
   Reprojektionsverzerrung beim Rasterisieren).
2. **Flüsse/Kanäle: OSM** (`natural=water` + `waterway=riverbank`, als Flächen).

Ohne diese Datei läuft `extract_possible_zones.py` trotzdem durch (nur eine Warnung),
schließt dann aber keine Gewässer aus.

> **Warum zwei Quellen?** Reines OSM hat an Flussdeltas Lücken gelassen (konkret: das
> Rheindelta am österreichischen Ende des Bodensees — dort ist der Untergrund in OSM
> als Feuchtgebiet/Schilf/Schotterbank getaggt, nicht als Wasserfläche; die betroffene
> Zone lag zu 100 % im GGN-Seepolygon, aber bei <1 % Überlappung in OSM). Reines GGN
> wiederum kennt **keine Flussflächen**: die GGN-Fließgewässer-Distribution ist
> LineString-Geometrie (89.577 Routen-Mittellinien, Attribute nur `LAENGE_KM`/`GEW_KAT`,
> keine Breite) — allein im Donaukorridor lagen dadurch 8 Zonen zu >1 % im Fluss,
> die schlimmste (Zone 549, 5,4 ha) zu 42 %. Nach dem Zusammenführen sind es 3 Zonen
> mit max. 2,9 %, was der 25-m-Rasterkörnung an gewundenen Ufern entspricht.
> Ein Puffern der Mittellinien mit geschätzter Breite würde auf dem 25-m-Raster in
> beide Richtungen falsch liegen, daher die Kombination.

> **Zwei Fallstricke, die hier schon zugeschlagen haben** (beide behoben, bitte nicht
> reintroduzieren):
> 1. **OSM-Multipolygon-Zusammenbau.** Große Flüsse teilen ihren äußeren Ring auf
>    mehrere Member-Ways auf; ein Member ist also meist ein *offenes Fragment*.
>    Jedes Fragment einzeln zu schließen erzeugt riesige Sliver-Polygone quer über
>    Land (statt des Flusses) — das maskiert dann willkürlich Landflächen weg und
>    liefert gleichzeitig frei erfundene "Zone liegt zu 100 % im Fluss"-Treffer.
>    `_stitch_rings()` fügt Fragmente end-to-end zusammen; Inner-Rings (Flussinseln)
>    werden als Löcher abgezogen, bleiben also Land.
> 2. **Simplify-Toleranz.** `SIMPLIFY_TOL` muss deutlich unter der 25-m-Pixelgröße
>    bleiben. Mit ~50 m (0.0005°) waren Seen noch in Ordnung, Flüsse (oft nur
>    50–100 m breit) wurden aber praktisch weggeschliffen: die Donau deckte an
>    Zone 549 nur 3,5 % statt 42 % ab. Jetzt ~5 m (0.00005°).

> Die öffentliche Overpass-API bricht einzelne Kacheln unvorhersehbar ab (429/504).
> Das Skript retried mit langem Backoff und legt die Roh-Elemente danach unter
> `scripts/raster/osm_water_raw.json` ab — ein erneuter Lauf nutzt diesen Cache und
> überspringt den ~10-minütigen Fetch (zum Neuladen die Datei löschen). Zeigt das
> Log eine Kachel mit 0 Elementen, war sie nicht erfolgreich: erneut laufen lassen
> bzw. nur die fehlenden Kacheln nachziehen und in den Cache mergen (dedupliziert
> über die OSM-ID).

`extract_possible_zones.py` liest das Ergebnisband (`available_cleaned_min_10ha` in
widmung_v2, `…_default` in widmung_v1), maskiert auf Österreich und schreibt:

- `geodata/possible_zones.geojson` — Polygone mit Bundesland-Zuweisung und Turbinenzählung
- `geodata/zone_centroids.geojson` — Zentroide (Gewicht `w`) für den Heatmap-Layer
- `geodata/zone_stats.json` — `{count, totalHa, perBundesland}`, gelesen von Inspector
  und Scrollytelling

Bis 10.9.2026 entstanden hier zusätzlich fünf uniforme Siedlungsabstands-Szenarien
(800/1000/1200/1500/2000 m). Sie waren im UI nie erreichbar und fehlen in widmung_v2;
sie wurden deshalb ersatzlos entfernt.

Das Skript lädt `geodata/austria_states.geojson` (GADM Austria level-1, bereits im Repo)
für den räumlichen Bundesland-Join. Turbinen-Zuordnung läuft über einen räumlichen Index
(`shapely.strtree.STRtree`, `predicate="within"`) statt einer verschachtelten Schleife —
bei ~5.000 Zonen × 6 Varianten sonst spürbar langsam.

### Schritt 5a – Potenzialflächen als Vektorkacheln

```bash
python scripts/build_zone_tiles.py
```

Baut `scripts/raster/windkraft_possible_zones.mbtiles` aus
`geodata/possible_zones.geojson` (Layer `possible_zones`, Zoom 4–14). **Das ist
die Quelle der blauen Flächen auf der Karte** — `POSSIBLE_ZONES_TILES` in
`src/lib/config/tiles.ts` zeigt darauf, nicht auf das GeoJSON.

> **Dieser Schritt fehlte bis 11.11.2026 in diesem Dokument.** Die Kurzfassung
> oben spricht von „zwei MBTiles", es sind aber drei. Wer nur die Bänderkacheln
> hochlädt, bekommt eine Karte, auf der die Zahlen im Text (4.064 Flächen) und
> die gezeichneten Flächen aus unterschiedlichen Lieferungen stammen — ohne
> Fehlermeldung, weil Layername und Felder gleich bleiben.

Hochladen wie die Bänderkacheln (siehe Schritt 4c).

### Schritt 5c – Bestandsanlagen als Vektorkacheln

```bash
python scripts/build_turbine_tiles.py
```

Baut `scripts/raster/windkraft_turbines.mbtiles` aus
`geodata/existing_turbines.geojson` (Layer `existing_turbines`, Zoom 4–14,
ca. 0,4 MB). **Das ist seit 11.11.2026 die einzige Quelle der Windrad-Punkte
auf der Karte** — `TURBINE_TILES` in `src/lib/config/tiles.ts` zeigt darauf.

> **Warum Kacheln, obwohl die Datei nur 260 kB groß ist.** Nicht wegen der
> Größe, sondern wegen der Lizenz: die Standorte dürfen *gezeigt*, der
> Datensatz aber nicht *weitergegeben* werden. Als Datei unter `static/data/`
> lag er im öffentlichen Repository und ging bei jedem Seitenaufruf am Stück an
> den Browser — das ist eine Weitergabe. Eine Kachel ist ein Ausschnitt.
>
> Daraus folgt dreierlei, und alle drei Punkte hängen zusammen:
> 1. `geodata/existing_turbines.geojson` ist **nicht** im Git (keine Ausnahme in
>    `.gitignore`). Die Datei kommt vom Anbieter und muss beim Klonen von dort
>    besorgt werden; ohne sie laufen `build_region_stats.py`,
>    `extract_possible_zones.py` und `extract_wka_bestand_hulls.py` nicht.
> 2. Sie steht **nicht** in `SERVED` in `stage_static_data.py`, landet also nicht
>    im Build. Wer sie dort wieder einträgt, hebt den ganzen Umbau auf.
> 3. Die Gesamtzahl der Anlagen steht als `turbineTotal` in `region_stats.json`
>    und ist **fest auf 1.447 gesetzt** (`TURBINE_TOTAL_REGISTER` in
>    `build_region_stats.py`): so viele Anlagen zählt das Register, die Lieferung
>    enthält aber nur 1.396 Standorte. Das Scrollytelling nennt im Schritt
>    „Windkraft heute" die Registerzahl; Karte, Gemeinde- und Bundeslandzahlen
>    bleiben punktbasiert (Summe 1.395). Einmal jährlich im Jänner mit dem neuen
>    Register nachziehen.
>
> Das Skript lässt die Anlagen ohne brauchbare Position aus (derzeit 8 auf
> `[0, 0]`) und dreht die zwei vertauschten Koordinatenpaare um, so wie
> `build_region_stats.py` es für die Gemeindezahlen tut. Ohne das spannt ein
> einziger Punkt auf Null die Kachel-Bounds bis vor die westafrikanische Küste.

Hochladen wie die Bänderkacheln (siehe Schritt 4c), zusätzlich ein Eintrag in
`/var/www/tiles/config.json` auf dem Tileserver:

```json
"windkraft_turbines": { "mbtiles": "windkraft_turbines.mbtiles" }
```

### Optional – Salzburg zu official_zoning.geojson ergänzen

```bash
python scripts/extract_official_zoning_extra.py
```

`geodata/official_zoning.geojson` enthielt historisch nur amtlich kuratierte
NÖ-Zonen (mit `legal_basis`, `effective_from`, `communities` — extern vektorisiert,
nicht aus dem Raster). Dieses Skript ergänzt **nur Salzburg** aus dem Band
`official_wind_zoning` der Quelldatei — NÖ bleibt unangetastet. Bis 16.11.2026 tat
es das auch für die Steiermark; die kommt jetzt aus dem Landesdatensatz (nächster
Abschnitt) und ist hier bewusst ausgenommen, damit ein Lauf die amtlichen Zonen
nicht mit typlosen Rasterzonen überschreibt.

### Steiermark aus dem Landesdatensatz (SAPRO 2026)

```bash
mkdir -p scripts/raster/stmk_sapro_windenergie
curl -L -o /tmp/sapro.zip \
  https://service.stmk.gv.at/ogd/OGD_Data_ABT17/geoinformation/SAPRO_Windenergie_zone.zip
unzip -o /tmp/sapro.zip -d scripts/raster/stmk_sapro_windenergie
python scripts/add_stmk_sapro_zoning.py
```

Der OGD-Datensatz des Landes (Abt. 17) enthält 25 Vorrang- und 3 Eignungszonen
(zusammen 8.564 ha — exakt die Fläche, die vorher aus dem Rasterband kam) und eine
**Ausschlusszone über 444.258 ha**, gut ein Viertel der Steiermark.

- Vorrang und Eignung **ersetzen** die steirischen Zonen in `official_zoning.geojson`
  — jetzt mit Name und `zone_type`, sodass die Gemeindetexte die beiden Zonenarten
  unterscheiden. Auf ~5 m vereinfacht; die Datei wurde dadurch kleiner, nicht größer.
- Die Ausschlusszone geht in die **eigene Datei** `geodata/official_exclusion.geojson`.
  Sie wird nicht ausgeliefert und nicht gezeichnet (die Karte malt
  `official_zoning` lila als Windkraftzone), sondern speist nur
  `build_region_stats.py`. Danach also **Schritt 5b neu laufen lassen**.

Nebeneffekt der genaueren Geometrie: Die Rasterzonen ragten an der Landesgrenze
einige Hektar nach Kärnten. **Preitenegg** galt dadurch als Gemeinde mit
Beschleunigungsgebiet, obwohl dort keines liegt; ebenso Waldbach-Mönichwald (Stmk)
als Gemeinde mit Zone. Beides ist mit den Vektordaten korrigiert.

### Optional – Kärnten/Burgenland zu official_zoning.geojson ergänzen

```bash
python scripts/add_ktn_bgld_zoning.py
```

Ergänzt Kärnten (4 Beschleunigungsgebiete) und Burgenland (40 Eignungszonen —
die 31 Ausschlusszonen aus derselben Quelle werden bewusst NICHT übernommen,
siehe Docstring) aus eigenständig herunterladbaren Shapefiles der jeweiligen
Landes-GIS-Portale (nicht aus dem Raster). Erwartet die Shapefiles unter
`scripts/raster/ktn_windkraftbeschleunigungszone/` bzw.
`scripts/raster/bgld_wk_eignungszonen/` (gitignored — Download-URLs siehe
Skript-Docstring). Setzt als einzige der bisherigen Quellen auch `zone_type`
korrekt (`positive` bzw. `eignung`) — bei NÖ/Steiermark/Salzburg fehlt dieses
Feld aktuell noch, wodurch deren zonenspezifische Text-Zweige in
`regionIntro.ts` faktisch nie greifen (Map.svelte liefert ohne `zone_type`
immer `'positive'` zurück).

### Bestandsflächen (Band 38) extrahieren

```bash
python scripts/extract_wka_bestand_hulls.py
```

Schreibt `geodata/wka_bestand_ausserhalb_zonen.geojson` aus Band 38
(`wka_bestand_ausserhalb_zonen`) der Abschichtung: die Park-Hüllen um die
bestehenden Windräder, soweit sie **außerhalb** der amtlichen Zonen liegen
(Anlagen unter 750 m Abstand = ein Park, konvexe Hülle + 200 m Rand, danach
`official_wind_zoning` abgezogen — Überschneidung mit Band 37 im gelieferten
Raster geprüft: 0 Pixel).

Warum nicht über `extract_band_geojson.py`: dessen Auswahl nimmt laut Manifest
nur Bänder mit `rolle: "bedingung"`. Band 38 hat `rolle: "referenz"` und fiel
deshalb durch die gesamte Pipeline — ohne GeoJSON, ohne Kachel, ohne Layer.
Dieselbe Sonderbehandlung braucht Band 37.

Aktueller Stand (Lieferung 26.9.2026): 121 Hüllen, 14.756 ha, 615 Anlagen darin.
Verteilung: Burgenland 11.380 ha (398 Anlagen), NÖ 2.450 ha (164), OÖ 601 ha (31),
Steiermark 194 ha (12), Wien 117 ha (9), Kärnten 15 ha (1). Im Burgenland stehen
damit 397 von 423 Anlagen außerhalb der ausgewiesenen Zonen — der Grund, warum
der Zonierungsschritt ohne diesen Layer irreführend war.

**Erledigt:** In der Lieferung vom 9.9.2026 bildete der Datenanbieter die Hüllen
noch aus OSM-Standorten, die von `existing_turbines.geojson` abwichen: 76 der
damals 185 Hüllen (1.455 ha) enthielten keinen einzigen Punkt unseres Registers,
zwei davon großflächig. Seit der Lieferung vom 26.9.2026 liegt derselbe
Standortsatz zugrunde — geprüft: **0 von 121 Hüllen ohne registrierte Anlage**.
Die Zahl der Anlagen in Hüllen stieg dabei von 601 auf 615, obwohl es 64 Hüllen
weniger sind; die entfallenen waren Einzelpunkte aus OSM, die es im Register nie
gab (je ~14 ha in Tirol, Vorarlberg und Salzburg — Länder ohne nennenswerte
Windkraft).

### Optional – Bundesland-Flächen zur Konsistenzprüfung berechnen

```bash
python scripts/compute_bundesland_areas.py
```

Rasterisiert `geodata/austria_states.geojson` pro Bundesland gegen
`scripts/raster/classification.tif` und summiert die Pixel je Bundesland (Codes 1–14,
also innerhalb der Österreich-Maske) — liefert die Gesamtfläche jedes Bundeslands in der
gleichen raster-basierten Zählweise wie `AUSTRIA_HA`. Genutzt für die
„Anteil an der Bundeslandfläche"-Balken in `Scrollytelling.svelte` (Potentialflächen/
Zonierungsflächen). Gegen Statistik Austria geprüft (Fläche und Benützungsarten,
Stand 1.1.2025) — alle 9 Bundesländer liegen innerhalb von ~1 % der amtlichen Zahl.

---

## Schritt 5b – Gemeinde-Kennzahlen (`region_stats.json`)

```bash
# Amtliche Gemeindegrenzen holen (einmalig je Jahrgang)
curl -L -A "Mozilla/5.0" -o /tmp/gem.zip \
  "https://www.statistik.gv.at/gs-open/GEODATA/ows?service=WFS&version=1.0.0&request=GetFeature&typeName=GEODATA:STATISTIK_AUSTRIA_GEM_20260101&outputFormat=SHAPE-ZIP&format_options=CHARSET:UTF-8"
unzip -q /tmp/gem.zip -d /tmp/gemeinden

python scripts/build_region_stats.py --gemeinden /tmp/gemeinden
```

Verschneidet `possible_zones*.geojson` (alle 6 Varianten), `official_zoning.geojson` und
`existing_turbines.geojson` mit den **amtlichen Gemeindegrenzen der Statistik Austria**
(EPSG:31287, CC-BY 4.0) und schreibt `geodata/region_stats.json` — je Gemeindekennziffer
Potenzialflächen, offizielle Zone und Bestandsanlagen. Die App liest diese Tabelle und
aggregiert Bezirke und Bundesländer über das GKZ-Präfix.

Seit 16.11.2026 zusätzlich je Gemeinde `areaHa` (Gemeindefläche) und, wo eine
amtliche Ausschlusszone liegt, `exclusion: {areaHa, potentialHa}` — Gemeindefläche
und Potenzialfläche innerhalb der Zone, aus `official_exclusion.geojson`. Eine
Ausschlusszone zählt nur in ihrem eigenen Bundesland (sonst bekamen Hinterstoder und
Weyer in OÖ Grenzsplitter der steirischen Zone). Die Texte richten sich nach dem
Anteil: ab 99 % „befindet sich in einer Ausschlusszone", darunter „rund N % der
Fläche liegen in der Ausschlusszone", unter 1 % gar nicht (Grenzsplitter). Seit
18.11.2026 nennen auch Gemeinden mit Vorrang- oder Eignungszone den Anteil.

**Splitterschwellen:** Eine Zone zählt in einer Gemeinde erst ab 1 ha
(`MIN_SHARE_HA`, amtliche Zonen und Ausschlusszone). Für Potenzialflächen gilt seit
18.11.2026 `MIN_POTENTIAL_SHARE_HA = 5` — die kleinste Fläche der Lieferung hat
5,06 ha, kleinere Anteile sind Grenzsplitter einer Nachbarfläche. Auslöser war
Wildalpen: 1,7 ha einer 16-ha-Fläche aus Landl ergaben „grundsätzlich Potenzial“
in einer Gemeinde, die ganz im Schutzgebiet und in der Ausschlusszone liegt. Mit
der Schwelle verlieren 37 Gemeinden ihr (Splitter-)Potenzial, 1.161 statt 1.198
Gemeinden haben Potenzial; `exclusion.potentialHa` rechnet mit denselben Anteilen.

**Warum vorberechnet:** die Zahlen kamen früher zur Laufzeit aus
`queryRenderedFeatures` über die **Bounding Box** des Gemeindeumrisses. Eine Box ist
keine Gemeinde — Hausleiten bekam so die Windkraftzone der Nachbargemeinde Rußbach
zugeschrieben. Die Anlagenzahl stammte zudem aus `n_existing_turbines` der
Potenzialflächen, wodurch Anlagen außerhalb jeder Potenzialfläche unsichtbar blieben
(Munderfing: 6 Anlagen, angezeigt 0).

**Trotzdem nicht die `outline`-Geometrien der Regions-API verwenden.** Die waren bis
8.9.2026 einheitlich rund **205 m nach Westen und 77 m nach Norden versetzt** — MGI
(EPSG:31287) → WGS84 ohne Datumstransformation. Gemessen gegen OSM-Verwaltungsgrenzen an
Hausleiten (+201/+205 m), Rußbach (+206 m) und Munderfing (+208/+213 m), jeweils −77 m in
der Breite. Der Kacheldatensatz `tiles.klimadashboard.org/data/municipalities-at`
(© Statistik Austria) war nie betroffen und deckt sich metergenau mit OSM — deshalb
zeichnet die App den Auswahlrahmen aus den Kacheln und nicht aus der API-Geometrie.

> **Behoben am 9.9.2026.** Alle 2.116 österreichischen Gemeinden haben `outline` und
> `outline_simple` aus der amtlichen Lieferung neu bekommen (flow-Repository,
> `manual/wip/fix-at-outlines`). Restversatz im Median 0 m, keine Gemeinde weicht um mehr
> als 25 m ab, IoU gegen die amtliche Grenze im Median 0,996. Die Bezirke waren nie
> betroffen und blieben unangetastet. Für die Verschneidung hier bleibt die amtliche
> Quelle maßgeblich: die API-Umrisse sind für den Transport auf rund 200 Stützpunkte
> vereinfacht, was an Gemeindegrenzen ein paar Hektar hin oder her ausmacht.

**Bekannte Mängel der Lieferung** (an den Datenanbieter gemeldet, im Skript abgefangen):

| Problem | Umfang | Umgang im Skript |
|---|---|---|
| Anlagen auf Koordinate `[0, 0]` | 8 von 1.396 | Über den Gemeindenamen zugeordnet (6), 2 bleiben offen |
| Länge/Breite vertauscht | 2 (Leoben, Potzneusiedl) | Automatisch erkannt und getauscht |
| `pd_mean_w_m2` durchgehend 0 | alle 4.093 Flächen | Windleistungsdichte wird nicht ausgewiesen |
| `zone_type` fehlt bei Stmk/Sbg/NÖ | 99 von 143 Zonen | Gilt als positiv ausgewiesene Zone |
| `communities` fehlt | 32 von 143 Zonen | Zuordnung rein geometrisch |

---

## Schritt 6 – App-Konstanten aktualisieren

Nach jedem Datensatz folgende Konstanten in der App prüfen und anpassen (Werte hier sind
Beispiele aus dem `default`-Lauf — immer die tatsächliche Skript-Ausgabe verwenden, nicht
diese Zahlen blind übernehmen):

### `src/lib/components/Scrollytelling.svelte`

```typescript
// Aus Schritt 1 (classification.tif Pixelzählung × 0,0625 ha/px):
const SCHUTZ_HA    =   987_740;   // Code 1        → aus Script-Output Schritt 1
const SIEDLUNG_HA  = 4_678_664;   // Code 2        → aus Script-Output Schritt 1
const SONSTIGE_HA  = 2_280_513;   // Codes 3–10, 12–13 (Wind separat, siehe unten)
const WIND_HA      =    38_530;   // Code 11 — Wind zu gering (<150 W/m²)
const POTENTIAL_HA =   355_378;   // Code 14
// AUSTRIA_HA kommt aus src/lib/config/austria.ts (fix — tatsächliche Fläche Österreichs)

// Aus Schritt 5 ("default"-Variante — geodata/variant_stats.json):
const POTENTIAL_VECTOR_HA = 349_326;

// Aus Schritt 5 — perBundesland-Output (absteigend nach ha sortieren):
const BUNDESLAENDER = [
    { name: "Niederösterreich", short: "NÖ", ha: 152_549 },
    { name: "Burgenland",       short: "B",  ha:  48_772 },
    { name: "Steiermark",       short: "ST", ha:  45_446 },
    { name: "Oberösterreich",   short: "OÖ", ha:  35_966 },
    { name: "Tirol",            short: "T",  ha:  21_194 },
    { name: "Kärnten",          short: "K",  ha:  19_407 },
    { name: "Salzburg",         short: "S",  ha:  18_683 },
    { name: "Vorarlberg",       short: "V",  ha:   5_306 },
    { name: "Wien",             short: "W",  ha:      57 },
];

// Aus scripts/compute_bundesland_areas.py (siehe Schritt 5, "Optional"):
const BUNDESLAND_HA: Record<string, number> = {
    "Niederösterreich": 1_913_316, "Steiermark": 1_629_196, "Tirol": 1_252_069,
    "Oberösterreich": 1_193_705, "Kärnten": 948_875, "Salzburg": 709_212,
    "Burgenland": 395_412, "Vorarlberg": 257_781, "Wien": 41_467,
};
```

> Prosa-Aussagen, die von den Prozentanteilen abhängen (z. B. „mehr als die Hälfte des
> Landes" beim Siedlungsabstand-Schritt), händisch gegen die neuen Prozentsätze prüfen —
> die Anteile verschieben sich bei jedem Datensatz-Update.

### `src/lib/components/Inspector.svelte`

Die Zonenzahl liest sich seit diesem Update automatisch aus `variantStats` (siehe
`src/lib/stores/windStore.ts`) — kein manueller Zahlen-Edit mehr nötig, nur der Fallback-Wert
im Code sollte grob aktuell gehalten werden.

### Prüfliste

- [ ] `SCHUTZ_HA`, `SIEDLUNG_HA`, `SONSTIGE_HA`, `WIND_HA`, `POTENTIAL_HA` aus Script-Output Schritt 1 aktualisiert
- [ ] `BUNDESLAND_HA` aus `scripts/compute_bundesland_areas.py` aktualisiert (falls sich die Österreich-Maske/Bundesland-Grenzen geändert haben)
- [ ] Prozentabhängige Prosa in `Scrollytelling.svelte` geprüft (SEG_*-Anteile ändern sich)
- [ ] `POTENTIAL_VECTOR_HA` + `BUNDESLAENDER`-Array aus `variant_stats.json` (`default`) aktualisiert
- [ ] Bandtabellen in `src/routes/methodik/+page.svelte` mit den echten Bandnamen/-nummern abgeglichen
- [ ] Alle vier MBTiles hochgeladen und Tileserver neugestartet
- [ ] Tileserver-URLs im Browser geprüft (siehe oben)

---

## Schritt 7 – Flächenlabor-Daten

**Was:** ein Produkt aus dem Produzenten-Repo (abschichtung, `out/`,
`make export-flaechenlabor`), verteilt auf drei Dateien. Alle drei gehören
zusammen:

| Datei | Inhalt |
|---|---|
| `flaechenlabor.tif` | 5 × uint16, 25-m-Gitter EPSG:31287 wie `abschichtung.tif`, Bänder in der Reihenfolge von `baender`: `quellen`, `fest`, `land`, `referenz`, `hoehe_klasse25`; 0 = keine Daten. Gekachelt, damit Range-Anfragen nur das gewählte Gebiet holen (50,3 MB) |
| `flaechenlabor_gelaende.tif` | 2 × uint16, gleiches Gitter: `hang`, `pd`; steht in der JSON unter `zusatz: [{"datei": "flaechenlabor_gelaende.tif", "baender": ["hang", "pd"]}]` (58,6 MB) |
| `flaechenlabor.json` | Gitter (`width`, `height`, `origin`, `pixel_m`), `baender`, `zusatz`, `skalen` (Rohwert × Skala = Wert: `hang` 0,01 → %, `pd` 5 → W/m², `hoehe_klasse25` 25 → m), Bit-Tabellen `quellen`/`fest`/`referenz`, Länder, Vorgaben, `quelle_sha256` |

Geteilt ist das Produkt, weil manche Hoster höchstens 100 MB je Datei annehmen.

Die App liest die Bänder **nach Namen**, nicht nach Position.

**Windradlabor** (Branch `feat/windradlabor`): liest zusätzlich aus demselben
Ordner `sandbox_wind.tif` (uint16, Bänder `weibull_a`, `weibull_k`, `hoehe`,
Skalen in `sandbox_wind.json`; 100-m-Raster) und `windrosen.json`. Das Skript
nimmt sie mit, wenn sie im `out/` liegen. Bestandsanlagen kommen aus den
Anlagen-Vektorkacheln der Karte, keine eigene Datei.

**Prüfen und kopieren** (lokal, alle drei Dateien landen in `static/labor-data/`, gitignored;
das Skript kopiert die JSON, die Hauptdatei und jede Datei aus `zusatz`):

```bash
LABOR_OUT=../abschichtung/out npm run stage-data
```

Das Skript bricht ab, wenn Dateien oder JSON-Schlüssel fehlen, Bandzahl oder
Gittergröße nicht zur JSON passen, `quelle_sha256` nicht zum `abschichtung.tif`
im selben `out/` passt (falls vorhanden), `band_schema` von
`abschichtung.bands.json` abweicht oder eine Datei ≥ 100 MB ist. Ohne
`LABOR_OUT` überspringt es den Labor-Teil nur mit einem Hinweis; `npm run build`
läuft dann normal.

**Hochladen** (wie die Kacheln, erst `.part`, dann umbenennen):

```bash
LABOR_OUT=../abschichtung/out LABOR_ZIEL=/tmp/labor-upload python3 scripts/stage_static_data.py
S=root@data.klimadashboard.org; T=/var/www/tiles/labor   # Ordner: Vorschlag
for f in flaechenlabor.json flaechenlabor.tif flaechenlabor_gelaende.tif; do
  scp /tmp/labor-upload/$f $S:$T/$f.part
done
ssh $S "cd $T && for f in *.part; do mv \$f \${f%.part}; done"
# Range prüfen: muss 206 Partial Content liefern
for f in flaechenlabor.tif flaechenlabor_gelaende.tif; do
  curl -sI -H 'Range: bytes=0-1023' https://tiles.winddashboard.at/labor/$f | head -1
done
```

Danach `PUBLIC_LABOR_DATA_BASE` in `wrangler.jsonc` auf den Ordner setzen
(z. B. `https://tiles.winddashboard.at/labor`) und neu bauen.

**Anforderungen an den Ort:**

- **HTTP-Range** (`Accept-Ranges: bytes`, Antwort 206). Ohne Range müsste der
  Browser die ganze Datei laden; geotiff.js ist dafür nicht eingerichtet.
- **CORS** für `https://winddashboard.at`, inklusive `Range` als erlaubtem
  Header (`Access-Control-Allow-Headers: Range`) und
  `Access-Control-Expose-Headers: Content-Range, Content-Length`.
- Ein CDN davor darf Range-Anfragen nicht in Vollabrufe umwandeln
  (Cloudflare-Cache hält Range ein, sofern die Datei cachebar ist).
- **Nicht als Cloudflare-Worker-Asset:** Workers Static Assets nehmen höchstens
  25 MiB je Datei; die TIFs sind 50,3 und 58,6 MB. Ob und wie Cloudflare das für uns
  sonst trägt, ist offen — naheliegend sind der Kachelserver (Apache kann Range)
  oder ein R2-Bucket mit eigener Domain.

Bei neuen Daten vom Produzenten: beide Dateien gemeinsam ersetzen. Geteilte
Links tragen den Anfang von `quelle_sha256`; passt er nicht, öffnet das Labor
den Link trotzdem und weist auf den anderen Datenstand hin.

---

## Dateien im Repository

| Pfad | Beschreibung | Im Git? |
|---|---|:---:|
| `scripts/raster/osm_wka_distance_zones_widmung.tif` | Quelldaten (extern) | ✗ |
| `scripts/raster/classification.tif` | Prioritäts-Klassenraster | ✗ |
| `scripts/raster/classification_rgba_3857.tif` | RGBA für PNG-Tiles | ✗ |
| `scripts/raster/tiles/` | PNG-Kachelbaum | ✗ |
| `scripts/raster/water_bodies.geojson` | Gewässerflächen WGS84: GGN-Seen + OSM-Flüsse (`fetch_water_bodies.py`) | ✗ |
| `scripts/raster/ggn_stehende_gewaesser/` | GGN-Rohdaten (Shapefile, EPSG:31287) | ✗ |
| `scripts/raster/osm_water_raw.json` | Overpass-Roh-Elemente (Cache, erspart den ~10-min-Fetch) | ✗ |
| `scripts/raster/ktn_windkraftbeschleunigungszone/`, `scripts/raster/bgld_wk_eignungszonen/` | Kärnten/Burgenland-Zonierungs-Shapefiles (`add_ktn_bgld_zoning.py`) | ✗ |
| `scripts/raster/windkraft_classification.mbtiles` | Klassifikation (Raster) | ✗ |
| `scripts/raster/windkraft_exclusion_bands.mbtiles` | Ausschluss-Ebenen (Vektor, 23 Layer) | ✗ |
| `scripts/raster/windkraft_possible_zones.mbtiles` | Potenzialflächen (Vektor, Schritt 5a) | ✗ |
| `scripts/raster/windkraft_turbines.mbtiles` | Bestandsanlagen (Vektor, Schritt 5c) | ✗ |
| `geodata/region_stats.json` | Kennzahlen je Gemeinde (`build_region_stats.py`, Schritt 5b) | ✓ |
| `geodata/austria_states.geojson` | GADM Bundeslandgrenzen | ✓ |
| `geodata/austria_outline.geojson` | Österreich-Umriss (aus States) — auch zum Maskieren in Schritt 1 | ✓ |
| `geodata/possible_zones.geojson` / `zone_centroids.geojson` | Default-Variante (Bundesland-spezifisch) | ✓* |
| `geodata/possible_zones_<800\|1000\|1200\|1500\|2000>.geojson` (×5) | Potenzialzonen-Polygone je Vergleichs-Variante | ✓* |
| `geodata/zone_centroids_<800\|1000\|1200\|1500\|2000>.geojson` (×5) | Zentroide für Heatmap je Vergleichs-Variante | ✓* |
| `geodata/variant_stats.json` | Pro-Variante-Kennzahlen (Zonenzahl, ha, Bundesland-Aufteilung) | ✓* |
| `geodata/exclusion_*.geojson` | Story-Ausschluss-Overlays | ✓* |
| `geodata/official_zoning.geojson` | Offizielle Windkraftzonen NÖ, Burgenland, Steiermark, Kärnten, Salzburg | ✓ |
| `geodata/official_exclusion.geojson` | Amtliche Ausschlusszonen (derzeit Steiermark) — nur für Schritt 5b, nicht ausgeliefert | ✓ |
| `scripts/raster/stmk_sapro_windenergie/` | SAPRO-Landesdatensatz Steiermark (Shapefile) | ✗ |
| `geodata/existing_turbines.geojson` | Bestandsanlagen — **Lieferung des Anbieters, darf nicht weitergegeben werden** (Schritt 5c) | ✗ |
| `geodata/band_*.geojson` (18 Basisbänder + 5 Siedlungsabstand-Varianten) | Tippecanoe-Rohdaten für `windkraft_exclusion_bands.mbtiles` (Zwischenergebnis, ~470 MB) | ✗ |

> \* Die mit ✓* markierten `geodata/*.geojson`-Dateien sind vom SvelteKit-Server
> zur Laufzeit benötigt (`src/routes/data/[name]/+server.ts`) — ohne sie fehlen
> der App Daten. Sie sind trotzdem aus `osm_wka_distance_zones_widmung.tif`
> reproduzierbar, liegen aber im Repo, damit ein Checkout ohne Zugriff auf die
> (gitignorte, 850 MB große) Quelldatei sofort lauffähig ist.
>
> `geodata/band_*.geojson` ist bewusst **nicht** im Git — die App liest diese
> Dateien nie (sie werden nur lokal von Tippecanoe zu
> `windkraft_exclusion_bands.mbtiles` verarbeitet, siehe Schritt 4), und bei
> ~470 MB lohnt sich das Tracking nicht. Nach dem Klonen einmalig Schritt 4a
> laufen lassen, falls die mbtiles neu gebaut werden muss.
>
> Es gibt **keine** separate `possible_zones_default.geojson` /
> `zone_centroids_default.geojson` — `possible_zones.geojson` /
> `zone_centroids.geojson` sind bereits die Default-Variante; beide Namen
> zeigen im `+server.ts` auf dieselbe Datei, um keine ~15 MB doppelt zu halten.

---

## Abhängigkeiten

```bash
# Python-Pakete
pip install rasterio numpy shapely geopandas

# Tippecanoe (macOS)
brew install tippecanoe

# mb-util (für Schritt 2)
pip install mbutil
```
