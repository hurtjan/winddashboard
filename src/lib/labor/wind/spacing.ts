/**
 * Mindestabstand nach der Windrose (Abstandsform „Windrose", Vorgabe).
 *
 * Erforderlicher Abstand zweier Anlagen in Richtung φ (Kompasswinkel der
 * Verbindungslinie):
 *   d(φ) = Dmin + (Dmax − Dmin) · w(φ),
 * Dmin = Abstand ohne Wind (spacingAcross · D), Dmax = Abstand in
 * Hauptwindrichtung (spacingAlong · D).
 *
 * w(φ) aus der jetzigen (gedrehten/geschärften) Rose: Ertragsanteil je
 * 10°-Sektor e ∝ Häufigkeit · Verhältnis³ (wie dirs() in windmodel.ts),
 * achsensymmetrisch e(φ) + e(φ+180°) (Nachlauf wirkt stromauf und stromab),
 * mit einem Dreiecksfenster über ±20° geglättet und auf max w = 1
 * normiert. Gleichmäßige Rose: w ≡ 1, also ein Kreis mit Radius Dmax.
 *
 * Reine Funktionen ohne Abhängigkeiten, damit Worker und Oberfläche
 * (Kartenumriss, Windrose) dieselbe Form zeichnen.
 */

const NS = 36;

/** Rose drehen (Grad, im Uhrzeigersinn) und schärfen wie im Optimierer. */
export function processRose(freq: number[], ratio: number[], rotate: number, sharpen: number): { freq: number[]; ratio: number[] } {
	const n = freq.length;
	const rot = rotate / 10;
	const at = (arr: number[], pos: number) => {
		const p = ((pos % n) + n) % n;
		const i = Math.floor(p);
		const t = p - i;
		return arr[i] * (1 - t) + arr[(i + 1) % n] * t;
	};
	let f = Array.from({ length: n }, (_, k) => Math.pow(Math.max(at(freq, k - rot), 1e-9), sharpen));
	const fs = f.reduce((a, b) => a + b, 0);
	f = f.map((v) => v / fs);
	return { freq: f, ratio: Array.from({ length: n }, (_, k) => at(ratio, k - rot)) };
}

/** Gewicht w je 10°-Sektor (0..1, max 1), aus bereits gedrehter/geschärfter Rose. */
export function roseSpacingWeights(freq: number[], ratio: number[]): Float64Array {
	const e = freq.map((f, k) => f * ratio[k] ** 3);
	const sym = e.map((v, k) => v + e[(k + NS / 2) % NS]);
	// Dreieck über ±20° (±2 Sektoren)
	const K = [1, 2, 3, 2, 1];
	const w = new Float64Array(NS);
	for (let k = 0; k < NS; k++) {
		let s = 0;
		for (let j = -2; j <= 2; j++) s += K[j + 2] * sym[(k + j + NS) % NS];
		w[k] = s / 9;
	}
	let mx = 0;
	for (const v of w) mx = Math.max(mx, v);
	for (let k = 0; k < NS; k++) w[k] = mx > 0 ? Math.max(0, w[k] / mx) : 1;
	return w;
}

/** w in Richtung φ (Kompassgrad), linear zwischen den Sektormitten. */
export function weightAt(w: Float64Array, deg: number): number {
	const p = ((((deg / 10) % NS) + NS) % NS);
	const i = Math.floor(p);
	const t = p - i;
	return w[i] * (1 - t) + w[(i + 1) % NS] * t;
}

/** Erforderlicher Abstand (m) in Richtung φ. */
export function requiredDistance(w: Float64Array, deg: number, dMin: number, dMax: number): number {
	return dMin + (dMax - dMin) * weightAt(w, deg);
}

/** Kompasswinkel (Grad) der Verbindung dx (Ost), dy (Nord). */
export function bearingDeg(dx: number, dy: number): number {
	return (Math.atan2(dx, dy) * 180) / Math.PI;
}
