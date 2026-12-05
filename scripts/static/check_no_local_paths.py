#!/usr/bin/env python3
"""Bricht ab, wenn eine Datei im Build einen lokalen Pfad enthält ("/Users/",
"/var/folders"). PMTiles-Metadaten sind komprimiert und werden entpackt geprüft.
Aufruf: python check_no_local_paths.py build/"""
import gzip
import os
import sys

from pmtiles.reader import MmapSource, Reader

BAD = [b"/Users/", b"/var/folders"]
hits = []
for root, _, files in os.walk(sys.argv[1]):
    for f in files:
        p = os.path.join(root, f)
        blobs = []
        if f.endswith(".pmtiles"):
            with open(p, "rb") as fh:
                r = Reader(MmapSource(fh))
                h = r.header()
                fh.seek(h["metadata_offset"])
                raw = fh.read(h["metadata_length"])
                try:
                    raw = gzip.decompress(raw)
                except OSError:
                    pass
                blobs.append(raw)
        else:
            with open(p, "rb") as fh:
                blobs.append(fh.read())
        for b in blobs:
            for bad in BAD:
                if bad in b:
                    hits.append(f"{p}: {bad.decode()}")
if hits:
    print("FEHLER: lokale Pfade im Build:\n  " + "\n  ".join(hits), file=sys.stderr)
    sys.exit(1)
print("Keine lokalen Pfade im Build.")
