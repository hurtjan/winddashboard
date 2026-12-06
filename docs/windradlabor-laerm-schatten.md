# Windradlabor: Reiter „Lärm“ und „Schatten“

Stand 05.12.2026. Reine **Visualisierung als Feld**: Für die eigenen Windräder
(optional mit Bestand) wird je Zelle im Browser (Web Worker) gerechnet und als Farbfeld mit Isolinien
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
- Handy (Finger): Antippen der Karte im Reiter Lärm/Schatten zeigt den Wert
  (Fenster über dem Finger, bleibt bis zum nächsten Tippen oder Verschieben der
  Karte); es wird nichts gesetzt (Event `impacttap` aus `WindStage.tap`). Die
  Leiste Setzen/Auswählen/… ist in diesen Reitern ausgeblendet; eine eigene
  Anlage antippen wählt sie weiter aus (langes Drücken zieht sie).
- Schatten **zweistufig**: Ist die letzte 25-m-Rechnung länger als 1,5 s (oder
  noch unbekannt und der Zeiger grob, also Handy), zeigt der Reiter zuerst das
  50-m-Raster (`coarse`, ≈ 2,4× schneller) und rechnet danach 25 m nach
  (Status „Grob (50 m) gezeigt, verfeinere auf 25 m“). Liegt 25 m schon vor,
  wird sofort das feine Ergebnis geliefert. Rechnung im Worker, die Seite
  bleibt bedienbar.
- Einstellungen stehen in `WindSettings.noise` / `.shadow`, werden mit dem
  Szenario gespeichert und im Teilen-Link mitgegeben (fehlen sie, gelten die
  Vorgaben; ältere Links bleiben gültig).

## Lärm (`wind/impact/noise.ts`)

Verfahren wie in Schallprognosen für Windenergieanlagen: **Interimsverfahren**
(NALS/DIN „Dokumentation zur Schallausbreitung – Interimsverfahren zur Prognose
der Geräuschimmissionen von Windkraftanlagen“, Fassung 2015-05.1; verbindlich
über die LAI-Hinweise zum Schallimmissionsschutz bei WKA, Stand 30.06.2016).
Das ist DIN ISO 9613-2, erweitert auf hohe Quellen:

```
L_j = L_WA + ΔL_j − A_div − A_atm,j − A_gr − A_bar,j        Oktaven 63 Hz … 4 kHz
A_div   = 20·lg(d/1 m) + 11                 (Punktquelle, ungerichtet, D_c = 0)
A_atm,j = α_j·d/1000                         α_j bei 10 °C / 70 % r. F. (ISO 9613-2 Tab. 2)
A_gr    = −3 dB                              (frequenz-, boden- und abstandsunabhängig)
C_met   = 0,  A_misc = 0,  A_bar = 0 (Vorgabe, keine Abschirmung)
L       = 10·lg Σ_j 10^(L_j/10), energetisch über alle Anlagen
```

| Oktave (Hz) | 63 | 125 | 250 | 500 | 1000 | 2000 | 4000 |
|---|---|---|---|---|---|---|---|
| ΔL_j (dB), LAI-Referenzspektrum | −20,3 | −11,9 | −7,7 | −5,5 | −6,0 | −8,0 | −12,0 |
| α_j (dB/km), ISO 9613-2 Tab. 2 | 0,1 | 0,4 | 1,0 | 1,9 | 3,7 | 9,7 | 32,8 |

- **Spektrum**: Ein öffentliches Oktavspektrum der V172 war nicht zu finden;
  verwendet wird das Referenzspektrum der LAI-Hinweise Nr. 6 (Mittel aus 56
  Anlagen 250 kW – 2 MW, WINDFARMperception 2008; Summe ≈ 0 dB). Die
  LUBW-Arbeitshilfe (2018) und Prognosen (z. B. „Referenzspektrum LAI“ für
  Vorbelastung) verwenden es genauso.
