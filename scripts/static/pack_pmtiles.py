#!/usr/bin/env python3
"""Packt MBTiles als PMTiles für die statische Testversion (GitHub Pages).

GitHub Pages nimmt keine Datei über 100 MB. Ein Kachelsatz, der größer ist,
wird nach Zoomstufen geteilt, eine einzelne zu große Zoomstufe zusätzlich nach
Kachelspalten. `index.json` beschreibt die Teile; src/lib/static/tileProtocol.ts
wählt danach die Datei.

Aufruf: python pack_pmtiles.py OUTDIR id=file.mbtiles [id=file.mbtiles ...]
Braucht das Paket `pmtiles` (pmtiles-convert).
"""
from __future__ import annotations

import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile

LIMIT = 90 * 1024 * 1024  # Luft unter 100 MB für Verzeichnis und Metadaten


def subset(src: str, dst: str, where: str) -> None:
    if os.path.exists(dst):
        os.remove(dst)
    con = sqlite3.connect(dst)
    con.execute("attach ? as s", (src,))
    con.execute("create table metadata as select * from s.metadata")
    con.execute("create table tiles as select * from s.tiles where " + where)
    con.commit()
    con.close()


def set_zoom(mb: str, z0: int, z1: int) -> None:
    con = sqlite3.connect(mb)
    con.execute("update metadata set value=? where name='minzoom'", (str(z0),))
    con.execute("update metadata set value=? where name='maxzoom'", (str(z1),))
    con.commit()
    con.close()


def convert(mb: str, out: str) -> None:
    if os.path.exists(out):
        os.remove(out)
    subprocess.run(["pmtiles-convert", mb, out], check=True, stdout=subprocess.DEVNULL)


def scrubbed(mb: str, tid: str, tmp: str) -> str:
    """Kopie mit bereinigten Metadaten: kein lokaler Pfad (tippecanoe schreibt
    Eingabepfade nach name/description/generator_options) im öffentlichen Build."""
    out = os.path.join(tmp, f"{tid}.src.mbtiles")
    shutil.copyfile(mb, out)
    con = sqlite3.connect(out)
    con.execute("delete from metadata where name in ('generator_options', 'generator')")
    con.execute("update metadata set value=? where name in ('name', 'description')", (tid,))
    for name, value in con.execute("select name, value from metadata").fetchall():
        if "/Users/" in value or "/var/folders" in value or "/private/" in value:
            sys.exit(f"FEHLER: lokaler Pfad in Metadaten {tid}:{name}")
    con.commit()
    con.close()
    return out


def pack(out_dir: str, tid: str, mb: str, tmp: str) -> list[dict]:
    mb = scrubbed(mb, tid, tmp)
    con = sqlite3.connect(mb)
    per_zoom = dict(con.execute("select zoom_level, sum(length(tile_data)) from tiles group by zoom_level"))
    con.close()
    zooms = sorted(per_zoom)
    if sum(per_zoom.values()) < LIMIT:
        out = f"{tid}.pmtiles"
        convert(mb, os.path.join(out_dir, out))
        return [{"file": out, "minzoom": zooms[0], "maxzoom": zooms[-1]}]

    # Zoomstufen gierig zusammenfassen
    groups, cur, size = [], [], 0
    for z in zooms:
        if cur and size + per_zoom[z] > LIMIT:
            groups.append(cur)
            cur, size = [], 0
        cur.append(z)
        size += per_zoom[z]
    groups.append(cur)

    parts = []
    for g in groups:
        z0, z1 = g[0], g[-1]
        if len(g) == 1 and per_zoom[z0] > LIMIT:
            # eine Zoomstufe zu groß: nach Spalten teilen
            con = sqlite3.connect(mb)
            cols = con.execute("select tile_column, sum(length(tile_data)) from tiles "
                               "where zoom_level=? group by tile_column order by tile_column", (z0,)).fetchall()
            con.close()
            ranges, start, acc = [], None, 0
            for c, s in cols:
                if start is not None and acc + s > LIMIT:
                    ranges.append((start, prev))
                    start, acc = None, 0
                if start is None:
                    start = c
                acc += s
                prev = c
            ranges.append((start, prev))
            for i, (x0, x1) in enumerate(ranges):
                sub = os.path.join(tmp, f"{tid}_z{z0}_{i}.mbtiles")
                subset(mb, sub, f"zoom_level={z0} and tile_column between {x0} and {x1}")
                set_zoom(sub, z0, z0)
                out = f"{tid}.z{z0}.{i}.pmtiles"
                convert(sub, os.path.join(out_dir, out))
                os.remove(sub)
                parts.append({"file": out, "minzoom": z0, "maxzoom": z0, "x0": x0, "x1": x1})
            continue
        sub = os.path.join(tmp, f"{tid}_z{z0}-{z1}.mbtiles")
        subset(mb, sub, f"zoom_level between {z0} and {z1}")
        set_zoom(sub, z0, z1)
        out = f"{tid}.z{z0}-{z1}.pmtiles"
        convert(sub, os.path.join(out_dir, out))
        os.remove(sub)
        parts.append({"file": out, "minzoom": z0, "maxzoom": z1})
    return parts


def main() -> None:
    out_dir = sys.argv[1]
    os.makedirs(out_dir, exist_ok=True)
    index_path = os.path.join(out_dir, "index.json")
    index = json.load(open(index_path)) if os.path.exists(index_path) else {}
    with tempfile.TemporaryDirectory() as tmp:
        for arg in sys.argv[2:]:
            tid, mb = arg.split("=", 1)
            for old in index.get(tid, []):
                p = os.path.join(out_dir, old["file"])
                if os.path.exists(p):
                    os.remove(p)
            index[tid] = pack(out_dir, tid, mb, tmp)
            for p in index[tid]:
                mbs = os.path.getsize(os.path.join(out_dir, p["file"])) / 1e6
                print(f"  {p['file']}: z{p['minzoom']}–{p['maxzoom']} {mbs:.1f} MB", flush=True)
    json.dump(index, open(index_path, "w"), indent=1)


if __name__ == "__main__":
    main()
