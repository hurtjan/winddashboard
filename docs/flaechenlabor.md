# Flächenlabor: Hintergrund, Designentscheidungen, Betrieb

Dieses Dokument begleitet den Branch `feat/flaechenlabor`. Es soll reichen, um
das Flächenlabor zu verstehen, zu betreiben und zu warten, ohne den ganzen Diff
zu lesen (rund 7 600 Zeilen, davon rund 6 900 neu unter `src/lib/labor/` und
`src/routes/flaechenlabor/`).

## 1. Was und wozu

Das Flächenlabor ist eine eigene Seite `/flaechenlabor`. Man wählt auf der
Dashboard-Karte ein Rechteck und rechnet dort die Abschichtung mit eigenen
Annahmen nach:

- Abstände je Quellfamilie: Siedlung, Häuser im Grünen (HiG), sonstige
  Gebäude, Nicht-Wohn-Hüllen, Seilbahn-Gebäude
- feste Kriterien ein- und ausschalten (Straßen, Bahn, Militär, Schutzgebiete …)
- Schwellen für Hangneigung, Seehöhe und Windleistungsdichte
- eigene Flächen per Lasso oder Punkten: Quelle hinzufügen oder entfernen,
  eigener Ausschluss, Freigabe; Rückgängig/Wiederholen
- Bilanz: Restfläche gegenüber der Vorgabe, Ansicht „Unterschied zur Vorgabe“
- Export (GeoJSON, Shapefile, PNG/PDF, Szenario-JSON) und Teilen per Link

Mit den Vorgaben ist das Ergebnis zellgenau gleich dem Ergebnis, das das
Dashboard zeigt (Bilanz +0,00 km²). Jede Abweichung entsteht erst durch
eine Änderung der Nutzerin oder des Nutzers. Das Labor ist ein Werkzeug zum
Ausprobieren und keine amtliche Bewertung. Rechtlich zählen weiterhin die
Verordnungen der Länder.

## 2. Designentscheidungen mit Begründung

### Rechnen im Browser (Web Worker)

Gerechnet wird vollständig im Browser, in einem Web Worker
(`src/lib/labor/worker/labor.worker.ts`). Es gibt keinen Rechenserver, also
keine laufenden Kosten und nichts, was bei vielen gleichzeitigen Nutzern
skalieren müsste. Das passt zum bestehenden Betrieb auf Cloudflare: Die Seite
ist statisch, die Daten kommen als Datei. Der Worker hält die Oberfläche
flüssig, während gerechnet wird. Ältere Aufträge werden verworfen, sobald ein
neuer kommt (Jobnummer, `cancel`).

### Arbeitsgebiet höchstens 400 km² (200 km² am Finger oder mit wenig Speicher)

`MAX_AREA_KM2 = 400` (`state.svelte.ts`). `maxAreaKm2()` in
`ui/device.svelte.ts` gibt 200 zurück, wenn das Gerät Touch hat oder
`navigator.deviceMemory ≤ 4` meldet. Um das Gebiet werden zusätzlich
`MARGIN_M = 2000` m mitgelesen, damit Quellen außerhalb mit ihrer Zone
hereinwirken (2 000 m = größter Abstandsregler).

Die Grenze kommt aus Messungen während der Entwicklung (Desktop, 20 × 20 km):
erste Rechnung rund 0,5 s, danach ein Schieberegler rund 60 ms, Speicher
rund 100 MB. Diese Zahlen stehen nicht im Code, es sind Entwicklungsmessungen.
Größere Gebiete würden Speicher und erste Rechenzeit ungefähr mit der Fläche
wachsen lassen, auf Telefonen ist das schnell zu viel.

### Exakte euklidische Distanztransformation, gleiche Kreisregel wie der Produzent