- **Empfänger 5 m über Grund** (Aufpunkt „1. Obergeschoss“, in Prognosen nach
  dem Interimsverfahren üblich; z. B. Schallgutachten Fürstenberg 2023:
  „Aufpunkthöhe von 5 Metern … entspricht in der Regel der Höhe der ersten
  Etage“). Bisher 4 m (Unterschied < 0,01 dB).
- **Nabe** 150 m über dem Fuß, d = 3D-Abstand Nabe → Empfänger; Anlagen weiter
  als 10 km zählen nicht. Im Feld wird das Spektrum nach Luftdämpfung
  (`spectralFactor(d)`) als Tabelle in 1-m-Schritten gerechnet (schneller als
  vorher mit einer Zahl).
- **Österreich**: Teilgutachten Lärmschutz der NÖ-Landesregierung zu
  Windparks nennen ÖNORM ISO 9613-2 (2008) als Rechenverfahren; ob und wie
  dort der Interimsansatz bzw. die ÖAL-Richtlinie 28 angewandt wird, war
  online nicht im Wortlaut zu prüfen (PDFs nicht abrufbar). Das Labor
  rechnet deshalb nach der deutschen Festlegung.
- Schallleistung V172-7.2 MW, Mode PO7200, Sägezahn-Hinterkante (IEC 61400-11
  ed. 3), Wind in Nabenhöhe: 3–4 m/s 97,6 · 5 97,7 · 6 99,5 · 7 102,2 · 8 105,0 ·
  9 107,1 · ≥ 10 m/s 107,8 dB(A). Quelle: öffentlich aufgelegte
  UVP-Vorhabensbeschreibung „Windpark Königswiesen – St. Georgen am Walde“,
  Tab. 13 (Angabe Vestas). Vorgabe Volllast 107,8 dB(A), **ohne Zuschlag** (der
  Schalter „Sicherheitszuschlag +2 dB“ ist seit 12/2026 entfernt; alte
  Teilen-Links mit `zuschlag` ignorieren das Feld).

**Handrechnung** (Test `impact.test.ts`, eine Anlage, L_WA 107,8 dB(A), Δh = 145 m):

| Abstand horizontal | d (m) | A_div (dB) | L_j 63 … 4000 Hz (dB) | L neu | L bisher (α = 0,002 dB/m, kein Boden, 4 m) |
|---|---|---|---|---|---|
| 500 m | 520,60 | 65,33 | 25,1 · 33,4 · 37,3 · 39,0 · 37,5 · 32,4 · 16,4 | **43,65** | 41,42 (+2,2 dB) |
| 1000 m | 1010,46 | 71,09 | 19,3 · 27,4 · 31,0 · 32,3 · 30,0 · 21,9 · −5,4 | **36,76** | 34,69 (+2,1 dB) |

Die +3 dB der Bodendämpfung werden zum Teil von der stärkeren Luftdämpfung der
1–4-kHz-Oktaven aufgezehrt.

- **Bestand einrechnen** (Schalter, Vorgabe **aus** seit 12/2026 – neue
  Windräder sollen typisch dort stehen, wo noch keine sind; ältere Teilen-Links
  mit ausdrücklich gesetztem Wert behalten ihn, Links ohne Lärmeinstellungen
  bekommen die neue Vorgabe): die Bestandsanlagen aus OSM (grau auf der Karte), genau die, die
  auch für Abstand und Nachlauf gelten – „Bestandsanlagen berücksichtigen“ aus
  ⇒ keine, einzeln ignorierte (rot umrandet) ⇒ nicht dabei. Typ unbekannt,
  daher Ersatzwerte `EXISTING`: **L_WA 104 dB(A), Nabe 100 m** (Rotor 90 m
  für den Schatten). Begründung: Der Bestand im Osten Österreichs stammt
  überwiegend aus 2003–2016 (2–3 MW, z. B. E-70/E-82, V80/V90, SWT-2.3) mit
  Naben 80–138 m und L_WA bei Nennleistung etwa 102–105 dB(A); 104 dB(A) ist
  das obere Mittel (ohne Zuschlag, ohne Abhängigkeit vom Wind-Regler).
  Herstellerwerte wurden nicht je Anlage geprüft. Unter der Maus: Gesamtpegel,
  eigene und Bestand getrennt, Beiträge je eigener Anlage. Gerechnet wird jede
  Bestandsanlage nur bis **5 km** (`EX_NOISE_DMAX`; eine Anlage liefert dort
  ≈ 13 dB(A), zehn zusammen ≈ 23 dB(A) – unter der untersten Farbklasse
  28 dB(A)); eigene Anlagen weiter bis 10 km. Geladen werden ohnehin nur
  Bestandsanlagen bis ≈ 3 km um das Gebiet.
