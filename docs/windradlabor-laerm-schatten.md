# Windradlabor: Reiter „Lärm“ und „Schatten“

Stand 05.12.2026. Reine **Visualisierung als Feld**: Für die eigenen Windräder
wird je Zelle im Browser (Web Worker) gerechnet und als Farbfeld mit Isolinien
gezeigt. Keine Bewertung von Häusern, keine Grenzwerte, kein Einfluss auf
Platzierung und Optimierer (kommt später). Modellrechnung, kein Gutachten.

## Bedienung

- Desktop: rechte Leiste mit Reitern **Ergebnis · Lärm · Schatten**; schmal:
  Sheet-Reiter **Windräder · Regeln · Ergebnis · Lärm · Schatten**.
- Beim Öffnen des Reiters wird gerechnet, danach bei jeder Änderung an den
  Anlagen oder Einstellungen (entprellt 150 ms; während der Optimierung
  pausiert). Die Ebene ist nur sichtbar, solange der Reiter offen ist; die
  Potenzialfläche ist so lange ausgeblendet.
- Unter der Maus (bzw. beim Antippen): Wert am Punkt und Beitrag je Anlage
  (Nummer wie in der Anlagentabelle).
- Einstellungen stehen in `WindSettings.noise` / `.shadow`, werden mit dem
  Szenario gespeichert und im Teilen-Link mitgegeben (fehlen sie, gelten die
  Vorgaben; ältere Links bleiben gültig).

## Lärm (`wind/impact/noise.ts`)

- Gitter 25 m über Arbeitsgebiet + 2 km Rand. Das Gelände `H`
  (`sandbox_wind.tif`, 100 m, bilinear) ist dort immer geladen (Windfenster =
  Gebiet + 3,5 km), der Rand ist also vollständig.
- Je Anlage und Zelle: `d` = 3D-Abstand Nabe (Fuß + 150 m) → Empfänger 4 m über
  Grund, `L = L_WA − 20·lg d − 11 − α·d`, energetisch summiert; Anlagen weiter
  als 10 km zählen nicht.
- α = 0,002 dB/m (ISO 9613-1, etwa 500 Hz bei 10 °C / 70 %; bei 1 kHz wären es
  ≈ 0,004 dB/m, also leiser). Keine Bodendämpfung; das Interimsverfahren
  rechnet stattdessen in Oktaven mit A_gr = −3 dB, ist also etwa 3 dB lauter
  als diese Näherung bei kurzen Abständen. Der Sicherheitszuschlag gleicht das
  teilweise aus.
- Schallleistung V172-7.2 MW, Mode PO7200, Sägezahn-Hinterkante (IEC 61400-11
  ed. 3), Wind in Nabenhöhe: 3–4 m/s 97,6 · 5 97,7 · 6 99,5 · 7 102,2 · 8 105,0 ·
  9 107,1 · ≥ 10 m/s 107,8 dB(A). Quelle: öffentlich aufgelegte
  UVP-Vorhabensbeschreibung „Windpark Königswiesen – St. Georgen am Walde“,
  Tab. 13 (Angabe Vestas). Vorgabe Volllast 107,8 dB(A) + 2 dB Zuschlag.
- Schalter **Geländeabschirmung** (Vorgabe aus): je Anlage auf einem 100-m-Gitter
  bis 6 km die höchste Geländekante über der Sichtlinie Nabe → Empfänger
  (Abtastung alle 100 m), Umweg `z`, `D_z = 10·lg(3 + 20·z/λ)`, höchstens 20 dB,
  λ = 0,68 m (500 Hz); ohne Hindernis 0 dB. Bilinear auf 25 m verfeinert
  (an der Sichtgrenze daher weich statt eines Sprungs von 0 auf 4,8 dB).
- Isolinien 35/40/45 dB(A), Farbklassen je 5 dB ab 30 dB(A).
- **Zusatz zum Hintergrund** ist nur vorbereitet: `ImpactModel.background`
  (L95 je Punkt) und `zusatz(L, L95) = 10·lg(1 + 10^((L − L95)/10))`. Die Datei
  `hintergrund_l95.tif` gibt es für das Labor noch nicht; die Auswahl ist
  deshalb gesperrt.
- Wert unter der Maus wird exakt am Punkt gerechnet (Abschirmung ohne
  Verfeinerung), kann daher von der Farbe der Zelle um Zehntel abweichen.

## Schatten (`wind/impact/sun.ts`, `shadow.ts`)

