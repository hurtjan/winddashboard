/**
 * Die eine Anlagenart des Labors: Vestas V172-7.2 MW (EnVentus), 7,2 MW,
 * Rotor 172 m, Nabenhöhe 150 m (Vestas bietet 114/150/166 m an, 150 m passt
 * zum Windatlas-Band mit Weibull A/k in 150 m). Spezifische Leistung
 * ~310 W/m².
 *
 * Leistungskurve und Schubbeiwert (Ct) aus der Vestas-Leistungsspezifikation
 * „V172-7.2 MW 50/60 Hz", Dok.-Nr. 0127-1584 V02 vom 10.11.2022, Abschnitt
 * 6.1/6.2, Modus PO7200, Luftdichte 1,225 kg/m³; öffentlich ausgelegt im
 * UVP-Verbund (Thüringen):
 * https://uvp-verbund.de/documents-ige-ng/igc_th/cceef14a-1f5a-49ee-835c-9c829180cc15/Kap03_01_07_Leistungsspezifikation.pdf
 * Produktseite: https://www.vestas.com/en/energy-solutions/onshore-wind-turbines/enventus-platform/V172-7-2-MW
 *
 * Die Kurve fällt ab 17,5 m/s gleitend ab (Sturmregelung) und endet bei
 * 25 m/s mit 2.328 kW; darüber 0. Zwischen den 0,5-m/s-Stützstellen linear.
 * Ct ebenfalls aus der Tabelle (statt der Sørensen-Larsen-Näherung).
 */

export const TURBINE = {
	name: 'Vestas V172-7.2 MW (EnVentus), Nabenhöhe 150 m',
	ratedKw: 7200,
	rotorM: 172,
	hubM: 150,
	cutIn: 3,
	cutOut: 25,
	ratedWs: 13,
	source:
		'Vestas Leistungsspezifikation V172-7.2 MW, Dok. 0127-1584 V02 (10.11.2022), Modus PO7200, 1,225 kg/m³: https://uvp-verbund.de/documents-ige-ng/igc_th/cceef14a-1f5a-49ee-835c-9c829180cc15/Kap03_01_07_Leistungsspezifikation.pdf'
};

/** Leistungskurve und Ct: [m/s, kW, Ct], Stützstellen aus der Vestas-Tabelle. */
export const CURVE: [number, number, number][] = [
	[3.0, 32, 0.969],
	[3.5, 129, 0.885],
	[4.0, 288, 0.834],
	[4.5, 481, 0.818],
	[5.0, 715, 0.812],
	[5.5, 999, 0.815],
	[6.0, 1340, 0.814],
	[6.5, 1739, 0.810],
	[7.0, 2203, 0.805],
	[7.5, 2729, 0.797],
	[8.0, 3324, 0.788],
	[8.5, 3986, 0.777],
	[9.0, 4685, 0.750],
	[9.5, 5314, 0.690],
	[10.0, 5904, 0.628],
	[10.5, 6441, 0.571],
	[11.0, 6854, 0.513],
	[11.5, 7078, 0.451],
	[12.0, 7160, 0.392],
	[12.5, 7195, 0.341],
	[13.0, 7200, 0.299],
	[13.5, 7200, 0.264],
	[14.0, 7200, 0.235],
	[14.5, 7200, 0.210],
	[15.0, 7200, 0.188],
	[15.5, 7200, 0.170],
	[16.0, 7200, 0.155],
	[16.5, 7200, 0.141],
	[17.0, 7200, 0.129],
	[17.5, 7194, 0.119],
	[18.0, 7124, 0.108],
	[18.5, 6959, 0.098],
	[19.0, 6789, 0.088],
	[19.5, 6630, 0.080],
	[20.0, 6472, 0.073],
	[20.5, 6262, 0.066],
	[21.0, 5946, 0.058],
	[21.5, 5538, 0.052],
	[22.0, 5069, 0.045],
	[22.5, 4597, 0.039],
	[23.0, 4121, 0.033],
	[23.5, 3636, 0.028],
	[24.0, 3169, 0.024],
	[24.5, 2718, 0.020],
	[25.0, 2328, 0.017]
];

/** Tabelle mit 0,05 m/s Schritten für schnelles Nachschlagen. */
const STEP = 0.05;
const NV = Math.round(30 / STEP) + 1;
const P_TAB = new Float64Array(NV);
const CT_TAB = new Float64Array(NV);
for (let i = 0; i < NV; i++) {
	const v = i * STEP;
	let p = 0;
	let c = 0;
	if (v >= TURBINE.cutIn - 1e-9 && v <= TURBINE.cutOut + 1e-9) {
		for (let k = 0; k < CURVE.length - 1; k++) {
			const [v0, p0, c0] = CURVE[k];
			const [v1, p1, c1] = CURVE[k + 1];
			if (v >= v0 - 1e-9 && v <= v1 + 1e-9) {
				const t = Math.min(1, Math.max(0, (v - v0) / (v1 - v0)));
				p = p0 + (p1 - p0) * t;
				c = c0 + (c1 - c0) * t;
				break;
			}
		}
	}
	P_TAB[i] = p;
	CT_TAB[i] = c;
}

export function power(v: number): number {
	if (v <= 0) return 0;
	const f = v / STEP;
	const i = f | 0;
	if (i >= NV - 1) return 0;
	const t = f - i;
	return P_TAB[i] * (1 - t) + P_TAB[i + 1] * t;
}

export function thrust(v: number): number {
	if (v <= 0) return 0;
	const i = Math.round(v / STEP);
	return i >= NV ? 0 : CT_TAB[i];
}

/**
 * Mittlere Leistung (kW) bei Weibull(A, k), numerisch über 0–30 m/s.
 */
export function meanPowerWeibull(A: number, k: number): number {
	if (!(A > 0) || !(k > 0)) return 0;
	let s = 0;
	const dv = 0.1;
	for (let v = dv / 2; v < 30; v += dv) {
		const x = v / A;
		const pdf = (k / A) * Math.pow(x, k - 1) * Math.exp(-Math.pow(x, k));
		s += pdf * power(v) * dv;
	}
	return s;
}

/** Gamma-Funktion (Lanczos), für die mittlere Windgeschwindigkeit A·Γ(1+1/k). */
export function gamma(z: number): number {
	const g = 7;
	const c = [
		0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
		12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
	];
	if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
	z -= 1;
	let x = c[0];
	for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
	const t = z + g + 0.5;
	return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}
