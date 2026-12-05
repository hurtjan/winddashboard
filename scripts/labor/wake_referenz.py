"""Referenzwerte für die Nachlaufmodelle des Labors aus PyWake (DTU).

Zwei Anlagen hintereinander (Wind aus Westen, 8 m/s), die hintere im
Abstand x und quer versetzt um y. Gibt die effektive Windgeschwindigkeit
an der hinteren Anlage (Rotormitte) aus. Gleiche Anlage wie im Labor
(Vestas V172-7.2 MW, Leistungskurve und Ct aus src/lib/labor/wind/turbine.ts), TI 0,10, Formelvarianten wie im Labor:
Gauß nach Niayifar & Porté-Agel (k* = 0,3837·TI + 0,003678, ct2a_mom1d),
Jensen mit k = 0,075 und Flächenüberdeckung.

Aufruf (eigene venv mit py_wake 2.6):  python scripts/labor/wake_referenz.py
schreibt src/lib/labor/wind/wake_referenz.json
"""
import json
import re
from pathlib import Path

import numpy as np
from py_wake.deficit_models.gaussian import NiayifarGaussianDeficit
from py_wake.deficit_models.noj import NOJDeficit
from py_wake.deficit_models.utils import ct2a_mom1d
from py_wake.site import UniformSite
from py_wake.superposition_models import LinearSum, SquaredSum
from py_wake.wind_farm_models import PropagateDownwind
from py_wake.wind_turbines import WindTurbine
from py_wake.wind_turbines.power_ct_functions import PowerCtTabular

TS = Path(__file__).resolve().parents[2] / "src/lib/labor/wind/turbine.ts"
CURVE = [tuple(map(float, m)) for m in re.findall(r"\[([\d.]+), ([\d.]+), ([\d.]+)\]", TS.read_text().split("CURVE")[1].split("];")[0])]
D = float(re.search(r"rotorM: (\d+)", TS.read_text()).group(1))
ws = np.array([c[0] for c in CURVE] + [25.01])
p = np.array([c[1] for c in CURVE] + [0])
ct = np.array([c[2] for c in CURVE] + [0])
wt = WindTurbine("ref", diameter=D, hub_height=150, powerCtFunction=PowerCtTabular(ws, p, "kW", ct))
site = UniformSite(p_wd=[1], ti=0.10)
models = {
    "gauss": NiayifarGaussianDeficit(ct2a=ct2a_mom1d, a=[0.3837, 0.003678], use_effective_ti=False),
    "jensen": NOJDeficit(ct2a=ct2a_mom1d, k=0.075),
}
out = []
for name, deficit in models.items():
    wfm = PropagateDownwind(site, wt, wake_deficitModel=deficit, superpositionModel=SquaredSum())
    for xd in [3, 5, 7, 10, 15]:
        for yd in [0, 0.25, 0.5, 1.0]:
            sim = wfm(x=[0, xd * D], y=[0, yd * D], wd=[270], ws=[8])
            out.append({"model": name, "x_D": xd, "y_D": yd, "ws": 8, "ct": float(np.interp(8, ws, ct)),
                        "ws_eff": float(sim.WS_eff.values[1].squeeze())})
# Drei in einer Reihe (Überlagerung): linear (Vorgabe im Labor) und Quadratsumme
for sup_name, sup in [("linear", LinearSum()), ("quadratisch", SquaredSum())]:
    for name, deficit in models.items():
        wfm = PropagateDownwind(site, wt, wake_deficitModel=deficit, superpositionModel=sup)
        sim = wfm(x=[0, 5 * D, 10 * D], y=[0, 0, 0], wd=[270], ws=[8])
        out.append({"model": name, "row3": True, "sup": sup_name, "ws": 8, "ws_eff": [float(v) for v in sim.WS_eff.values.squeeze()]})
dst = Path(__file__).resolve().parents[2] / "src/lib/labor/wind/wake_referenz.json"
dst.write_text(json.dumps({"quelle": "PyWake 2.6.20, scripts/labor/wake_referenz.py", "D": D, "ti": 0.10, "faelle": out}, indent=1))
print(f"geschrieben: {dst} ({len(out)} Fälle)")