- Sonnenstand nach den NOAA-Formeln (Meeus, mit NOAA-Refraktion) für den
  Gebietsmittelpunkt, laufendes Jahr, 5-min-Schritte (UTC), nur Sonnenhöhe ≥ 3°
  (≈ 50 000 Schritte, einmal je Gebiet). Azimut um die Meridiankonvergenz des
  Lambert-Gitters gedreht.
- Worst Case („astronomisch möglich“): Sonne immer da, Rotor dreht immer und
  steht senkrecht zur Sonne (Scheibe R = 86 m). Eine Zelle (Gelände + 2 m) ist
  beschattet, wenn der Strahl Zelle → Sonne im Abstand < R an der Nabe vorbei
  geht und die Anlage horizontal höchstens **2 km** entfernt ist (Faustregel:
  Blatt deckt dann < 20 % der Sonnenscheibe, ≈ 540 × mittlere Blatttiefe).
- Gleichzeitiger Schatten mehrerer Anlagen zählt einmal (je Zelle der letzte
  gezählte Schritt). Ausgabe h/Jahr und längster Tag (min/Tag); Umschalten
  ohne neue Rechnung.
- Grobeingrenzung je Schritt und Anlage: Rechteck entlang der Schattenachse aus
  dem Geländebereich der Anlage und dem lokalen Min/Max (Fenster ±(R + Zelle));
  nur dessen Zellen werden exakt geprüft.
- Raster 25 m bis 6 Anlagen, sonst 50 m (Laufzeit ∝ Anlagen/Zelle²). Rechnung
  in Teilen (alle 2 000 Zeitschritte `tick`), neuere Aufträge brechen ab.
- Isolinien 10/30/60 h bzw. 30 min/Tag. Farbskala betont den Bereich um die Richtwerte (Lärm 35–45 dB(A), fein in 2–3-dB-Stufen; Schatten 30 h/Jahr bzw. 30 min/Tag); nahe den Anlagen nur blass grau. Schatten immer im 25-m-Raster.

## Laufzeiten (Node, ein Kern; im Browser ähnlich)

| Fall | Zeit |
|---|---|
| Lärm, 20 Anlagen, 14 × 14 km Feld (314 000 Zellen à 25 m) | ≈ 0,2 s |
| … mit Geländeabschirmung | ≈ 0,65 s |
| Sonnentabelle (einmal je Gebiet) | ≈ 40 ms |
| Schatten, 20 Anlagen, hügelig, 50 m | ≈ 0,9 s (25 m: ≈ 2,3 s) |
| Browser, Parndorf, 9 Anlagen: Lärm / Schatten (50 m) | 0,14 s / 0,6 s |

## Grenzen

- Nur eigene Anlagen, keine Bestandsanlagen (Vorbelastung), kein Hintergrund.
- Einzahl-Näherung statt Oktavbändern, keine Meteorologie, keine Bodendämpfung,
  Abschirmung nur durch Gelände (kein Wald, keine Gebäude), Gelände 100 m.
- Schatten ohne Bewölkung, Windrichtung, Betriebszeiten und ohne Sichtprüfung
  (Gelände zwischen Rotor und Zelle wird nicht geprüft); Empfänger ist jede
  Zelle, nicht ein Fenster. Sonnenstand für die Gebietsmitte (bei 20 km Gebiet
  ≈ 0,1° Fehler).
- Keine Wirkung auf Platzierung und Optimierer.

## Code

| Datei | Inhalt |
|---|---|
| `wind/impact/noise.ts` | Schallleistung, Ausbreitung, Feld, Abschirmung |
| `wind/impact/sun.ts` | NOAA-Sonnenstand, Sonnentabelle |
| `wind/impact/shadow.ts` | Schattenfeld, Punktrechnung |
| `wind/impact/contour.ts` | Isolinien (Marching Squares, verbunden) |
| `wind/impact/field.ts` | `ImpactModel`: Gitter, Cache, Farbklassen, Hintergrund-Schnittstelle |
| `wind/impact/impact.test.ts` | Handrechnung, NOAA-Referenzen, Schattengeometrie, Laufzeit |
| `worker/protocol.ts`, `labor.worker.ts` | `impact-field`, `impact-at` |
| `ui/ImpactPanel.svelte`, `NoisePanel.svelte`, `ShadowPanel.svelte`, `impactLayer.ts` | Reiter und Kartenebene |
