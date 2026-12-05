/**
 * Astronomisch möglicher Schattenwurf (Worst Case, Modellrechnung).
 *
 * Annahmen wie in Schattengutachten für den „astronomisch maximal möglichen“
 * Schatten: Sonne scheint immer, Anlage dreht immer, Rotorscheibe steht
 * senkrecht zur Sonne. Je Zeitschritt der Sonnentabelle (5 min, Sonnenhöhe
 * ≥ 3°) und Anlage ist ein Empfänger (Zellmitte, Gelände + 2 m) beschattet,
 * wenn der Strahl vom Empfänger zur Sonne im Abstand < R an der Nabe vorbei
 * geht und die Anlage horizontal höchstens `rangeM` entfernt ist.
 * Gleichzeitiger Schatten mehrerer Anlagen zählt einmal (je Zelle der letzte
 * gezählte Schritt).
 *
 * Grobeingrenzung je Schritt und Anlage: Auf ebenem Grund der Höhe z ist die
 * Schattenfläche eine Ellipse um u = (z_Nabe − z)/tan h (u entlang der
 * Schattenachse, weg von der Sonne), Länge ±R/sin h, Breite ±R. Mit dem
 * Geländebereich der Anlage (min/max im Umkreis) und dem lokalen min/max
 * (Fenster ±(R + Zelle)) entlang der Achse ergibt sich ein Rechteck
 * u ∈ [u0, u1], |v| < R; nur dessen Zellen werden exakt geprüft (jede einmal).
 */
import type { SunTable } from './sun';
import type { FieldGrid } from './noise';

export const SHADOW_R = 86; // m, halber Rotordurchmesser V172
export const SHADOW_RANGE = 2000; // m
export const SHADOW_RECV_H = 2; // m über Grund

export interface ShadowSource {
	x: number;
	y: number;
	/** Nabe über Meer */
	z: number;
}

export interface ShadowOpts {
	R?: number;
	rangeM?: number;
	recvH?: number;
	aborted?: () => boolean;
	tick?: () => Promise<void>;
	/** Schritte zwischen zwei tick()-Aufrufen */
	chunk?: number;
}

export interface ShadowResult {
	/** beschattete Zeitschritte je Zelle (× stepMin = Minuten/Jahr) */
	steps: Uint32Array;
	/** höchste Zahl beschatteter Schritte an einem Tag */
	maxDay: Uint16Array;
	stepMin: number;
}

/**
 * Feld über dem Gitter g. zg: Gelände über Meer je Zelle.
 * Gibt null zurück, wenn abgebrochen.
 */