`core/edt.ts` implementiert die exakte EDT nach Felzenszwalb & Huttenlocher
(zwei 1-D-Durchgänge, linear in der Zellzahl). Sie liefert quadrierte
Abstände in Zellen. Eine Zelle liegt in der Zone, wenn
`d² ≤ (abstand / pixel_m)²`. Das ist dieselbe Regel wie der Kreiskern des
Produzenten (`pipeline/kern/distance_engine.py`), daher zellgenau gleich.

Folge für die Bedienung: Das Distanzfeld je Familie wird nur neu gerechnet,
wenn sich die Quellen ändern (Lasso, Quelle entfernt). Ein Abstandsregler
ändert nur die Schwelle auf dem gecachten Feld, das ist billig.

### Eigenes Labor-Datenprodukt statt `abschichtung.tif`

`abschichtung.tif` enthält fertige Zonen, aber nicht die Quellen, aus denen
sie entstehen, und keine Rohwerte für Höhe, Hang und Wind. Der Produzent
erzeugt deshalb ein eigenes Produkt (Abschnitt 4):

- Bits statt eines Bandes je Kriterium: Quellen, feste Kriterien und die
  Ergebnisse des Produzenten liegen bit-gepackt in je einem uint16-Band.
- Lesen per HTTP-Range: Gekachelte GeoTIFFs (512 × 512, Band-Interleave), der
  Browser holt nur die Kacheln des Gebiets. Für ein Fenster von 20 × 20 km
  sind das laut Produzent rund 0,83 MB (Hauptdatei 0,33 MB + 54 kB Kopf,
  Geländedatei 0,43 MB + 22 kB Kopf).
- Rohwerte für Höhe (25-m-Klassen), Hang (% × 100) und Windleistungsdichte
  (5-W/m²-Schritte), damit die Schwellen verschiebbar sind.
- Nicht Teil des Zenodo-Pakets (`"weitergabe": "nur Labor, nicht Zenodo"`).
- Zwei Dateien statt einer, weil manche Hoster höchstens 100 MB je Datei
  annehmen: `flaechenlabor.tif` 50,3 MB, `flaechenlabor_gelaende.tif` 58,6 MB
  (zusammen 108,9 MB).

### Bundesland als Band, nicht aus dem dashboardeigenen `geodata/austria_states.geojson`

Die Siedlungs-Grenzregel (1 200 m in NÖ und Burgenland, 1 000 m sonst; über
die Landesgrenze hinaus höchstens `siedlung_abstand_grenze_m` = 1 000 m) hängt
daran, in welchem Land eine Zelle liegt. Die Landesgrenzen in der
Dashboard-Datei `geodata/austria_states.geojson` weichen von den Grenzen, die
der Produzent verwendet, im Median um rund 55 m ab. Damit würden Zellen am Rand dem falschen
Land zugeordnet und die 1,2-km-Regel an der Landesgrenze verfälscht. Das Labor
liest deshalb das Band `land` (Codes 1–9) des Produzenten.

### Randregel an der Staatsgrenze

Das gerasterte Band `land` ist an der Staatsgrenze etwas kleiner als der
Bereich, den der Produzent bewertet hat. Zählt man nur `land > 0`, fehlen dort
Restflächen. Aufgefallen ist das bei Reit im Winkl. Regel in `core/model.ts`
(`validRefMask`): Eine Zelle gehört zum Rechengebiet, wenn `land > 0` ist
oder der Produzent sie bewertet hat (Referenzbit `rest_roh` oder
`alle_ausschluesse` gesetzt). Abgesichert durch `core/grenze.test.ts`.

### Schwellen: Vorgabe nutzt feste Bits, Rohwerte nur beim Verschieben

Stehen Hang, Höhe und Wind auf ihrer Vorgabe (`hang_max_grad` 15°,
`hoehe_max_m` 2 500 m, `wind_min_w_m2` 159,4971), nimmt das Labor die festen
Bits des Produzenten (`fest` Bit 10–12) und ist damit zellgenau. Erst wenn ein
Regler bewegt wird, rechnet `thresholdBits()` in `core/model.ts` aus den
Rohbändern. Die Rohwerte sind gerundet, deshalb weichen sie bei
Vorgabeschwelle laut Paritätsprüfung des Produzenten ab (ganz Österreich):

