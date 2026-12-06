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