- Anzeige **Zuwachs durch eigene Windräder** (nur mit „Bestand einrechnen“;
  ohne Bestand in Reichweite sind Schalter und Auswahl ausgegraut mit
  Hinweis):
  `ΔL = L(eigene + Bestand) − L(Bestand) = 10·lg(1 + 10^((L_eigene − L_Bestand)/10))`
  je Zelle, nur wo der Gesamtpegel ≥ 28 dB(A) ist (darunter durchsichtig);
  ohne Bestandsbeitrag gekappt auf 60 dB. Farbklassen 0,5 / 1 / 3 / 6 /
  ≥ 10 dB, Isolinien +1 und +3 dB (+3 dB = doppelte Schallenergie, ≥ 10 dB =
  Bestand dort kaum mehr hörbar). Unter der Maus: Zuwachs, Gesamtpegel,
  eigene und Bestand getrennt. Rechnung: zwei Felder (eigene, Bestand) statt
  einem, gleiche Kosten. Steht `anzeige: 'zuwachs'` ohne Bestand im Link,
  wird der Pegel mit Hinweis gezeigt.
- Schalter **Geländeabschirmung** (Vorgabe **an** seit 12/2026; Gutachten nach dem
  Interimsverfahren rechnen ohne Abschirmung – zum Vergleich abschalten, so
  steht es auch im Reiter; Links ohne den Wert bekommen die Vorgabe): je Anlage auf einem 100-m-Gitter bis 6 km der
  Umweg `z` über die höchste Geländekante (Abtastung 100 m), je Oktave
  `D_z,j = 10·lg(3 + 20·z·f_j/340)` ≤ 20 dB (ISO 9613-2 Gl. 14, C₃ = 1,
  K_met = 1) und nach ISO 9613-2 `A_bar = D_z − A_gr`, also hinter einer Kante
  `A_gr + A_bar = D_z` (die −3 dB entfallen). Auf 25 m werden Anteil der
  abgeschirmten Ecken und deren mittlerer Umweg bilinear verfeinert (weicher
  Übergang an der Sichtgrenze).
- Isolinien 35/40/45 dB(A); Farbklassen fein um 35–45 dB(A). Darstellung siehe
  Abschnitt „Darstellung“.
- **Hintergrund und „Wie viel lauter“** (Auswahl „Anzeige“; brauchen
  `hintergrund_l95.tif`, `wind/impact/background.ts`): L95 nachts (22–06 Uhr)
  aus Straßenverkehr und Windgeräusch, uint8 × 0,25 dB(A), 0 = keine Daten,
  gleiches 25-m-Gitter wie `flaechenlabor.tif`, je ein Band für 6 / 8 / 10 m/s
  in Nabenhöhe. Gelesen wird nur das Fenster des Gebiets samt Rand per Range
  (im Worker, je Band einmal). **Bandwahl** über „Wind in Nabenhöhe“: das
  nächstgelegene Band (≤ 7 → v06, 8 und 9 → v08, ≥ 10 → v10; bei Gleichstand
  das niedrigere = leiserer Hintergrund, vorsichtiger).
  - *Hintergrund ohne Windräder*: L95 in der Farbskala des Pegels (ab 45 dB(A)
    dunkelstes Blau statt „nahe Anlage“-Grau), Isolinien 35/40/45.
  - *Wie viel lauter*: `ΔL = 10·lg(10^(L_WEA/10) + 10^(L95/10)) − L95` (Funktion
    `zusatz`), eigene neutrale Skala (sand → braun, 0,25 / 1 / 3 / 6 / ≥ 10 dB),
    Isolinien +1, +3, +10 dB; ohne Hintergrunddaten oder außerhalb der Reichweite
    der Windräder durchsichtig. Mit „Bestand einrechnen“ zählt L_WEA mit Bestand.
  - Unter der Maus: „Windräder X dB · Hintergrund Y dB · +Z dB“.
  - Fehlt die Datei (JSON nicht erreichbar), sind beide Einträge ausgegraut mit
    Hinweis; steht die Anzeige trotzdem im Link, wird der Pegel mit Hinweis gezeigt.
  - Quellenhinweis im Panel aus der JSON (`quelle`: Verkehr an der strategischen
    Lärmkarte 2022, Datenquelle www.laerminfo.at, CC BY 4.0; Windgeräusch an
    UVP-Schallgutachten kalibriert; Straßennetz OpenStreetMap, ODbL) plus
    „Modellkarte, kalibriert, Unsicherheit ±3–4 dB“. Weitergabe: nur Labor.