- Höhe: 2 Zellen (DGM genau 2 500 m; Produzent `dgm > T`, Labor Klasse × 25 ≥ T)
- Hang: 208 von 56,5 Mio. ausgeschlossenen Zellen (Rundung auf 0,01 %)
- Wind: 498 360 von 26,2 Mio. (Zellen mit 157,5 ≤ pd < 159,5 werden als 160
  gespeichert und gelten im Labor nicht als zu windschwach)

Diese Abweichungen treten also nur auf, wenn ein Regler bewegt wurde. Steht
er wieder auf der Vorgabe, gelten wieder die festen Bits.

### Teilen-Link nur im Browser

`share.ts`: Der Zustand steht im Hash (`/flaechenlabor#s=1.…`), der Hash geht
an keinen Server. Format: `1.` + base64url(deflate-raw(JSON)). Gespeichert
werden nur Abweichungen von der Vorgabe, Koordinaten auf ganze Meter und je
Ring deltakodiert. Fremde Links gelten als ungeprüfte Eingabe: Typen und
Wertebereiche werden geprüft, die Mengen sind begrenzt (`LIMITS`: 300 000
Zeichen, 2 MB entpackt, 300 Bearbeitungen, 50 Ringe je Fläche, 5 000 Punkte je
Ring, 150 000 Punkte insgesamt) und das Gebiet darf nicht größer als
400 km² sein. Der Link trägt den Anfang von `quelle_sha256`. Passt er nicht zu
den Daten, öffnet das Labor ihn trotzdem und weist auf den anderen Datenstand
hin.

### Exporte im Browser

`export/files.ts`, ohne Zusatzbibliotheken:

- GeoJSON in WGS84 (RFC 7946)
- Shapefile in EPSG:31287 als ZIP mit `.prj`
- PNG und einseitiges PDF (A4, JPEG im PDF): Legende, Maßstab und Nordpfeil
  sind ins Bild gezeichnet (über `renderMapImage()` aus `mapExport.ts`)
- Szenario-JSON zum späteren Öffnen

### Mobil und Touch

`ui/device.svelte.ts` unterscheidet zwei Bedingungen: `narrow` (Breite unter
900 px, anderes Layout) und `touch` (Finger als Eingabe, jede Breite, andere
Bedienung). Bei schmalem Bildschirm liegen die Werkzeuge in einem Bottom Sheet
(`ui/Sheet.svelte`, Stufen Zusammenfassung/halb/ganz). Am Finger zeichnet ein
Finger, zwei Finger verschieben die Karte. Ziele sind mindestens
44 px hoch. Die Panels passen sich der Fenstergröße an
(z. B. `clamp(200px, 21vw, 260px)`).

### Reihenfolge der Legende

Oben stehen die einstellbaren Kriterien mit Regler, darunter eingeklappt
„Weitere Kriterien (n)“. Hat man dort etwas ausgeschaltet oder bearbeitet,
zeigt der Kopf ein Abzeichen „n geändert“ (`ui/AreaTools.svelte`). So bleibt
die Legende kurz, und Änderungen gehen trotzdem nicht verloren.

### Farben aus dem Band-Manifest

`ui/palette.ts` ist die einzige Farbquelle für Karte und Legende. Die Farben
kommen aus `$lib/data/abschichtung.bands.json` (`color_rgba`, wie im
Dashboard). In der Legende gilt die Band-Deckkraft, auf der Karte die
Band-Deckkraft × 0,6, wie bei den Bandebenen in `Map.svelte`. Ändert sich eine
Bandfarbe im Manifest, folgt das Labor automatisch.

## 3. Aufbau des Codes

