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

## Lärmgrenzen als Nebenbedingung

„Regeln → Lärmgrenzen (Optimierer)“: höchster Pegel an **Siedlung** und an
**Häusern im Grünen**, je an/aus (Vorgabe aus; Vorschlagswerte 40 bzw.
45 dB(A); Feld `laermGrenze` im Szenario und Teilen-Link, fehlt = aus).

Gerechnet wie im Reiter „Lärm“ (`impact/limit.ts`, Formeln aus `noise.ts`):
Interimsverfahren, Schallleistung beim Wind der Lärm-Einstellungen,
Empfänger 5 m über Grund auf den Quellzellen Siedlung/HiG (Bits wie in der
Quellen-Ansicht, mit den Edits des Flächenlabors), Geländeabschirmung, wenn
im Lärm-Reiter an (Umweg über die höchste Geländekante auf dem
100-m-Knotengitter, bilinear auf die 25-m-Zellen wie `noiseField`), Bestand
mit Ersatzwerten, wenn dort eingerechnet. Reichweite wie im Feld (eigene
Anlagen 10 km, Bestand 5 km); berücksichtigt werden Empfänger im Feldgitter
(Arbeitsgebiet + 2 km) bis 10 km um die gewählten Flächen.

Rechnung: Je Anlage wird ihr Beitrag (Energie) an allen Empfängerzellen in
Reichweite einmal als dünnes Feld berechnet (Empfänger in 1-km-Eimern) und
in einer Summe je Empfänger inkrementell addiert/abgezogen; ein Zähler hält
die Zahl der Empfänger über der Grenze. Hinzufügen, Verschieben und Springen
im Optimierer werden verworfen, sobald der Zähler > 0 ist. Den Umweg je
Knoten merkt sich das Modell je auf 100 m gerundeter Anlagenposition; die
Schlussprüfung rechnet die Abschirmung von der genauen Position (deckt sich
mit dem Lärm-Reiter) und entfernt notfalls die Anlage mit dem größten Anteil
an Überschreitungen. Mit Gelände kann das Ergebnis daher knapp unter der
Grenze liegen.

Wo fixierte Anlagen oder der Bestand eine Grenze schon allein überschreiten,
gilt dort deren Pegel + 0,1 dB als Grenze (die fixierten Anlagen bleiben
stehen, der Optimierer macht es nicht lauter).

Anzeige: „Ergebnis → Summe“ zeigt den höchsten Pegel je Kategorie (immer,
wenn es Quellzellen gibt), mit Grenze und „bindet“ (Höchstpegel ≤ 0,5 dB
unter der Grenze) bzw. „überschritten“ (z. B. nach Setzen von Hand); das
Protokoll des Optimierers nennt die bindende Grenze.

Laufzeit (Test `noiselimit.test.ts`, kompakte Fläche, Dorf 500 m daneben,
Budget 1,5 s): ohne Gelände 1,6 s, mit Gelände 1,7 s (Optimierer hält das
Budget bis auf die Schlussprüfung). Im Browser (Parndorf, 64 km², Budget
8 s): 10,9 s mit Grenzen gegen 11,0 s ohne; im Abkühlen 3.287 statt 4.175
Schritte. Ergebnis dort: 18 statt 19 Anlagen, Siedlung 40,0 statt
41,1 dB(A), Überschuss 12,8 statt 13,9.

## Varianten

Jeder fertige Optimierungslauf (auch „nur Startbelegung“ und „weiter
abkühlen“) wird als Variante gespeichert (A, B, C …; Name in der Tabelle
anklickbar und änderbar, ✕ löscht). „＋ aktuelle Belegung speichern“
speichert die Handbelegung (doppelte Belegungen werden erkannt). Reiter
„Varianten“ (rechte Leiste, breiter; am Handy im Reiter „Ergebnis“):
Vergleichstabelle mit Anzahl, Jahresertrag netto, Überschuss (Kostendeckung),
Nachlaufverlust, höchstem Lärm an Siedlung/HiG und den Einstellungen in
Kurzform (Verfahren, Abstandsform, Mindestertrag, Randabstand, Lärmgrenzen,
Überlagerung, Zonen, Rechenzeit). Klick auf eine Zeile lädt die Variante auf
die Karte (ein Schritt in ⌘Z); ein „*“ zeigt, dass die aktive Variante
seither von Hand geändert wurde. Die Kennzahlen gelten für die Einstellungen
beim Speichern.