- Wert unter der Maus wird exakt am Punkt gerechnet (Abschirmung ohne
  Verfeinerung), kann daher von der Farbe der Zelle um Zehntel abweichen.

## Schatten (`wind/impact/sun.ts`, `shadow.ts`)

- Sonnenstand nach den NOAA-Formeln (Meeus, mit NOAA-Refraktion) für den
  Gebietsmittelpunkt, laufendes Jahr, 5-min-Schritte (UTC), nur Sonnenhöhe ≥ 3°
  (≈ 50 000 Schritte, einmal je Gebiet). Azimut um die Meridiankonvergenz des
  Lambert-Gitters gedreht.
- **Geprüft** gegen Primärquellen (Test): NREL-SPA-Beispiel (Reda & Andreas,
  NREL/TP-560-34302, Tab. A5.1; Werte wie in pvlib-python `tests/test_spa.py`):
  Zenit 50,11162° / Azimut 194,340241° / Deklination −9,31434° /
  Zeitgleichung 14,64 min – NOAA weicht 0,003° / 0,002° / 0,0015° / 0,007 min
  ab. USNO Astronomical Applications API (`celnav`, `seasons`) für 48° N 16° O,
  2026 (Sonnenwenden, Tagundnachtgleiche, Extremwerte der Zeitgleichung):
  Deklination ≤ 0,0021°, Höhe ≤ 0,004°, Azimut ≤ 0,013°, Zeitgleichung
  ≤ 0,05 min. Die früher aus dem Gedächtnis eingetragenen Werte lagen
  innerhalb ihrer Toleranzen, die Toleranzen sind jetzt enger (0,01° bzw.
  0,02° / 0,003° / 0,1 min).
- Worst Case („astronomisch möglich“): Sonne immer da, Rotor dreht immer und
  steht senkrecht zur Sonne (Scheibe R = 86 m). Eine Zelle (Gelände + 2 m) ist
  beschattet, wenn der Strahl Zelle → Sonne im Abstand < R an der Nabe vorbei
  geht, die Anlage horizontal höchstens **2 km** entfernt ist und **das Gelände
  den Strahl zwischen Zelle und Rotor nicht verdeckt**.
- **Sichtprüfung**: Strahl alle 100 m (Auflösung von `H`) bis eine Zelle vor
  dem Rotor gegen das Gelände der Zellen (bilinear aus `H`) geprüft; nur bis
  der Strahl über dem höchsten Gelände im Umkreis der Anlage liegt (liegt die
  Zelle selbst darüber: gar nicht). Je 400 m wird erst gegen das
  Geländemaximum im Fenster ±200 m geprüft und nur bei Bedarf einzeln – gleiches
  Ergebnis, ~4× weniger Abfragen.
- Reichweite 2 km beibehalten (wie bisher): Faustregel, ab der das Blatt
  < 20 % der Sonnenscheibe deckt (≈ 540 × mittlere Blatttiefe; für Blätter
  großer Anlagen ≈ 2 km). Darüber gilt der Schatten als nicht wahrnehmbar;
  die Blatttiefe der V172 ist nicht öffentlich belegt.
