/**
 * Schall der Windräder je Zelle (Modellrechnung, kein Gutachten).
 *
 * Verfahren wie in Schallprognosen für Windenergieanlagen nach dem
 * „Interimsverfahren“ (NALS/DIN, Dokumentation zur Schallausbreitung,
 * Fassung 2015-05.1; eingeführt mit den LAI-Hinweisen zum
 * Schallimmissionsschutz bei Windkraftanlagen, Stand 30.06.2016), d. h.
 * DIN ISO 9613-2 in Oktaven mit geänderter Bodendämpfung:
 *
 *   L_j = L_WA + ΔL_j − A_div − A_atm,j − A_gr − A_bar,j      (Oktave j, 63 Hz … 4 kHz)
 *   A_div   = 20·lg(d / 1 m) + 11
 *   A_atm,j = α_j · d / 1000          α_j nach ISO 9613-2 Tab. 2, 10 °C / 70 % r. F.
 *   A_gr    = −3 dB                   (unabhängig von Frequenz, Boden und Abstand)
 *   C_met   = 0, keine Richtwirkung (D_c = 0), A_misc = 0
 *   L       = 10·lg Σ_j 10^(L_j/10), dann energetisch über die Anlagen
 *
 * d = 3D-Abstand Nabe → Empfänger (5 m über Grund, übliche Aufpunkthöhe
 * „1. Obergeschoss“ in Prognosen nach dem Interimsverfahren).
 * Spektrum ΔL_j: Referenzspektrum der LAI-Hinweise Nr. 6 (kein öffentliches
 * Oktavspektrum der V172 verfügbar).
 *
 * Abschirmung ist im Interimsverfahren für WEA üblicherweise nicht angesetzt
 * (konservativ) und hier nur als Schalter: Umweg z über die höchste
 * Geländekante (Gelände 100 m, bilinear), je Oktave
 * D_z,j = 10·lg(3 + 20·z·f_j/c) ≤ 20 dB (ISO 9613-2 Gl. 14, C₃ = 1,
 * K_met = 1), und nach ISO 9613-2 A_bar = D_z − A_gr, also A_gr + A_bar = D_z
 * (die −3 dB entfallen hinter einer Kante).
 */

/**
 * Schallleistung V172-7.2 MW, Modus PO7200, Sägezahn-Hinterkante, nach
 * IEC 61400-11 ed. 3, je Windgeschwindigkeit in Nabenhöhe (m/s → dB(A)).
 * Quelle: öffentlich aufgelegte UVP-Vorhabensbeschreibung „Windpark
 * Königswiesen – St. Georgen am Walde“, Tab. 13 (Angabe Vestas, NH 175 m).
 */
export const LWA_V172: [number, number][] = [
	[3, 97.6],
	[4, 97.6],
	[5, 97.7],
	[6, 99.5],
	[7, 102.2],
	[8, 105.0],
	[9, 107.1],
	[10, 107.8]
];
export const LWA_SOURCE =
	'Vestas V172-7.2 MW, Mode PO7200 (Sägezahn-Hinterkante), IEC 61400-11 ed. 3; UVP Windpark Königswiesen – St. Georgen am Walde, Vorhabensbeschreibung Tab. 13';

/** Schallleistung bei Wind in Nabenhöhe ws (m/s); ab 10 m/s Volllast. */
export function lwaAt(ws: number): number {
	if (ws >= 10) return 107.8;
	if (ws <= 3) return 97.6;
	for (let i = 1; i < LWA_V172.length; i++) {
		const [w1, l1] = LWA_V172[i];
		const [w0, l0] = LWA_V172[i - 1];
		if (ws <= w1) return l0 + ((l1 - l0) * (ws - w0)) / (w1 - w0);
	}
	return 107.8;
}

/** Oktavmitten (Hz), 63 Hz … 4 kHz wie TA Lärm A.2.3.1 / LAI (8 kHz ohne Belang) */
export const OCT_F = [63, 125, 250, 500, 1000, 2000, 4000];
/**
 * Referenzspektrum (A-bewertet, relativ zum Summenpegel, dB), LAI-Hinweise
 * zum Schallimmissionsschutz bei WKA (Stand 30.06.2016), Nr. 6 – Mittel aus
 * 56 Anlagen 250 kW – 2 MW (WINDFARMperception 2008). Summe ≈ −0,01 dB.
 */