export async function shadowField(g: FieldGrid, zg: Float32Array, src: ShadowSource[], sun: SunTable, o: ShadowOpts = {}): Promise<ShadowResult | null> {
	const R = o.R ?? SHADOW_R;
	const range = o.rangeM ?? SHADOW_RANGE;
	const recvH = o.recvH ?? SHADOW_RECV_H;
	const chunk = o.chunk ?? 2000;
	const { w, h, cs } = g;
	const n = w * h;
	const steps = new Uint32Array(n);
	const maxDay = new Uint16Array(n);
	const dayCnt = new Uint16Array(n);
	const dayOf = new Int16Array(n).fill(-1);
	const last = new Int32Array(n).fill(-1);
	const R2 = R * R;
	const range2 = range * range;
	// lokales Gelände-Min/Max im Fenster ±(R + cs)
	const kw = Math.ceil(R / cs) + 1;
	const [zLo, zHi] = localMinMax(zg, w, h, kw);
	// Geländebereich je Anlage im Umkreis
	const tLo: number[] = [], tHi: number[] = [];
	for (const s of src) {
		let lo = Infinity, hi = -Infinity;
		const c0 = Math.max(0, Math.floor((s.x - range - g.x0) / cs)), c1 = Math.min(w, Math.ceil((s.x + range - g.x0) / cs));
		const r0 = Math.max(0, Math.floor((g.y0 - s.y - range) / cs)), r1 = Math.min(h, Math.ceil((g.y0 - s.y + range) / cs));
		for (let r = r0; r < r1; r++)
			for (let c = c0; c < c1; c++) {
				const z = zg[r * w + c];
				if (z < lo) lo = z;
				if (z > hi) hi = z;
			}
		tLo.push(lo + recvH);
		tHi.push(hi + recvH);
	}
	const cellOf = (x: number, y: number) => {
		const c = Math.floor((x - g.x0) / cs);
		const r = Math.floor((g.y0 - y) / cs);
		return c < 0 || r < 0 || c >= w || r >= h ? -1 : r * w + c;
	};
	for (let k = 0; k < sun.n; k++) {
		if (o.tick && k % chunk === chunk - 1) {
			await o.tick();
			if (o.aborted?.()) return null;
		}
		const sx = sun.sx[k], sy = sun.sy[k], sz = sun.sz[k];
		const ch = Math.hypot(sx, sy);
		if (ch < 1e-6) continue;
		const ux = -sx / ch, uy = -sy / ch; // horizontal weg von der Sonne
		const vx = -uy, vy = ux; // quer
		const tanh = sz / ch;
		const vert = R / ch;
		const day = sun.day[k];
		for (let t = 0; t < src.length; t++) {
			const s = src[t];
			// grob aus dem Geländebereich der Anlage
			let ua = Math.max(-range, (s.z - tHi[t] - vert) / tanh);
			let ub = Math.min(range, (s.z - tLo[t] + vert) / tanh);
			if (ua > ub) continue;
			// fein entlang der Achse mit dem lokalen Min/Max
			let u0 = Infinity, u1 = -Infinity;
			for (let u = ua; u <= ub + cs; u += cs) {
				const uu = Math.min(u, ub);
				const ci = cellOf(s.x + ux * uu, s.y + uy * uu);
				const zl = s.z - uu * tanh;
				if (ci >= 0 && (zl < zLo[ci] + recvH - vert || zl > zHi[ci] + recvH + vert)) continue;
				if (uu < u0) u0 = uu;
				if (uu > u1) u1 = uu;
			}
			if (u0 > u1) continue;
			u0 -= cs;
			u1 += cs;
			// Zeilenweise: Zellmitten mit u ∈ [u0, u1], |v| < R
			const cu = [u0, u1, u1, u0], cv = [-R, -R, R, R];
			let ymin = Infinity, ymax = -Infinity;
			for (let q = 0; q < 4; q++) {
				const yy = s.y + uy * cu[q] + vy * cv[q];
				if (yy < ymin) ymin = yy;
				if (yy > ymax) ymax = yy;
			}
			const rA = Math.max(0, Math.ceil((g.y0 - ymax) / cs - 0.5));
			const rB = Math.min(h - 1, Math.floor((g.y0 - ymin) / cs - 0.5));
			for (let r = rA; r <= rB; r++) {
				const dy = g.y0 - (r + 0.5) * cs - s.y;
				// u = dx·ux + dy·uy ∈ [u0,u1]; v = dx·vx + dy·vy ∈ (−R, R)
				let lo = -Infinity, hi = Infinity;
				if (Math.abs(ux) > 1e-9) {
					const a = (u0 - dy * uy) / ux, b = (u1 - dy * uy) / ux;
					lo = Math.max(lo, Math.min(a, b));
					hi = Math.min(hi, Math.max(a, b));
				} else if (dy * uy < u0 || dy * uy > u1) continue;
				if (Math.abs(vx) > 1e-9) {
					const a = (-R - dy * vy) / vx, b = (R - dy * vy) / vx;
					lo = Math.max(lo, Math.min(a, b));
					hi = Math.min(hi, Math.max(a, b));
				} else if (Math.abs(dy * vy) >= R) continue;
				if (lo > hi) continue;
				const cA = Math.max(0, Math.ceil((s.x + lo - g.x0) / cs - 0.5));
				const cB = Math.min(w - 1, Math.floor((s.x + hi - g.x0) / cs - 0.5));
				const row = r * w;
				for (let c = cA; c <= cB; c++) {
					const j = row + c;
					if (last[j] === k) continue;
					const wx = s.x - (g.x0 + (c + 0.5) * cs), wy = -dy;
					const h2 = wx * wx + wy * wy;
					if (h2 > range2) continue;
					const wz = s.z - zg[j] - recvH;
					const tt = wx * sx + wy * sy + wz * sz;
					if (tt <= 0) continue;
					if (h2 + wz * wz - tt * tt >= R2) continue;
					last[j] = k;
					steps[j]++;
					if (dayOf[j] !== day) {
						if (dayCnt[j] > maxDay[j]) maxDay[j] = dayCnt[j];
						dayOf[j] = day;
						dayCnt[j] = 0;
					}
					dayCnt[j]++;
				}
			}
		}
	}
	for (let j = 0; j < n; j++) if (dayCnt[j] > maxDay[j]) maxDay[j] = dayCnt[j];
	return { steps, maxDay, stepMin: sun.stepMin };
}