- **Bestand einrechnen** (Schalter, Vorgabe aus – Laufzeit wächst mit der
  Zahl der Anlagen, und der Bestand ist meist schon über Abschaltautomatiken
  geregelt): gleiche Auswahl wie beim Lärm, Nabe 100 m, Rotor 90 m (R = 45 m).
  Unter der Maus: gesamt, eigene und Bestand getrennt (je h/Jahr,
  gleichzeitiger Schatten einmal).
- **Reichweite des Bestands** (Beschleunigung): Der Bestand zählt nur dort,
  wo auch die eigenen Windräder Schatten werfen können – nur dort ist die
  Gesamtbelastung eine Frage des neuen Projekts. Diese Zellen bestimmt eine
  Grobrechnung der eigenen Anlagen (`ownFootprint`: 100-m-Raster, Rotor und
  Reichweite um 100 m vergrößert, Gelände = Minimum je Grobzelle, ohne
  Sichtprüfung, danach um eine Grobzelle erweitert; ≈ 0,1 s). Vorab zählen
  nur Bestandsanlagen bis 4 km (2 × 2 km) um eine eigene Anlage; davon
  entfallen die, deren 2-km-Umkreis keine solche Zelle erreicht (z. B. weit
  südlich, wohin die eigenen keinen Schatten werfen). Außerhalb dieser Zellen
  zeigt die Karte nur die eigenen Anlagen (dort ohnehin 0). Parndorf: statt
  167 werden 98 Bestandsanlagen gerechnet, und nur im Schattenbereich der
  eigenen.
- Gleichzeitiger Schatten mehrerer Anlagen zählt einmal (je Zelle der letzte
  gezählte Schritt). Ausgabe h/Jahr und längster Tag (min/Tag); Umschalten
  ohne neue Rechnung.
- Grobeingrenzung je Schritt und Anlage: Rechteck entlang der Schattenachse aus
  dem Geländebereich der Anlage und dem lokalen Min/Max (Fenster ±(R + Zelle));
  nur dessen Zellen werden exakt geprüft. Rechnung in Teilen (alle 2 000
  Zeitschritte `tick`), neuere Aufträge brechen ab.
- Isolinien 10/30/60 h bzw. 30 min/Tag. Farbskala betont den Bereich um die
  Orientierungswerte; nahe den Anlagen nur blass grau. Schatten im 25-m-Raster
  (am Handy zuerst 50 m).

## Siedlung und Häuser im Grünen

Quellen aus `flaechenlabor.tif` (Band `quellen`, Bit `siedlung` = Wohnbauland
und `hig` = Häuser im Grünen, mit den Edits des Flächenlabors; Siedlung hat
Vorrang). Im Reiter Lärm bzw. Schatten:

- **Umrisse zeigen** (Vorgabe an): Siedlung grau umrandet und leicht gefüllt,
  HiG dunkel, über dem Feld und unter den Isolinien (`ui/rxLayer.ts`, Worker
  `rx-outlines`).
- **Ansicht** „ganzes Feld“ oder „nur Siedlung/HiG“: Das Feld wird nur auf den
  Quellzellen gefärbt (gleiche Farbklassen), Isolinien bleiben.
- **Kennzahlen** (`wind/impact/receptors.ts`): Jede Quellzelle markiert die
  Feldzelle, in der ihr Mittelpunkt liegt (Labor-Gitter und Feldgitter sind
  um eine halbe Zelle versetzt, also ≤ 12,5 m; beim groben Schatten (50 m)
  fallen bis zu vier Quellzellen in eine Feldzelle). Zusammenhängende Zellen
  gleicher Art (8er-Nachbarschaft) bilden eine Siedlungsfläche bzw. einen
  HiG-Cluster. Lärm: Siedlungsfläche (ha) mit Pegel ≥ 35/40/45 dB(A) und Zahl
  der HiG-Cluster, deren höchster Pegel ≥ der Schwelle ist (bei „Zuwachs“:
  +1/+3 dB). Schatten: dasselbe für ≥ 30 h/Jahr und ≥ 30 min/Tag (beide,
  unabhängig von der Anzeige). Dazu die Liste der am stärksten betroffenen
  Flächen (höchster Wert je Fläche, höchstens 10, Klick zoomt hin). Gezählt
  wird im ganzen Feld (Gebiet + 2 km).