export const REF_SPECTRUM = [-20.3, -11.9, -7.7, -5.5, -6.0, -8.0, -12.0];
/** Luftdämpfung α (dB/km) bei 10 °C und 70 % r. F., DIN ISO 9613-2 Tab. 2 */
export const ALPHA_OCT = [0.1, 0.4, 1.0, 1.9, 3.7, 9.7, 32.8];
/** Bodendämpfung im Interimsverfahren (dB) */
export const A_GR = -3;
export const SOUND_C = 340; // m/s
export const DZ_MAX = 20; // dB, Einfachbeugung
/** Empfänger über Grund (m), übliche Aufpunkthöhe im Interimsverfahren */
export const RECEIVER_H = 5;
/** Ab hier zählt eine Anlage nicht mehr (Pegel < ~10 dB(A)) */
export const NOISE_DMAX = 10000;
/** Abschirmung nur bis hier gerechnet (darüber Pegel < ~15 dB(A), Abschirmung egal) */
export const SHIELD_DMAX = 6000;

const NB = OCT_F.length;
const SPEC_LIN = REF_SPECTRUM.map((s) => 10 ** (s / 10));
const K_ATM = ALPHA_OCT.map((a) => (-a / 1000) * (Math.LN10 / 10)); // exp(K·d) = 10^(−α d/10000)

export interface NoiseSource {
	x: number;
	y: number;
	/** Nabenhöhe über Meer */
	z: number;
	/** Schallleistung (Summe, A-bewertet) inkl. Zuschlag, dB(A) */
	lw: number;
	/** Bestandsanlage (nur für die getrennte Anzeige) */
	ex?: boolean;
	/** eigene Reichweite (m), sonst opts.dmax bzw. NOISE_DMAX */
	dmax?: number;
}

/** Σ_j 10^((ΔL_j − α_j·d/1000)/10): Spektrum nach Luftdämpfung (linear, relativ). */
export function spectralFactor(d: number): number {
	let s = 0;
	for (let j = 0; j < NB; j++) s += SPEC_LIN[j] * Math.exp(K_ATM[j] * d);
	return s;
}

/** Abschirmmaß D_z (dB) der Oktave j bei Umweg z (m); 0 ohne Hindernis. */
export const barrierDz = (z: number, j: number) => (z > 0 ? Math.min(DZ_MAX, 10 * Math.log10(3 + (20 * z * OCT_F[j]) / SOUND_C)) : 0);
/** Zusätzliche Dämpfung gegenüber freier Sicht: A_gr + A_bar − A_gr,frei = D_z − (−3) */
export const barrierExtra = (z: number, j: number) => (z > 0 ? barrierDz(z, j) - A_GR : 0);

/**
 * Pegel einer Anlage im Abstand d (m) nach dem Interimsverfahren, optional
 * hinter einer Geländekante mit Umweg z (m; ≤ 0 = freie Sicht).
 */
export function levelOne(lw: number, d: number, z = -1): number {
	const base = lw - 20 * Math.log10(d) - 11 - A_GR;
	let e = 0;
	for (let j = 0; j < NB; j++) e += SPEC_LIN[j] * Math.exp(K_ATM[j] * d) * 10 ** (-barrierExtra(z, j) / 10);
	return base + 10 * Math.log10(e);
}

/** Pegel je Oktave (für Handrechnung und Doku). */
export function levelBands(lw: number, d: number): number[] {
	return REF_SPECTRUM.map((s, j) => lw + s - 20 * Math.log10(d) - 11 - (ALPHA_OCT[j] * d) / 1000 - A_GR);
}

/** Energetische Summe von Pegeln (dB). */
export const energySum = (ls: number[]) => 10 * Math.log10(ls.reduce((a, l) => a + 10 ** (l / 10), 0));