```
src/routes/flaechenlabor/   +page.svelte (bindet LaborApp ein), +page.ts
src/lib/labor/
  data.ts                   Ort der Daten (PUBLIC_LABOR_DATA_BASE), findLaborData()
  state.svelte.ts           Zustand, Vorgaben, MAX_AREA_KM2, MARGIN_M, Undo/Redo
  share.ts                  Teilen-Link (kodieren, prüfen, dekodieren)
  core/                     Rechenkern, ohne DOM, mit vitest-Tests
    grid.ts                 Vertragstyp LaborMeta, Gitter, EPSG:31287 (proj4), .prj
    edt.ts                  exakte Distanztransformation
    model.ts                AreaModel: die ganze Rechnung, Schwellen, Bild, Pick
    raster.ts               Polygon rastern, Komponenten (4er-Nachbarschaft), Umrisse
    scaled.ts               skalierte Bänder lesen (Rohwert × Skala, 0 = keine Daten)
    testarea.ts             synthetisches Testgebiet für die Tests
  worker/                   labor.worker.ts (liest TIF, hält AreaModel), client.ts, protocol.ts
  export/files.ts           GeoJSON, Shapefile/ZIP, PDF
  ui/                       Svelte-Komponenten und Kartenebenen
    LaborApp.svelte         Seite: Karte, Panels, Ablauf
    LaborSelect.svelte      Gebietswahl auf der Dashboard-Karte
    AreaTools.svelte        Legende, Regler, Kriterien
    AreaResults.svelte, DrawBar.svelte, ExportMenu.svelte, ShareDialog.svelte, Sheet.svelte
    draw.ts, tools.ts       Lasso/Punkte zeichnen, Werkzeuge
    mapLayers.ts, dashboardLayers.ts, styles.ts, palette.ts, areaRect.ts, device.svelte.ts
src/lib/stores/laborSelect.ts   Gebietswahl an/aus, Rückkehr-Ausschnitt
```

### Rechnung je Durchlauf (`AreaModel.compute` in `core/model.ts`)

Jeder Schritt läuft nur, wenn sich seine Eingabe geändert hat:

1. Quellen je Familie: Original aus Band `quellen` ∪ hinzugefügt \ entfernt.
   Die Reihenfolge der Bearbeitungen zählt (späteres Entfernen schlägt
   früheres Hinzufügen).
2. Distanzfeld je Familie (EDT). Bei Siedlung mit Grenzregel ein Feld je
   Herkunftsland.
3. Zone: Schwelle `d² ≤ (abstand/pixel_m)²`. Ohne eigenen Abstand gilt der
   Abstand aus der JSON.
4. Klassen je Zelle: eigene Ausschlüsse, Abstandszonen und Quellen je Familie,
   feste Kriterien in Manifest-Reihenfolge (erstes gesetztes Bit bestimmt die
   Klasse), eigene Schwellen aus den Rohbändern, Freigaben heben auf.
5. Restfläche im Gebiet (mit Randregel an der Staatsgrenze), Vergleich mit dem
   Referenzbit `rest_roh` für die Bilanz.
6. Komponenten (4er-Nachbarschaft), Flächen in ha, Beschriftungspunkt.
7. Bild in Teilstücken zu 400 × 400 Zellen (10 km), Restfläche als Vektor.
   Polygone nur auf Anfrage (`polygons`) für Export und Anzeige.

### Wo man was ändert

| Was | Wo |
|---|---|
| Gebietsgrenze, Rand | `state.svelte.ts` (`MAX_AREA_KM2`, `MARGIN_M`), `ui/device.svelte.ts` (`maxAreaKm2`) |
| Regeln eines Kriteriums | Bit-Tabellen kommen aus der JSON; Rechenlogik `core/model.ts`, Schwellen `thresholdBits()` |
| Familien und Vorrang | `FAMILIES`, `FAM_CLS`, `SRC_CLS`, `PICK_ORDER` in `core/model.ts` |
| Farben | `ui/palette.ts` (Zuordnung Familie/Kriterium → Band im Manifest) |
| Grenzen für Links | `LIMITS` in `share.ts` |