- Der Wert unter der Maus bzw. beim Antippen nennt die Quellart („Siedlung“,
  „Haus im Grünen“).
- Ansicht und Umrisse stehen in `noise`/`shadow` (`ansicht`, `umrisse`) und im
  Teilen-Link; fehlen sie, gelten die Vorgaben.

## Darstellung

- **Neutrale Farben ohne Wertung** (keine Ampel- oder Rottöne, `field.ts`):
  Lärm einfarbig hell → dunkel (hell blaugrau → türkis → tiefblau, Stil
  cividis/viridis), Zuwachs in derselben Reihe, Schatten eigener Farbton
  (hell- → dunkelviolett). Fein abgestuft um 35–45 dB(A) bzw. 30 h und
  30 min, nahe den Anlagen blass grau. Legende sachlich: „hörbar bei Stille“,
  „Bereich typischer Richtwerte“, „ab Orientierungswert 30 h“, „nahe Anlage“.
  Legende und Karte kommen aus denselben Klassen.
- **Isolinien** alle mit weißem Halo und Beschriftung; die Grenzlinie
  (`strong`) am kräftigsten und gestrichelt: „40 dB(A) – typischer
  Nacht-Richtwert“, „30 h/Jahr – Orientierungswert (astronomisch)“ bzw.
  „30 min/Tag – Orientierungswert (astronomisch)“. Beim Zuwachs gibt es keine
  Grenzlinie.

## Laufzeiten

| Fall | vorher | jetzt |
|---|---|---|
| Node: Lärm, 20 Anlagen, 14 × 14 km (314 000 Zellen à 25 m) | 0,27 s | 0,16–0,19 s |
| … mit Geländeabschirmung | 0,52 s | 0,68–0,77 s |
| Node: Schatten, 20 Anlagen, hügelig (±150 m), 25 m | 2,3 s | 4,5 s (Sichtprüfung findet hier kaum Verdeckung; ≈ 1,9×) |
| Browser, Parndorf, 9 Anlagen: Lärm | 0,18 s | 0,07–0,2 s; mit 167 Bestandsanlagen 0,65 s → 0,29 s (Bestand bis 5 km), Zuwachs 0,35 s |
| Browser, Parndorf, 9 Anlagen: Schatten 25 m | 1,27 s | 1,64–1,7 s; mit Bestand 11 s → 5,5 s (98 statt 167 Anlagen, nur im Schattenbereich der eigenen) |
| Node, Parndorf (echte Bestandslage, Gelände ±20 m): Schatten mit Bestand | 11,1 s | 5,1 s (Kreis 2 km um die eigenen statt Grobrechnung: 5,4 s) |
| Sonnentabelle (einmal je Gebiet) | ≈ 40 ms | ≈ 40 ms |

## Grenzen

- Bestand nur mit Ersatzwerten (Typ, Nabe, Schallleistung unbekannt); kein
  Hintergrund, kein Gewerbe.
- Referenzspektrum aus kleineren Anlagen (bis 2 MW); große Anlagen haben eher
  mehr tiefe Anteile → weniger Luftdämpfung, in großer Entfernung eher etwas
  lauter als hier.
- Keine Reflexionen, keine Abschirmung durch Wald oder Gebäude, Gelände 100 m;
  Geländeabschirmung ohne K_met und ohne Mehrfachbeugung.
- Schatten ohne Bewölkung, Windrichtung, Betriebszeiten; Empfänger ist jede
  Zelle, nicht ein Fenster. Sichtprüfung nur alle 100 m und mit Gelände ohne
  Bewuchs/Gebäude. Sonnenstand für die Gebietsmitte (bei 20 km Gebiet
  ≈ 0,1° Fehler).