/** Gleitendes Minimum und Maximum im Quadrat ±k Zellen (getrennt nach Zeilen/Spalten). */
function localMinMax(z: Float32Array, w: number, h: number, k: number): [Float32Array, Float32Array] {
	const run = (src: Float32Array, isMax: boolean) => {
		const tmp = new Float32Array(w * h);
		const out = new Float32Array(w * h);
		for (let r = 0; r < h; r++)
			for (let c = 0; c < w; c++) {
				let m = isMax ? -Infinity : Infinity;
				for (let d = Math.max(0, c - k); d <= Math.min(w - 1, c + k); d++) {
					const v = src[r * w + d];
					m = isMax ? (v > m ? v : m) : v < m ? v : m;
				}
				tmp[r * w + c] = m;
			}
		for (let c = 0; c < w; c++)
			for (let r = 0; r < h; r++) {
				let m = isMax ? -Infinity : Infinity;
				for (let d = Math.max(0, r - k); d <= Math.min(h - 1, r + k); d++) {
					const v = tmp[d * w + c];
					m = isMax ? (v > m ? v : m) : v < m ? v : m;
				}
				out[r * w + c] = m;
			}
		return out;
	};
	return [run(z, false), run(z, true)];
}

/**
 * Schatten an einem Punkt (exakt, alle Schritte × Anlagen): Schritte im Jahr,
 * höchste Schritte an einem Tag, Schritte je Anlage.
 */
export function shadowAt(x: number, y: number, zGround: number, src: ShadowSource[], sun: SunTable, o: ShadowOpts = {}) {
	const R2 = (o.R ?? SHADOW_R) ** 2;
	const range2 = (o.rangeM ?? SHADOW_RANGE) ** 2;
	const pz = zGround + (o.recvH ?? SHADOW_RECV_H);
	const per = new Array(src.length).fill(0);
	const near = src.map((s) => (s.x - x) ** 2 + (s.y - y) ** 2 <= range2);
	let total = 0, maxDay = 0, cur = 0, curDay = -1;
	for (let k = 0; k < sun.n; k++) {
		let hit = false;
		for (let t = 0; t < src.length; t++) {
			if (!near[t]) continue;
			const s = src[t];
			const wx = s.x - x, wy = s.y - y, wz = s.z - pz;
			const tt = wx * sun.sx[k] + wy * sun.sy[k] + wz * sun.sz[k];
			if (tt <= 0) continue;
			if (wx * wx + wy * wy + wz * wz - tt * tt >= R2) continue;
			per[t]++;
			hit = true;
		}
		if (!hit) continue;
		total++;
		if (sun.day[k] !== curDay) {
			curDay = sun.day[k];
			cur = 0;
		}
		cur++;
		if (cur > maxDay) maxDay = cur;
	}
	return { steps: total, maxDaySteps: maxDay, perTurbine: per as number[] };
}
