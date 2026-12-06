# Windradlabor: Lineal und Zuschnitt auf gewidmete Zonen

Stand 06.12.2026. Ergänzt [flaechenlabor.md](flaechenlabor.md) und
[windradlabor-laerm-schatten.md](windradlabor-laerm-schatten.md).

## Lineal („Messen“)

- **Desktop:** Knopf mit Lineal unter den Zoomknöpfen (rechts oben). Klick setzt
  Punkte, eine Gummilinie zeigt die Länge bis zum Mauszeiger. Doppelklick,
  Enter oder „Fertig“ beendet die Messung, Esc ebenso; Entf/Rücktaste oder
  „×“ löscht sie. Doppelklick-Zoom ist so lange aus.
- **Handy:** „Messen“ in der Leiste „Tippen auf der Karte“ (Setzen · Auswählen ·
  Flächen · Bestand · Messen); in den Reitern Lärm/Schatten, wo die Leiste
  fehlt, über denselben Knopf rechts oben. Leiste über der Karte mit Länge,
  ↶ (letzter Punkt), „Fertig“ und „×“.
- Solange das Werkzeug aktiv ist, setzt ein Klick/Tippen **kein Windrad** und
  wählt keine Fläche; Anlagen lassen sich nicht ziehen.
- **Anzeige:** Länge je Abschnitt an der Mitte, gesamt am letzten Punkt (m bis
  999 m, darüber km mit zwei bzw. ab 10 km einer Nachkommastelle). Die Linie
  bleibt nach „Fertig“ stehen, bis sie gelöscht oder eine neue Messung
  begonnen wird.
- **Fang** (12 px mit der Maus, 22 px am Finger, in Meter umgerechnet): eigene
  Windräder und berücksichtigte Bestandsanlagen zuerst, dann Eckpunkte und
  Kanten der gewählten Flächen, der eigenen Ausschlüsse/Suchflächen und der
  Umrisse von Siedlung/Häusern im Grünen (`rx-outlines`). Gefangene Punkte
  sind gefüllt.
- **Rechnung** in EPSG:31287 (`core/measure.ts`, Test `measure.test.ts`):
  euklidisch im Lambert-Gitter; die Längenverzerrung der Projektion liegt in
  Österreich unter 0,1 %.

Code: `core/measure.ts` (Längen, Format, Fang), `ui/measureLayer.ts`
(Zustand, Kartenebenen `labor-meas-*`), Bedienung in `ui/WindStage.svelte`.

## Auf gewidmete Zonen zuschneiden

- **Schalter** „Auf gewidmete Zonen zuschneiden“ beim Übergang Flächenlabor →
  Windradlabor (Kasten „Flächen fürs Windradlabor“, am Handy in der Leiste
  über dem Sheet) und im Windradlabor unter „Flächen“ (schneidet neu zu).
  Die Auswahl zeigt sofort, wie viel davon in Zonen liegt und wie viel
  wegfällt (Worker `zone-info`).
- **Wirkung:** Die gewählten Restflächen werden mit den amtlichen
  Windkraftzonen geschnitten (`AreaModel.cutToZones`); das Windmodell
  (`WindModel.create(…, zonen)`) bekommt nur diese Zellen. Optimierer,
  Setzen, Potenzialfläche und Dichte gelten damit nur in den Zonen; frei
  platzierte Anlagen außerhalb fallen beim Einschalten weg, fixierte bleiben
  (rot, „außerhalb der gewählten Flächen“). Die Zonen sind gestrichelt
  umrandet, die gewählten Flächen bleiben wie gehabt umrandet.
- **Bilanz:** „x von y km² in gewidmeten Zonen · fällt weg: z km²“ (je
  Land gezählt, `AreaModel.zoneStats`).
- **Daten:** `flaechenlabor.json`, Block `fest`, Schlüssel `zonen`
  (Band `official_wind_zoning`, „nur Info“, kein Ausschluss), Schema
  `varianten-55-dez-2026`. Das Bit wird über Schlüssel bzw. Band gesucht,
  nicht fest verdrahtet. Am TIF geprüft: Bit 14; Zellen mit Bit (1/4-Raster):
  NÖ 29 438, Stmk 9 085, Bgld 2 642, Sbg 1 803, Ktn 836, Tirol 14, OÖ 4
  (Randzellen), Wien/Vbg 0 – passt zum Manifest (abgedeckt NÖ, Stmk, Sbg,
  Bgld, Ktn). Gegen das Band `official_wind_zoning` in `abschichtung.tif`
  stimmen 95 % der Zellen überein (anderer Datenstand im Vergleich).
- **Länder ohne Zonen** (Wien, OÖ, Tirol, Vorarlberg; `ZONE_LAENDER` in
  `core/model.ts`): Liegt ein Teil der Auswahl dort, erscheint ein Hinweis,
  dass die Fläche dort ganz wegfällt; liegt gar keine Zone in der Auswahl,
  eine Warnung.
- **Teilen-Link:** `w.zonen = true` (nur wenn an); ältere Links ohne das Feld
  öffnen ohne Zuschnitt, ältere Versionen ignorieren das Feld.

Code: `core/model.ts` (`zoneBit`, `cutToZones`, `zoneStats`), Test
`core/zonen.test.ts`; `wind/windmodel.ts` (`create`, `selPolygons`);
`ui/zoneText.ts`, `ui/AreaResults.svelte`, `ui/LaborApp.svelte`,
`ui/WindStage.svelte`.