Neue feste Kriterien brauchen meist keine Codeänderung: Sie kommen als neues
Bit in `fest` mit `key`, `label`, `gruppe` und `ausschluss` aus der JSON.

### Worker-Protokoll (`worker/protocol.ts`)

Jede Anfrage trägt eine Jobnummer, die `client.ts` vergibt.

| Anfrage | Antwort | Zweck |
|---|---|---|
| `init {tifUrl, metaUrl}` | `ready {meta}` | JSON laden, TIF-Kopf öffnen |
| `area {win, area}` | `loaded {ms, cells}` | Fenster (Gebiet + Rand) per Range lesen |
| `compute {params, edits}` | `result` | Rechnung wie oben |
| `polygons {ids?}` | `polygons` | Restflächen als Polygone (EPSG:31287) |
| `pick {x, y}` | `pick {id}` | Restfläche unter dem Punkt |
| `pick-source {x, y}` | `pick-source {hit}` | Quellgruppe oder HiG-NÖ-Zone unter dem Punkt |
| `cancel` | – | laufenden Auftrag verwerfen |

Fehler kommen als `error {message}`.

## 4. Datenvertrag

Der Vertrag liegt im Produzenten-Repo (abschichtung) unter
`docs/schnittstelle/flaechenlabor.md`. Erzeugt wird das Produkt mit
`make export-flaechenlabor`. Hier das Wesentliche, Stand 2026-12-05
(`schema` 1.0.0, `band_schema` `varianten-55-dez-2026`, `quelle_sha256`
`7def042e84ad`).

| Datei | Inhalt |
|---|---|
| `flaechenlabor.tif` | 5 × uint16: `quellen`, `fest`, `land`, `referenz`, `hoehe_klasse25` (50,3 MB) |
| `flaechenlabor_gelaende.tif` | 2 × uint16: `hang`, `pd` (58,6 MB) |
| `flaechenlabor.json` | Bandliste, Skalen, Bit-Belegung, Abstände, Länder, Schwellen, Gitter, Prüfsumme |

Gitter wie `abschichtung.tif`: EPSG:31287, 25 m, 24 001 × 14 001 Zellen,
linke obere Ecke (99 987,5; 600 012,5). Klassisches GeoTIFF, Kacheln
512 × 512, DEFLATE mit Prädiktor 2, Band-Interleave, Kopf am Dateianfang.

Bänder werden **nach Name** gelesen: Band *i* der Hauptdatei ist
`baender[i-1]`, Band *i* einer Zusatzdatei `zusatz[j].baender[i-1]`
(`zusatz: [{"datei": "flaechenlabor_gelaende.tif", "baender": ["hang", "pd"]}]`).
Gespeichert 0 heißt immer „keine Daten“, gültige Werte sind ≥ 1.
Wert = gespeichert × `skalen[name]`.

| Band | Inhalt | Skala |
|---|---|---|
| `quellen` | Bit 0 Siedlung, 1 HiG (750 m), 2 Nicht-Wohn-Hüllen (25 m), 3 Seilbahn-Gebäude (50 m), 4 sonstige Gebäude (25 m) | – |
| `fest` | Bit 0 HiG-Zonen NÖ, 1 Autobahn, 2 Landesstraße, 3 Bahn, 4 Seilbahn, 5 Militär, 6 Flughafen, 7 Anflug, 8 Freileitung, 9 Schutzgebiete, 10 Hang, 11 Höhe, 12 Wind, 13 Wasser, 14 amtliche Windzonen (nur Info) | – |
| `land` | Bundesland 1–9 (`laender`), 0 außerhalb | – |
| `referenz` | Ergebnis des Produzenten: 0 Restfläche roh, 1 Siedlungsabstand, 2 HiG-Zone, 3–5 Gebäudezonen, 6 alle Ausschlüsse, 7 Restfläche ≥ 10 ha | – |
| `hoehe_klasse25` | `floor(dgm / 25 m)` | 25 (m) |
| `hang` | Hangneigung % × 100 je 100-m-Block | 0,01 (%) |
| `pd` | Windleistungsdichte 150 m, `round(pd / 5)` | 5 (W/m²) |