/**
 * Umweg über die höchste Geländekante zwischen Quelle (xs, ys, zs) und
 * Empfänger (xr, yr, zr). Gelände aus terrain(x, y), Schritt step (m).
 * Gibt −1 zurück, wenn kein Gelände über der Sichtlinie liegt.
 */
export function detour(
	terrain: (x: number, y: number) => number,
	xs: number,
	ys: number,
	zs: number,
	xr: number,
	yr: number,
	zr: number,
	step = 50
): number {
	const D = Math.hypot(xr - xs, yr - ys);
	const n = Math.floor(D / step);
	let best = -1;
	for (let k = 1; k < n; k++) {
		const f = k / n;
		const zt = terrain(xs + (xr - xs) * f, ys + (yr - ys) * f);
		const h = zt - (zs + (zr - zs) * f);
		if (h <= 0) continue;
		const a = f * D;
		const b = D - a;
		const z = Math.sqrt(a * a + h * h) + Math.sqrt(b * b + h * h) - D;
		if (z > best) best = z;
	}
	return best;
}

/** Gitter eines Felds: linke obere Ecke (EPSG:31287), Zellgröße, Größe. */
export interface FieldGrid {
	x0: number;
	y0: number;
	cs: number;
	w: number;
	h: number;
}
export const cellX = (g: FieldGrid, c: number) => g.x0 + (c + 0.5) * g.cs;
export const cellY = (g: FieldGrid, r: number) => g.y0 - (r + 0.5) * g.cs;

/** Tabelle spectralFactor(d) in 1-m-Schritten (linear interpoliert) */
let specTab: Float64Array | null = null;
function specTable(): Float64Array {
	if (!specTab) {
		const n = Math.ceil(Math.hypot(NOISE_DMAX, 3000)) + 2;
		specTab = new Float64Array(n);
		for (let i = 0; i < n; i++) specTab[i] = spectralFactor(i);
	}
	return specTab;
}

/** spectralFactor(d) aus der Tabelle (wie im Feld). */
export function specAt(d: number): number {
	const tab = specTable();
	const tmax = tab.length - 2;
	const t = d < tmax ? d : tmax;
	const i0 = t | 0;
	return tab[i0] + (tab[i0 + 1] - tab[i0]) * (t - i0);
}

/** Spektrum nach Luftdämpfung und anteiliger Abschirmung (Anteil frac, mittlerer Umweg zz), wie im Feld. */
export function shieldedSpec(d: number, frac: number, zz: number): number {
	if (!(frac > 1e-6)) return specAt(d);
	let e = 0;
	for (let b = 0; b < NB; b++) e += SPEC_LIN[b] * Math.exp(K_ATM[b] * d) * 10 ** ((-frac * barrierExtra(zz, b)) / 10);
	return e;
}

/**
 * Umweg je Anlage auf einem groben Gitter (Faktor f zum Feldgitter), −1 = freie Sicht.
 * Auf dem Feldgitter werden der Anteil abgeschirmter Ecken und deren mittlerer
 * Umweg bilinear interpoliert (weicher Übergang an der Sichtgrenze).
 */
export interface ShieldGrid {
	f: number;
	cw: number;
	ch: number;
	z: Float32Array;
}

/**
 * Pegelfeld. zr: Empfängerhöhe über Meer je Zelle (Grund + 5 m).
 * shield: optional je Anlage ein grobes Umweg-Gitter (shieldGrid).
 * Ergebnis dB(A), −Infinity wo keine Anlage im Umkreis.
 */
