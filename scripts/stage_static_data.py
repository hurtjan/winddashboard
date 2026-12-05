#!/usr/bin/env python3
"""Kopiert die ausgelieferten Geodaten nach static/data/.

Warum
-----
Bis September 2026 liefen diese Dateien über die Route `/data/[name]`, also über
eine Serverless-Funktion. Bei Vercel zählt jedes Byte, das eine Funktion an das
Edge-Netz schickt, auf das Origin-Transfer-Kontingent — und das waren rund 4 MB
je Seitenaufruf, zusätzlich zu den 15 MB Potenzialflächen (die inzwischen als
Vektorkacheln auf dem eigenen Tileserver liegen).

Statische Dateien liegen dagegen im Edge-Netz und erzeugen überhaupt keinen
Origin-Transfer. Der einzige Grund für die Funktion war ein Hotlink-Schutz über
den Origin-Header; der ist entfallen, weil er ohne Origin-Header ohnehin wirkungslos
war und gleichzeitig jedes CDN-Caching verhinderte. Die Daten sind offen.

Endung `.json`, nicht `.geojson`
--------------------------------
GeoJSON *ist* JSON, und MapLibre wertet den Content-Type nicht aus. Aber CDNs
leiten Content-Type und automatische Komprimierung aus der Dateiendung ab.
`.geojson` ist dort meist unbekannt — das Ergebnis wäre `application/octet-stream`
und unkomprimierte Auslieferung. Mit `.json` sind beide Punkte erledigt.

Läuft automatisch vor jedem Build (`npm run build`), siehe package.json.

Flächenlabor (optional)
-----------------------
Mit `LABOR_OUT=<abschichtung>/out` übernimmt das Skript zusätzlich die
Labordaten (flaechenlabor.tif + flaechenlabor.json, ggf. Zusatzdateien) aus
dem out/-Ordner des Produzenten: prüfen, dann kopieren. Ziel ist
static/labor-data/ (lokale Entwicklung, gitignored) oder mit
`LABOR_ZIEL=<ordner>` ein Upload-Ordner für den Tileserver. Ohne LABOR_OUT
bleibt der Labor-Teil aus; der Build läuft trotzdem, /flaechenlabor meldet
dann „Labordaten nicht verfügbar“. Siehe PIPELINE.md, Schritt 7.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import struct
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GEODATA = os.path.join(REPO, "geodata")
TARGET = os.path.join(REPO, "static/data")

# Genau die Dateien, welche die App lädt. Zwei fehlen bewusst:
#
# - possible_zones.geojson — kommt als Vektorkacheln vom Tileserver
#   (scripts/build_zone_tiles.py), weil 15 MB je Seitenaufruf zu viel waren.
# - existing_turbines.geojson — kommt ebenfalls als Vektorkacheln
#   (scripts/build_turbine_tiles.py), hier aber aus Lizenzgründen: die
#   Standorte dürfen gezeigt, der Datensatz nicht weitergegeben werden. Eine
#   Datei unter static/data/ ist eine Weitergabe, eine Kachel ist ein Bild-
#   ausschnitt. Die Lieferdatei bleibt lokal in geodata/ liegen, weil
#   build_region_stats.py, extract_possible_zones.py und
#   extract_wka_bestand_hulls.py sie brauchen.
SERVED = [
    "austria_outline.geojson",
    "exclusion_schutz.geojson",
    "exclusion_siedlung.geojson",
    "exclusion_sonstige.geojson",
    "exclusion_wind.geojson",
    "official_zoning.geojson",
    # Amtliche Ausschlusszonen (derzeit Steiermark, add_stmk_sapro_zoning.py) —
    # schraffiert auf der Karte. ~0,6 MB, komprimiert ~170 kB.
    "official_exclusion.geojson",
    "region_stats.json",
    "wka_bestand_ausserhalb_zonen.geojson",
    "zone_centroids.geojson",
    "zone_stats.json",
]


# --- Flächenlabor -----------------------------------------------------------

LABOR_TARGET = os.path.join(REPO, "static/labor-data")
LABOR_PRODUKT = "flaechenlabor"
# Schlüssel, die /flaechenlabor aus der JSON liest (src/lib/labor/core/grid.ts).
LABOR_KEYS = [
    "quelle_sha256", "band_schema", "pixel_m", "width", "height", "origin",
    "baender", "skalen", "quellen", "fest", "referenz", "laender",
    "siedlung_abstand_je_land", "siedlung_abstand_grenze_m",
]
LABOR_BAENDER = ["quellen", "fest", "land", "referenz"]  # Pflicht; Rest optional
# Windradlabor: liest diese Dateien zusätzlich aus demselben Ordner.
LABOR_WIND = ["sandbox_wind.tif", "sandbox_wind.json", "windrosen.json"]
# Größte Einzeldatei. Cloudflare (Workers Static Assets: 25 MiB je Datei)
# taugt dafür nicht; Tileserver oder R2 schon. 100 MB hält auch einfache
# Uploads und Spiegel klein.
LABOR_MAX_BYTES = 100_000_000


def tiff_info(path: str) -> tuple[int, int, int]:
    """Breite, Höhe, Bänder aus dem ersten IFD (klassisches TIFF oder BigTIFF)."""
    with open(path, "rb") as f:
        head = f.read(16)
        end = {b"II": "<", b"MM": ">"}.get(head[:2])
        if end is None:
            raise ValueError("kein TIFF")
        magic = struct.unpack(end + "H", head[2:4])[0]
        big = magic == 43
        if big:
            off = struct.unpack(end + "Q", head[8:16])[0]
        else:
            off = struct.unpack(end + "I", head[4:8])[0]
        f.seek(off)
        n = struct.unpack(end + ("Q" if big else "H"), f.read(8 if big else 2))[0]
        size = 20 if big else 12
        tags = {}
        for _ in range(n):
            e = f.read(size)
            tag, typ = struct.unpack(end + "HH", e[:4])
            val = e[12:] if big else e[8:]
            fmt = {3: "H", 4: "I", 16: "Q"}.get(typ)
            if fmt:
                tags[tag] = struct.unpack(end + fmt, val[: struct.calcsize(fmt)])[0]
    return tags.get(256, 0), tags.get(257, 0), tags.get(277, 1)


def sha256_prefix(path: str, n: int) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:n]


def check_labor(out: str) -> list[str]:
    """Prüft das Produkt in out/; gibt die zu kopierenden Dateinamen zurück."""
    meta_path = os.path.join(out, LABOR_PRODUKT + ".json")
    tif = LABOR_PRODUKT + ".tif"
    errors = []
    if not os.path.exists(meta_path) or not os.path.exists(os.path.join(out, tif)):
        sys.exit(f"\nFEHLT in {out}: {LABOR_PRODUKT}.json und/oder {tif}")
    with open(meta_path, encoding="utf-8") as f:
        meta = json.load(f)

    missing = [k for k in LABOR_KEYS if k not in meta]
    if missing:
        errors.append(f"JSON ohne Schlüssel: {', '.join(missing)}")
    baender = meta.get("baender", [])
    if [b for b in LABOR_BAENDER if b not in baender]:
        errors.append(f"Pflichtbänder fehlen: {baender} (nötig {LABOR_BAENDER})")

    # Hauptdatei und Zusatzdateien (falls das Produkt geteilt werden musste)
    parts = [(tif, baender)] + [(z["datei"], z["baender"]) for z in meta.get("zusatz", [])]
    for name, names in parts:
        path = os.path.join(out, name)
        if not os.path.exists(path):
            errors.append(f"Datei fehlt: {name}")
            continue
        w, h, n = tiff_info(path)
        if (w, h) != (meta.get("width"), meta.get("height")):
            errors.append(f"{name}: Gitter {w}×{h}, JSON sagt {meta.get('width')}×{meta.get('height')}")
        if n != len(names):
            errors.append(f"{name}: {n} Bänder, JSON nennt {len(names)}")

    # Datenstand: passt das Labor zum ausgelieferten Abschichtungs-TIF?
    sha = str(meta.get("quelle_sha256", ""))
    src_tif = os.path.join(out, meta.get("quelle_tif", "abschichtung.tif"))
    bands_json = os.path.join(out, "abschichtung.bands.json")
    if sha and os.path.exists(src_tif):
        got = sha256_prefix(src_tif, len(sha))
        if got != sha:
            errors.append(f"quelle_sha256 {sha} passt nicht zu {os.path.basename(src_tif)} ({got})")
    else:
        print("  Hinweis: abschichtung.tif nicht im out/-Ordner, quelle_sha256 ungeprüft")
    if os.path.exists(bands_json):
        with open(bands_json, encoding="utf-8") as f:
            bs = json.load(f).get("band_schema")
        if bs and bs != meta.get("band_schema"):
            errors.append(f"band_schema {meta.get('band_schema')} ≠ abschichtung.bands.json ({bs})")

    files = [LABOR_PRODUKT + ".json"] + [name for name, _ in parts]
    # Windradlabor: Winddaten (Weibull A/k, Höhe) und Windrosen, falls geliefert
    wind = [n for n in LABOR_WIND if os.path.exists(os.path.join(out, n))]
    if wind and len(wind) != len(LABOR_WIND):
        errors.append(f"Winddaten unvollständig: {wind} (nötig {LABOR_WIND})")
    if wind:
        w, h, n = tiff_info(os.path.join(out, "sandbox_wind.tif"))
        if n < 3:
            errors.append(f"sandbox_wind.tif: {n} Bänder, nötig mindestens 3 (weibull_a, weibull_k, hoehe)")
        files += wind
    else:
        print("  Hinweis: keine Winddaten (sandbox_wind.*, windrosen.json) – Windradlabor ohne Daten")
    for name in files:
        path = os.path.join(out, name)
        if os.path.exists(path) and os.path.getsize(path) >= LABOR_MAX_BYTES:
            errors.append(f"{name}: {os.path.getsize(path) / 1e6:.1f} MB, Grenze {LABOR_MAX_BYTES / 1e6:.0f} MB je Datei")

    if errors:
        sys.exit("\nLabordaten NICHT übernommen:\n  - " + "\n  - ".join(errors))
    return files


def stage_labor() -> None:
    out = os.environ.get("LABOR_OUT", "").strip()
    if not out:
        note = " (static/labor-data/ ist schon befüllt)" if os.path.isdir(LABOR_TARGET) and os.listdir(LABOR_TARGET) else ""
        print(f"\nFlächenlabor: LABOR_OUT nicht gesetzt, Labordaten übersprungen{note}.")
        return
    out = os.path.abspath(os.path.expanduser(out))
    target = os.environ.get("LABOR_ZIEL", "").strip()
    target = os.path.abspath(os.path.expanduser(target)) if target else LABOR_TARGET
    print(f"\nFlächenlabor: prüfe {out}")
    files = check_labor(out)
    os.makedirs(target, exist_ok=True)
    total = 0
    for name in files:
        shutil.copyfile(os.path.join(out, name), os.path.join(target, name))
        total += os.path.getsize(os.path.join(target, name))
        print(f"  {name:32} → {os.path.relpath(target, REPO)}/{name}")
    print(f"{len(files)} Dateien, {total / 1e6:.1f} MB")
    if target == LABOR_TARGET:
        print("  Achtung: static/labor-data/ nur für die lokale Entwicklung; vor `npm run deploy` leeren"
              " (Cloudflare nimmt Dateien über 25 MiB nicht an).")


def main() -> None:
    os.makedirs(TARGET, exist_ok=True)

    # Vorher leeren, damit umbenannte oder entfallene Datensätze nicht als
    # Leichen im Build-Output liegen bleiben.
    for existing in os.listdir(TARGET):
        os.remove(os.path.join(TARGET, existing))

    missing, total = [], 0
    for name in SERVED:
        src = os.path.join(GEODATA, name)
        if not os.path.exists(src):
            missing.append(name)
            continue
        dest = os.path.join(TARGET, os.path.splitext(name)[0] + ".json")
        shutil.copyfile(src, dest)
        total += os.path.getsize(dest)
        print(f"  {name:32} → static/data/{os.path.basename(dest)}")

    if missing:
        sys.exit(f"\nFEHLT in geodata/: {', '.join(missing)}")
    print(f"\n{len(SERVED)} Dateien, {total / 1e6:.1f} MB nach static/data/")

    stage_labor()


if __name__ == "__main__":
    main()
