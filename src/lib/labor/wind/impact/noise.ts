/**
 * Schall der geplanten Windräder je Zelle (Modellrechnung, kein Gutachten).
 *
 * Je Anlage i und Empfänger (4 m über Grund):
 *   d   = 3D-Abstand Nabe (Fuß + 150 m) → Empfänger
 *   L_i = L_WA − 20·lg d − 11 − α·d − D_z
 *   L   = 10·lg Σ 10^(L_i/10)
 * Punktquelle mit halbkugelfreier Ausbreitung (A_div = 20 lg d + 11),
 * Luftabsorption mit einem Einzahlwert α (Vorgabe 0,002 dB/m ≈ ISO 9613-1
 * bei 500 Hz, 10 °C, 70 % rel. Feuchte), keine Bodendämpfung.
 * D_z (nur mit Schalter „Geländeabschirmung“): Umweg z über die höchste
 * Geländekante zwischen Nabe und Empfänger (Gelände 100 m, bilinear),
 * D_z = 10·lg(3 + 20·z/λ), höchstens 20 dB, λ = 0,68 m (500 Hz); ohne
 * Hindernis über der Sichtlinie 0.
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

export const NOISE_ALPHA = 0.002; // dB/m
export const NOISE_LAMBDA = 0.68; // m (500 Hz)
export const RECEIVER_H = 4; // m über Grund
/** Ab hier zählt eine Anlage nicht mehr (Pegel < ~10 dB(A)) */
export const NOISE_DMAX = 10000;
/** Abschirmung nur bis hier gerechnet (darüber Pegel < ~15 dB(A), Abschirmung egal) */
export const SHIELD_DMAX = 6000;

export interface NoiseSource {
	x: number;
	y: number;
	/** Nabenhöhe über Meer */
	z: number;
	/** Schallleistung inkl. Zuschlag, dB(A) */
	lw: number;
}

/** Pegel einer Anlage im Abstand d (m), ohne Abschirmung. */
export function levelOne(lw: number, d: number, alpha = NOISE_ALPHA): number {
	return lw - 20 * Math.log10(d) - 11 - alpha * d;
}

/** Energetische Summe von Pegeln (dB). */
export const energySum = (ls: number[]) => 10 * Math.log10(ls.reduce((a, l) => a + 10 ** (l / 10), 0));

/** Abschirmmaß aus dem Umweg z (m). */
export const barrierDz = (z: number, lambda = NOISE_LAMBDA) => (z > 0 ? Math.min(20, 10 * Math.log10(3 + (20 * z) / lambda)) : 0);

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

/**
 * Pegelfeld. zr: Empfängerhöhe über Meer je Zelle (Grund + 4 m).
 * shield: optional je Anlage ein Feld D_z (dB) auf demselben Gitter.
 * Ergebnis dB(A), −Infinity wo keine Anlage im Umkreis.
 */
export function noiseField(
	g: FieldGrid,
	zr: Float32Array,
	src: NoiseSource[],
	opts: { alpha?: number; dmax?: number; shield?: (Float32Array | null)[] } = {}
): Float32Array {
	const alpha = opts.alpha ?? NOISE_ALPHA;
	const dmax = opts.dmax ?? NOISE_DMAX;
	const E = new Float64Array(g.w * g.h);
	const k = (-alpha * Math.LN10) / 10;
	for (let i = 0; i < src.length; i++) {
		const s = src[i];
		const sh = opts.shield?.[i] ?? null;
		const w0 = 10 ** ((s.lw - 11) / 10);
		const c0 = Math.max(0, Math.floor((s.x - dmax - g.x0) / g.cs));
		const c1 = Math.min(g.w, Math.ceil((s.x + dmax - g.x0) / g.cs));
		const r0 = Math.max(0, Math.floor((g.y0 - s.y - dmax) / g.cs));
		const r1 = Math.min(g.h, Math.ceil((g.y0 - s.y + dmax) / g.cs));
		const dmax2 = dmax * dmax;
		for (let r = r0; r < r1; r++) {
			const dy = cellY(g, r) - s.y;
			const dy2 = dy * dy;
			if (dy2 > dmax2) continue;
			for (let c = c0; c < c1; c++) {
				const dx = cellX(g, c) - s.x;
				const h2 = dx * dx + dy2;
				if (h2 > dmax2) continue;
				const j = r * g.w + c;
				const dz = s.z - zr[j];
				const d2 = h2 + dz * dz;
				const d = Math.sqrt(d2);
				let e = (w0 / d2) * Math.exp(k * d);
				if (sh) e *= 10 ** (-sh[j] / 10);
				E[j] += e;
			}
		}
	}
	const L = new Float32Array(g.w * g.h);
	for (let j = 0; j < L.length; j++) L[j] = E[j] > 0 ? 10 * Math.log10(E[j]) : -Infinity;
	return L;
}

/**
 * Abschirmfeld D_z einer Anlage: auf einem groben Gitter (Faktor f, z. B.
 * 4 × 25 m = 100 m wie das Gelände) gerechnet und bilinear verfeinert.
 */
export function shieldField(
	g: FieldGrid,
	zr: Float32Array,
	s: NoiseSource,
	terrain: (x: number, y: number) => number,
	opts: { f?: number; dmax?: number; lambda?: number; step?: number } = {}
): Float32Array {
	const f = opts.f ?? 4;
	const dmax = opts.dmax ?? SHIELD_DMAX;
	const lambda = opts.lambda ?? NOISE_LAMBDA;
	const cw = Math.ceil(g.w / f) + 1;
	const ch = Math.ceil(g.h / f) + 1;
	const coarse = new Float32Array(cw * ch);
	for (let R = 0; R < ch; R++)
		for (let C = 0; C < cw; C++) {
			const c = Math.min(g.w - 1, C * f);
			const r = Math.min(g.h - 1, R * f);
			const x = cellX(g, C * f);
			const y = cellY(g, R * f);
			if (Math.hypot(x - s.x, y - s.y) > dmax + f * g.cs) continue;
			const z = detour(terrain, s.x, s.y, s.z, x, y, zr[r * g.w + c], opts.step ?? 100);
			coarse[R * cw + C] = barrierDz(z, lambda);
		}
	const out = new Float32Array(g.w * g.h);
	for (let r = 0; r < g.h; r++) {
		const R = Math.floor(r / f);
		const ty = (r - R * f) / f;
		for (let c = 0; c < g.w; c++) {
			const C = Math.floor(c / f);
			const tx = (c - C * f) / f;
			const i = R * cw + C;
			out[r * g.w + c] = (coarse[i] * (1 - tx) + coarse[i + 1] * tx) * (1 - ty) + (coarse[i + cw] * (1 - tx) + coarse[i + cw + 1] * tx) * ty;
		}
	}
	return out;
}