export function noiseField(
	g: FieldGrid,
	zr: Float32Array,
	src: NoiseSource[],
	opts: { dmax?: number; shield?: (ShieldGrid | null)[] } = {}
): Float32Array {
	const dmaxAll = opts.dmax ?? NOISE_DMAX;
	const tab = specTable();
	const tmax = tab.length - 2;
	const E = new Float64Array(g.w * g.h);
	for (let i = 0; i < src.length; i++) {
		const s = src[i];
		const sh = opts.shield?.[i] ?? null;
		const dmax = Math.min(dmaxAll, s.dmax ?? Infinity);
		const w0 = 10 ** ((s.lw - 11 - A_GR) / 10);
		const c0 = Math.max(0, Math.floor((s.x - dmax - g.x0) / g.cs));
		const c1 = Math.min(g.w, Math.ceil((s.x + dmax - g.x0) / g.cs));
		const r0 = Math.max(0, Math.floor((g.y0 - s.y - dmax) / g.cs));
		const r1 = Math.min(g.h, Math.ceil((g.y0 - s.y + dmax) / g.cs));
		const dmax2 = dmax * dmax;
		for (let r = r0; r < r1; r++) {
			const dy = cellY(g, r) - s.y;
			const dy2 = dy * dy;
			if (dy2 > dmax2) continue;
			let R = 0, ty = 0;
			if (sh) {
				R = Math.floor(r / sh.f);
				ty = (r - R * sh.f) / sh.f;
			}
			for (let c = c0; c < c1; c++) {
				const dx = cellX(g, c) - s.x;
				const h2 = dx * dx + dy2;
				if (h2 > dmax2) continue;
				const j = r * g.w + c;
				const dz = s.z - zr[j];
				const d2 = h2 + dz * dz;
				const d = Math.sqrt(d2);
				let frac = 0, zz = 0;
				if (sh) {
					const C = Math.floor(c / sh.f);
					const tx = (c - C * sh.f) / sh.f;
					const k = R * sh.cw + C;
					const z00 = sh.z[k], z01 = sh.z[k + 1], z10 = sh.z[k + sh.cw], z11 = sh.z[k + sh.cw + 1];
					if (z00 > 0 || z01 > 0 || z10 > 0 || z11 > 0) {
						const w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty;
						if (z00 > 0) (frac += w00), (zz += w00 * z00);
						if (z01 > 0) (frac += w01), (zz += w01 * z01);
						if (z10 > 0) (frac += w10), (zz += w10 * z10);
						if (z11 > 0) (frac += w11), (zz += w11 * z11);
					}
				}
				let e: number;
				if (frac > 1e-6) {
					zz /= frac;
					e = 0;
					for (let b = 0; b < NB; b++) e += SPEC_LIN[b] * Math.exp(K_ATM[b] * d) * 10 ** ((-frac * barrierExtra(zz, b)) / 10);
				} else {
					const t = d < tmax ? d : tmax;
					const i0 = t | 0;
					e = tab[i0] + (tab[i0 + 1] - tab[i0]) * (t - i0);
				}
				E[j] += (w0 / d2) * e;
			}
		}
	}
	const L = new Float32Array(g.w * g.h);
	for (let j = 0; j < L.length; j++) L[j] = E[j] > 0 ? 10 * Math.log10(E[j]) : -Infinity;
	return L;
}

/**
 * Umweg-Gitter einer Anlage: Umweg z auf einem groben Gitter (Faktor f, z. B.
 * 4 × 25 m = 100 m wie das Gelände), −1 ohne Hindernis oder außerhalb dmax.
 */
export function shieldGrid(
	g: FieldGrid,
	zr: Float32Array,
	s: NoiseSource,
	terrain: (x: number, y: number) => number,
	opts: { f?: number; dmax?: number; step?: number } = {}
): ShieldGrid {
	const f = opts.f ?? 4;
	const dmax = opts.dmax ?? SHIELD_DMAX;
	const cw = Math.ceil(g.w / f) + 1;
	const ch = Math.ceil(g.h / f) + 1;
	const z = new Float32Array(cw * ch).fill(-1);
	for (let R = 0; R < ch; R++)
		for (let C = 0; C < cw; C++) {
			const c = Math.min(g.w - 1, C * f);
			const r = Math.min(g.h - 1, R * f);
			const x = cellX(g, C * f);
			const y = cellY(g, R * f);
			if (Math.hypot(x - s.x, y - s.y) > dmax + f * g.cs) continue;
			z[R * cw + C] = detour(terrain, s.x, s.y, s.z, x, y, zr[r * g.w + c], opts.step ?? 100);
		}
	return { f, cw, ch, z };
}
