/**
 * Exakte euklidische Distanztransformation (Felzenszwalb & Huttenlocher 2012,
 * „Distance Transforms of Sampled Functions"): zwei eindimensionale Durchgänge
 * über die untere Hüllkurve von Parabeln, linear in der Zellzahl.
 *
 * Ergebnis sind QUADRIERTE Abstände in Zellen zur nächsten Quellzelle. Eine
 * Zelle liegt in der Zone, wenn `d² ≤ (abstand / pixel)²` — dieselbe Regel wie
 * der Kreiskern des Produzenten (pipeline/kern/distance_engine.py), daher
 * zellgenau gleich.
 */

export const EDT_INF = 1e20;

/** Puffer, einmal je Worker angelegt und wiederverwendet. */
let fBuf = new Float64Array(0);
let dBuf = new Float64Array(0);
let zBuf = new Float64Array(0);
let vBuf = new Int32Array(0);
let tmpBuf = new Float64Array(0);

function ensure(n: number) {
	if (fBuf.length >= n) return;
	fBuf = new Float64Array(n);
	dBuf = new Float64Array(n);
	zBuf = new Float64Array(n + 1);
	vBuf = new Int32Array(n);
}

/** 1D-Transformation von f[0..n) nach d[0..n). */
function dt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array) {
	// Nur endliche Werte tragen eine Parabel bei; „unendlich" würde in der
	// Schnittpunktformel die Genauigkeit zerstören.
	let k = -1;
	for (let q = 0; q < n; q++) {
		const fq = f[q];
		if (fq >= EDT_INF) continue;
		const hq = fq + q * q;
		for (;;) {
			if (k < 0) {
				k = 0;
				v[0] = q;
				z[0] = -Infinity;
				z[1] = Infinity;
				break;
			}
			const vk = v[k];
			const s = (hq - (f[vk] + vk * vk)) / (2 * q - 2 * vk);
			if (s <= z[k]) {
				k--;
				continue;
			}
			k++;
			v[k] = q;
			z[k] = s;
			z[k + 1] = Infinity;
			break;
		}
	}
	if (k < 0) {
		for (let q = 0; q < n; q++) d[q] = EDT_INF;
		return;
	}
	k = 0;
	for (let q = 0; q < n; q++) {
		while (z[k + 1] < q) k++;
		const dq = q - v[k];
		d[q] = dq * dq + f[v[k]];
	}
}

/**
 * Quadrierte Distanz zur nächsten Zelle mit `src[i] !== 0`.
 * `out` wird gefüllt (Float32, Länge w·h) und zurückgegeben.
 */
export function edtSquared(
	src: ArrayLike<number>,
	w: number,
	h: number,
	out: Float32Array = new Float32Array(w * h)
): Float32Array {
	ensure(Math.max(w, h));
	if (tmpBuf.length < w * h) tmpBuf = new Float64Array(w * h);
	const tmp = tmpBuf;
	// Spalten
	for (let x = 0; x < w; x++) {
		let any = false;
		for (let y = 0; y < h; y++) {
			const s = src[y * w + x] !== 0;
			fBuf[y] = s ? 0 : EDT_INF;
			any ||= s;
		}
		if (!any) {
			for (let y = 0; y < h; y++) tmp[y * w + x] = EDT_INF;
			continue;
		}
		dt1d(fBuf, h, dBuf, vBuf, zBuf);
		for (let y = 0; y < h; y++) tmp[y * w + x] = dBuf[y];
	}
	// Zeilen
	for (let y = 0; y < h; y++) {
		const row = y * w;
		let any = false;
		for (let x = 0; x < w; x++) {
			const t = tmp[row + x];
			fBuf[x] = t;
			any ||= t < EDT_INF;
		}
		if (!any) {
			out.fill(EDT_INF, row, row + w);
			continue;
		}
		dt1d(fBuf, w, dBuf, vBuf, zBuf);
		for (let x = 0; x < w; x++) out[row + x] = dBuf[x];
	}
	return out;
}

/** Brute-Force-Referenz für Tests. */
export function edtSquaredBrute(src: ArrayLike<number>, w: number, h: number): Float32Array {
	const out = new Float32Array(w * h).fill(EDT_INF);
	const pts: number[] = [];
	for (let i = 0; i < w * h; i++) if (src[i]) pts.push(i % w, Math.floor(i / w));
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			let best = EDT_INF;
			for (let p = 0; p < pts.length; p += 2) {
				const dx = x - pts[p];
				const dy = y - pts[p + 1];
				const d = dx * dx + dy * dy;
				if (d < best) best = d;
			}
			out[y * w + x] = best;
		}
	return out;
}