Wichtige JSON-Schlüssel: `quellen`/`fest`/`referenz` (Listen mit `bit`,
`key`, `band`, dazu `abstand_m` bzw. `gruppe`, `label`, `ausschluss`),
`laender`, `siedlung_abstand_je_land` (NÖ und Burgenland 1 200 m, sonst
1 000 m), `siedlung_abstand_grenze_m` (1 000), `hoehe_max_m` (2 500),
`hang_max_grad` (15), `wind_min_w_m2` (159,4971), `min_flaeche_ha` (10).
Den Siedlungsabstand gibt es nicht als einzelnen Wert (`abstand_m` null),
er gilt je Land.

`quelle_sha256` sind die ersten 12 Hex-Zeichen von SHA-256 über das
`abschichtung.tif`, aus dem das Labor-Produkt entstand. Das Stage-Skript
prüft das, wenn das TIF im selben `out/` liegt. So passt das Labor
nachweislich zum Datenstand der Karte.

Das Labor liest nur `flaechenlabor.*`. Ein Lesepfad für das ältere Produkt
`sandbox.*` wurde entfernt.

## 5. Einbindung in die bestehende Seite

| Datei | Änderung und Grund |
|---|---|
| `src/lib/components/MapControlPanel.svelte` | Eintrag „Flächenlabor →“ in der Legende; schmal (`device.narrow`) als eigener Knopf darunter. Schaltet nur `laborSelect` ein, kein Seitenwechsel |
| `src/routes/(app)/+layout.svelte` | Solange `laborSelect` an ist, ersetzt `LaborSelect` die Legende; schmal als Leiste unten über der Suchleiste |
| `src/lib/components/Map.svelte` | Nach „← Karte“ aus dem Labor springt die Karte in den gespeicherten Ausschnitt (`laborReturnView`) statt auf ganz Österreich |
| `src/routes/+layout.svelte` | Kein Spendenbanner auf `/flaechenlabor`, weil er die Werkzeuge verdeckt |
| `src/lib/mapExport.ts` | `renderMapImage()` abgespalten (optional mit `decorate` für Legende/Maßstab); `exportMapImage` verhält sich wie bisher |
| `src/lib/stores/laborSelect.ts` (neu) | Stores `laborSelect` und `laborReturnView` |
| `scripts/stage_static_data.py` | Optionaler Labor-Teil: prüft und kopiert, nur wenn `LABOR_OUT` gesetzt ist |
| `PIPELINE.md` | Abschnitt zum Branch und „Schritt 7 – Flächenlabor-Daten“ |
| `wrangler.jsonc` | Neue Variable `PUBLIC_LABOR_DATA_BASE` (derzeit leer) |
| `package.json` / Lockfile | Abhängigkeiten `geotiff`, `proj4`; Entwicklung `vitest`, Skript `npm test` |
| `.gitignore` | `/static/labor-data/` (lokale Kopie der Daten) |

Das übrige Dashboard ist nicht betroffen, wenn die Labordaten fehlen.

## 6. Betrieb

### Anforderungen an den Ablageort

- **HTTP-Range** (`Accept-Ranges: bytes`, Antwort 206). Ohne Range müsste der
  Browser ganze Dateien laden.
- **CORS** für `https://winddashboard.at` mit `Range` als erlaubtem Header
  und `Access-Control-Expose-Headers: Content-Range, Content-Length`.