- Keine Wirkung auf Platzierung und Optimierer.
- Schatten mit viel Bestand bleibt teuer (Parndorf 5,5 s am Desktop): Die
  Kosten sind die beschatteten Zelle-Zeitschritte selbst (≈ 117 Mio. bei 98
  Bestandsanlagen); weniger ginge nur mit gröberem Raster oder Zeitschritt
  (erst 50 m, dann 25 m nachreichen: umgesetzt, s. o.; mit Bestand bleibt die
  Gesamtzeit gleich, das grobe Bild kommt früher).
- Handy-Messung (390 × 844, Parndorf, 9 Anlagen, ohne Bestand; Desktop-CPU,
  Chromium-CPU-Drosselung wirkt nicht auf Web Worker, daher ×4 nur
  hochgerechnet): Lärm 0,14 s (≈ 0,6 s); Schatten 1,7 s fein (≈ 7 s), grob
  nach ≈ 0,75 s (≈ 3 s), 25 m danach nach insgesamt ≈ 2,7 s (≈ 11 s).

## Quellen

- LAI: Hinweise zum Schallimmissionsschutz bei Windkraftanlagen (WKA), Stand
  30.06.2016 (Nr. 2 Interimsverfahren, 10 °C / 70 %; Nr. 6 Referenzspektrum).
- NALS/DIN: Dokumentation zur Schallausbreitung – Interimsverfahren zur Prognose
  der Geräuschimmissionen von Windkraftanlagen, Fassung 2015-05.1.
- LUBW: Arbeitshilfe zur Prüfung von Schallimmissionsprognosen für
  Windkraftanlagen, 2018 (A_gr = −3 dB, C_met = 0, Beispiel Referenzspektrum).
- LANUV NRW: Faktenpapier Schallprognose, 28.03.2018 (Wirkung +0 … +2,5 dB
  gegenüber dem alternativen Verfahren).
- DIN ISO 9613-2 (Tab. 2 Luftdämpfung, Gl. 14 D_z).
- Schallgutachten Fürstenberg (2023, uvp-verbund.de): Aufpunkthöhe 5 m,
  A_gr = −3, D_z ≤ 20 dB, C_met = 0.
- Reda & Andreas: Solar Position Algorithm, NREL/TP-560-34302 (2008), über
  pvlib-python `tests/test_spa.py`; USNO Astronomical Applications API.

## Code

| Datei | Inhalt |
|---|---|
| `wind/impact/noise.ts` | Schallleistung, Ausbreitung, Feld, Abschirmung |
| `wind/impact/sun.ts` | NOAA-Sonnenstand, Sonnentabelle |
| `wind/impact/shadow.ts` | Schattenfeld, Punktrechnung, Grobmaske `ownFootprint` |
| `wind/impact/contour.ts` | Isolinien (Marching Squares, verbunden) |
| `wind/impact/field.ts` | `ImpactModel`: Gitter, Cache, Farbklassen, Zuwachs (`gainOf`, `gainField`), Reichweite des Bestands, Hintergrund-Schnittstelle |
| `wind/impact/impact.test.ts` | Handrechnung, NOAA-Referenzen, Schattengeometrie, Laufzeit |
| `worker/protocol.ts`, `labor.worker.ts` | `impact-field`, `impact-at`, `rx-outlines` |
| `wind/impact/receptors.ts` | Siedlung/HiG auf dem Feldgitter, Flächen, Kennzahlen (Test `receptors.test.ts`) |
| `ui/ImpactPanel.svelte`, `NoisePanel.svelte`, `ShadowPanel.svelte`, `impactLayer.ts`, `rxLayer.ts` | Reiter und Kartenebenen |
| `ui/roadLayer.ts` | Straßen über dem Farbfeld (Schalter „Straßen zeigen“, Vorgabe an): zusätzliche Ebenen auf der Vektorquelle der Grundkarte (OpenMapTiles `transportation`/`transportation_name`, keine neuen Daten); Autobahn/Schnellstraße kräftig, Haupt-/Landesstraßen deutlich, tertiary dezent, jeweils mit weißem Halo und Beschriftung (`ref`, sonst Name); unter Isolinien und Windrädern. Gleiche Quelle (`openmaptiles`) im Karten- wie im Luftbildstil |
