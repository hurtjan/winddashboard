# Windradlabor: Optimierer

Stand 12/2026. Code: `src/lib/labor/wind/windmodel.ts` (läuft im Web Worker),
Bedienung in `ui/WindStage.svelte`.

## Ziel: rein wirtschaftlich, keine feste Regel

Der Optimierer maximiert ein Ziel; in der Oberfläche ist das immer die
Kostendeckung als **Überschuss** (Ertragswert Σ Netto / (Mindestertrag ·
Nennleistung) minus Kosten n + Fixkosten · Parks, in Anlagen-Äquivalenten).
Intern gibt es noch `ertrag` (Σ Netto), `anzahl` (n, dann Netto) und die
Kostendeckung als Quote.

Bis 12/2026 galt zusätzlich ein **Mindest-Grenzertrag** (`minMarginal`,
Vorgabe 80 %): eine Anlage durfte nur dazukommen, wenn sie nach Abzug der
Verluste, die sie den anderen zufügt, mindestens 80 % ihres freien Ertrags
brachte, und am Ende wurden Anlagen darunter entfernt. Das traf fast nur
Anlagen im Inneren einer Fläche (sie stehen im Nachlauf mehrerer Nachbarn
und werfen selbst Nachlauf): Ergebnis „alle Windräder am Rand“ und 13–18 %
weniger Überschuss. Die Regel ist entfernt (Oberfläche, Zustand, Link; alte
Links und Szenarien mit dem Feld werden ohne Fehler geöffnet, das Feld wirkt
nicht mehr).

Stattdessen:

- Hinzufügen (gierige Füllung, Raster je Fläche, Lücken füllen, Abkühlen)
  prüft nur noch Abstände, Lärmgrenzen (falls an) und das Ziel. Die erste
  Anlage einer neuen Fläche/eines neuen Parks trägt dessen Fixkosten allein;
  solche Gruppen werden als Ganzes geprüft (`dropBadParks`, Flächenprüfung
  in `areaLattices`).
- Abschluss (`prune`): solange es eine freie Anlage gibt, deren Wegfall das
  Ziel **erhöht**, wird die mit dem größten Gewinn entfernt. Beim Überschuss
  heißt das: eine Anlage bleibt, solange ihr Grenzertrag (eigenes Netto minus
  der Verlust bei den anderen) über ihren Kosten liegt (≈ Mindestertrag
  2.050 h · 7,2 MW, bei 3.000 h freiem Ertrag also ≈ 68 % Grenzertrag statt
  fester 80 %). Bei `ertrag`/`anzahl` entfernt `prune` praktisch nie etwas.
- Der Grenzertrag je Anlage (`marginalShares`) bleibt als Kennzahl für Tests.

### Nachlauf-Überlagerung: quadratisch als Vorgabe

Mehrere Nachläufe werden jetzt als **Quadratsumme** überlagert
(δ = √Σ δᵢ², wie PyWake `SquaredSum`, Katic et al. 1986); linear
(δ = Σ δᵢ, gekappt bei 1, PyWake `LinearSum`) ist als Option unter „Regeln →
Überlagerung“ wählbar. Linear überschätzt bei vielen überlappenden
Nachläufen den Verlust im Inneren eines Parks und verstärkt damit die
Randlastigkeit. Links speichern nur Abweichungen von der Vorgabe: ältere
Links ohne das Feld rechnen jetzt quadratisch.

### Kennzahlen vorher/nachher (Testformen, 3 s, Startwerte 1 und 2)

`testshapes.ts` (11 × 11 km, Weibull A 7,8 m/s, k 2,0, Rose mit Hauptwind
aus West, Ökonomie „mittel“). Rand = Anteil der Anlagen näher als 1 D
(175 m) am Flächenrand.

| Fläche | vorher (80 %, linear) | nachher, linear | nachher, quadratisch |
|---|---|---|---|
| kompakt 10 km² | 17/18 Anl., Rand 76/78 %, Überschuss 6,53/6,87 | 24/24, 67/58 %, 8,03/7,75 | 24/24, 63/58 %, 8,62/8,63 |
| Streifen O-W 700 m | 14/16, 64/100 %, 4,93/6,10 | 18/18, 89/100 %, 6,53/6,41 | 19/19, 100/84 %, 7,21/7,02 |
| Streifen N-S 700 m | 17/17, 47 %, 7,04 | 17/17, 47 %, 7,04 | 18/17, 61/47 %, 7,48/7,31 |
| 5 kleine Flächen | 14/14, 100 %, 2,30/2,44 | 14/14, 100 %, 2,37/2,27 | 14/14, 100/93 %, 2,41/2,22 |

(In einem 700-m-Streifen liegt jede Anlage näher als 1 D am Rand; dort
zählt nur die Zahl.) Der Überschuss steigt auf der kompakten Fläche um rund
20 %, im Ost-West-Streifen um 10–30 %.

## Mindestabstand zum Flächenrand

„Regeln → Mindestabstand zum Flächenrand“ (m, Vorgabe 0 = aus,
`edgeMarginM`): Standorte nur, wo der Turm mindestens so weit von der Kante
der gewählten (ggf. auf gewidmete Zonen zugeschnittenen) Fläche entfernt
ist. Gemessen auf dem 25-m-Raster mit dem Distanzfeld der Auswahl (Zellmitte
bis Kante der nächsten Zelle außerhalb). Wirkt in `siteReason`, also für die
Kandidaten des Optimierers und – als Fangregel – beim Setzen und Ziehen von
Hand (Grund „zu nah am Flächenrand“; mit „Abstände beim Setzen erzwingen“
rastet die Anlage dort nicht ein). Der Randstreifen wird auf der Karte blass
gezeichnet. Teilen-Link: Feld `edgeMarginM` (fehlt = 0).