- Ein CDN davor darf Range-Anfragen nicht in Vollabrufe umwandeln.
- **Vermutlich nicht als Cloudflare-Worker-Asset:** Nach unserem Stand nehmen
  Workers Static Assets höchstens 25 MiB je Datei, beide TIFs sind größer.
  Bitte prüfen. Naheliegend sind der Kachelserver (Apache kann Range) oder ein
  R2-Bucket mit eigener Domain. Die Entscheidung liegt bei David.

### Konfiguration

`PUBLIC_LABOR_DATA_BASE` (in `wrangler.jsonc` oder `.env`) zeigt auf den
Ordner mit `flaechenlabor.json` und den TIFs, z. B.
`https://tiles.winddashboard.at/labor`. Leer heißt `/labor-data` auf der
eigenen Domain, das ist nur lokal sinnvoll. Die Variable wirkt erst nach
einem neuen Build.

### Stage-Skript

`scripts/stage_static_data.py` (läuft auch als `prebuild`):

- Ohne `LABOR_OUT` wird der Labor-Teil mit einem Hinweis übersprungen, der
  Build läuft normal.
- `LABOR_OUT=<abschichtung>/out` prüft und kopiert nach `static/labor-data/`.
- `LABOR_ZIEL=<ordner>` kopiert stattdessen in einen Upload-Ordner.

Es bricht ab (nichts wird kopiert), wenn Dateien oder JSON-Schlüssel fehlen,
Pflichtbänder (`quellen`, `fest`, `land`, `referenz`) fehlen, Gittergröße oder
Bandzahl einer Datei nicht zur JSON passen, `quelle_sha256` nicht zum
`abschichtung.tif` im selben Ordner passt, `band_schema` von
`abschichtung.bands.json` abweicht oder eine Datei ≥ 100 MB ist.
`static/labor-data/` vor `npm run deploy` leeren.

### Ablauf bei einer neuen Lieferung

1. Produzent: `make export-flaechenlabor` (zusammen mit dem neuen
   `abschichtung.tif`).
2. `LABOR_OUT=…/out LABOR_ZIEL=<upload> python3 scripts/stage_static_data.py`
3. Alle drei Dateien (`flaechenlabor.json`, `flaechenlabor.tif`,
   `flaechenlabor_gelaende.tif`) gemeinsam hochladen, erst als `.part`,
   dann umbenennen (Befehle in PIPELINE.md, Schritt 7).
4. Prüfen: `curl -sI -H 'Range: bytes=0-1023' <url>/<datei>.tif` muss für
   beide TIFs `206` liefern.
5. Ändert sich der Ort, `PUBLIC_LABOR_DATA_BASE` setzen und neu bauen.

### Lesen ohne Browser-Cache

Alle TIFs werden über `core/rangeTiff.ts` mit `fetch(…, { cache: 'no-store' })`
gelesen. Chrome lieferte beim zweiten Öffnen eines Links (Datei schon im
Cache) für eine Range-Anfrage aus dem Cache einen leeren Körper (206, 0 Byte);
geotiff meldete „buffer error“ und das Windradlabor startete nicht (lokal und
auf GitHub Pages, Handy und Desktop). Antworten, deren Länge nicht zu
`Content-Range` passt, werden bis zu zweimal neu angefragt.

Ein Link, der bei offenem Labor geöffnet wird (`hashchange`, am Handy im selben
Tab üblich), stellt die Flächenwahl erst aus einem Ergebnis des neuen Gebiets
wieder her; der Worker verwirft das alte Gebiet zu Beginn des Ladens.

### Verhalten bei fehlenden Daten

`findLaborData()` probiert die JSON. Ist sie nicht erreichbar oder ungültig,
zeigen die Gebietswahl und `/flaechenlabor` „Labordaten nicht verfügbar“.
Der Rest des Dashboards läuft normal.

## 7. Tests und Prüfung

`npm test` (vitest), bzw. `npx vitest run src/lib/labor`:

