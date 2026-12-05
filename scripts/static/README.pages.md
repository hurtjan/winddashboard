# iqopi wk test (Entwurf)

**Testversion – Entwurf, keine amtliche Auswertung.**

Statische Testversion einer Karte zu möglichen Windkraft-Flächen in Österreich
samt „Labor“ (`/flaechenlabor`): Fläche wählen, Ausschlusskriterien verändern,
Windräder platzieren und Ertrag grob abschätzen. Funktioniert auch am Handy (Bedienleiste unten). Ein Labor-Stand lässt sich als Link teilen
(`…/flaechenlabor#s=…`); der Link enthält nur die Einstellungen, keine Daten. Alles läuft im Browser; die
Seite braucht keinen Server, alle Daten liegen als Dateien in diesem Repository.

## Zwei Versionen

- **Hauptversion** (diese Adresse): Karte, Flächenlabor (`flaechenlabor`) und Windradlabor.
- **Vorschlag Flächenlabor** (`flaechenlabor-pr/`): nur das Flächenlabor (Stufe 1), als
  Vorschau zur Diskussion. Sie liest Kacheln und Daten aus dieser Hauptversion.

## Daten

- Eigene Abschichtung (Ausschlusskriterien, Potenzialflächen; Raster 25 m, Stand 12/2026)
- OpenStreetMap (bestehende Windräder, Grundkarte über OpenFreeMap; © OpenStreetMap-Mitwirkende, ODbL)
- Global Wind Atlas (Windklima, Weibull-Parameter)
- ERA5 (Windrichtungsverteilung)
- Statistik Austria (Gemeindegrenzen, CC BY 4.0), basemap.at (Orthofoto)

Die Ergebnisse sind Modellrechnungen für Tests und Diskussion. Sie ersetzen
keine Planung, keine Genehmigung und keine amtliche Flächenausweisung.

## Technik

SvelteKit, statisch gebaut (`adapter-static`), Kartenkacheln als PMTiles,
Raster als Cloud-Optimized GeoTIFF (gelesen per HTTP-Range).
Nicht verfügbar in dieser Version: Gemeindesuche und Gemeindeseiten.