„Optimieren liefert die besten 3 verschiedenen Lösungen“: Der Lauf merkt sich
die besten Startbelegungen; nach dem Abkühlen der besten (60 % der Restzeit)
werden die besten, die sich deutlich unterscheiden (höchstens 60 % der
freien Anlagen mit einem Gegenstück näher als 1 D), in der restlichen Zeit
kurz abgekühlt und als weitere Varianten („Alternative 2/3“) gespeichert.
Sie sind höchstens so gut wie die beste.

Speichern: Varianten stehen im Szenario (JSON, Felder `variants`,
`activeVariant`). Der Teilen-Link enthält alle Varianten (Name, Herkunft,
Anlagen, Kurzform; Kennzahlen rechnet das Labor beim Öffnen neu), solange
zusammen höchstens 500 Anlagen; sonst nur die aktive. Ältere Links und
Dateien ohne Varianten öffnen wie bisher.

## Frei setzen innerhalb der Abstände

„Platzieren → Abstände beim Setzen erzwingen“ (Vorgabe an = wie bisher;
Feld `enforceSpacing`, fehlt = an). Aus: Setzen und Ziehen von Hand auch an
unzulässigen Stellen – näher an Quellen oder Ausschlüssen (außerhalb der
Potenzialfläche), am Flächenrand, in gesperrten Flächen, mit zu wenig Wind
oder näher an anderen Anlagen als die Abstandsform verlangt. Solche Anlagen
werden orange umrandet (rot bleibt für unzulässige Anlagen bei erzwungenen
Abständen). Maus darüber bzw. Auswahl zeigt jede Unterschreitung mit Zahlen,
z. B. „Siedlung (Wohnbauland): 79 m statt 1 200 m (1 121 m zu nah)“ oder
„Anlage 2: 410 m statt 690 m (280 m zu nah)“. Die Quellabstände rechnet
`AreaModel.sourceShortfall` mit den Einstellungen der letzten
Flächenrechnung (Kreisregel auf Zellmitten wie in `compute`, Siedlung mit
Länderregel; eigene Ausschlüsse mit Puffer; feste Ausschlusskriterien am
Punkt).

Der Optimierer hält immer alle Abstände ein. Fixierte (von Hand gesetzte)
Anlagen lässt er stehen, auch wenn sie unzulässig sind, und hält zu ihnen
Abstand; gelöste unzulässige Anlagen verwirft er.

## Muster setzen (ohne Optimierung)

„Platzieren → Muster setzen“ legt ein regelmäßiges Raster als bewusst
gewähltes Ergebnis, ohne Optimierung (`WindModel.pattern`). Einstellungen
unter „Muster“ (Feld `muster` im Szenario/Link):

- Reihenabstand **längs** zum Wind und Abstand **quer** in der Reihe, in D
  oder m; Vorgabe aus der Abstandsregel (Windrose: d(Hauptrichtung) bzw.
  d(Hauptrichtung + 90°), z. B. 4,9 × 2,1 D; Ellipse: max./min.),
  „aus der Abstandsregel“ setzt zurück.
- Ausrichtung nach der Windrose (Hauptrichtung) oder ein Winkel.
- versetzte Reihen (Vorgabe an).

Gefüllt werden alle zulässigen Stellen (Fläche, Randabstand, Zonen-Zuschnitt,
Suchflächen, Windschwelle, Abstandsregel zu fixierten Anlagen und Bestand,
Lärmgrenzen falls an). Der Ursprung wird in 10 × 10 Schritten über eine
Rasterzelle verschoben; genommen wird die Lage mit den meisten Anlagen (dann
der höchsten Windsumme). Mit Lärmgrenzen werden die 5 besten Lagen ganz
geprüft, Punkte mit dem schwächsten Wind fallen zuerst weg. Ist das Raster
enger als die Abstandsregel, fallen einzelne Punkte weg (die Regel gilt
immer). Fixierte Anlagen bleiben, freie werden ersetzt; das Ergebnis wird als
Variante (▦) gespeichert und steht in der Vergleichstabelle neben den
Optimierer-Varianten. „Optimierer → weiter abkühlen“ verbessert ein Muster
bei Bedarf weiter.

Die Knöpfe sind jetzt „Selbst setzen“ · „Muster setzen“ · „Optimieren“;
Verfahren, Rechenzeit, „nur Startbelegung“ und „weiter abkühlen“ stehen im
Klappteil „Optimierer“.

Testformen (Vorgabe aus der Regel, versetzt): kompakt 25 Anlagen, Überschuss
7,8 (Optimierer 24 Anl., 8,6), Streifen O-W 14 (5,2; Optimierer 19, 7,2),
Streifen N-S 14 (4,2; 18, 7,5), kleine Flächen 12 (−1,3; 14, 2,4). Laufzeit
70–380 ms; Parndorf 64 km² im Browser ≈ 2 s.