| Datei | Prüft |
|---|---|
| `core/core.test.ts` | EDT exakt gleich Brute Force; Polygon rastern (Zellmittelpunkt); Komponenten mit 4er-Nachbarschaft; Umrissfläche = Zellzahl, Löcher |
| `core/threshold.test.ts` | Vorgabe nutzt feste Bits; Schwelle = Vorgabe ergibt dieselben Bits; höhere Hanggrenze schließt weniger aus; ohne Rohbänder null |
| `core/scaled.test.ts` | uint16 mit Skala, 0 = keine Daten; Skalen aus `flaechenlabor.json` |
| `core/grenze.test.ts` | Randregel an der Staatsgrenze |
| `core/pick.test.ts` | Quelle per Klick, Vorrang, Entfernen genau der Gruppe; eigene Farbe je Familie |
| `share.test.ts` | Hin und zurück; Vorgaben weggelassen; alte Links; kaputte Links abgelehnt; Größengrenze |
| `ui/draw.test.ts` | Vereinfachung von Lasso-Zügen |

**Parität:** Mit Vorgaben muss die Bilanz +0,00 km² zeigen, d. h. die
Restfläche im Gebiet stimmt zellgenau mit dem Referenzbit `rest_roh` überein.
Das ist im Browser die einfachste Prüfung nach einer neuen Lieferung. Der
Produzent rechnet mit `make sandbox-paritaet` sechs 20-km-Fenster unabhängig
nach (Ergebnisse in Abschnitt 8 und im Vertrag).

**Lokal ausprobieren:**

```bash
npm install
LABOR_OUT=../abschichtung/out npm run stage-data   # kopiert nach static/labor-data/
# alternativ: static/labor-data als Symlink auf einen Ordner mit den Dateien
npm run dev
# Karte → Flächenlabor → hineinzoomen → Rechteck aufziehen → ✓
```

Typprüfung: `npx svelte-check --tsconfig ./tsconfig.json --threshold error`.

## 8. Bekannte Grenzen und offene Punkte

- **Touch** ist nur in Playwright emuliert (390 × 844), nicht auf echten
  Geräten getestet.
- **Hosting** der Daten ist offen (Abschnitt 6), Entscheidung bei David.
- **Häuser im Grünen in NÖ:** Dort gelten die amtlichen HiG-Zonen (festes
  Kriterium `fest` Bit 0), die den Abstand schon enthalten. Der HiG-Regler
  wirkt dort deshalb kaum. Man muss das feste Kriterium abschalten, um den
  Abstand selbst zu bestimmen.
- **Randregel an der Staatsgrenze:** Das Rechengebiet folgt dem
  Gültigkeitsbereich des Produzenten, nicht einer Grenzlinie. Eigene
  Freigaben außerhalb davon zählen nicht.
- **Grenzregel:** Laut Paritätsprüfung weicht der Siedlungsabstand an der
  Grenze NÖ/Burgenland um 13 Zellen ab. Die Restfläche roh ist in allen sechs
  Fenstern zellgenau gleich. „Alle Ausschlüsse“ weicht um 90 Zellen im
  Innviertel außerhalb des Staatsgebiets ab.
- **Schwellen** weichen nach dem Verschieben um die Rundung der Rohwerte ab
  (Abschnitt 2).
- **svelte-check** meldet einen Fehler in `HexbinOverlay.svelte`. Der war
  schon vorher da und wird hier nicht angefasst.

## 9. Ausblick

- **Windradlabor** als zweiter PR auf diesem Branch: Windräder setzen und
  bewerten. Die Winddaten kommen als zusätzliches Paket
  (`sandbox_wind.tif`/`.json`, `windrosen.json`) und sind nicht Teil dieses
  PRs.
- **Vorschau** (Entwurf, öffentlich):
  https://hurtjan.github.io/iqopi-wk-test/flaechenlabor-pr/
- **Lärm und Schatten** im Windradlabor (Feld je Zelle, nur Anzeige):
  siehe [windradlabor-laerm-schatten.md](windradlabor-laerm-schatten.md).
