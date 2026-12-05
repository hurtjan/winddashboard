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
 *
 * Sichtprüfung (Vorgabe an): Ein Treffer zählt nur, wenn der Strahl
 * Empfänger → Sonne zwischen Empfänger und Rotor nicht im Gelände verläuft.
 * Abgetastet alle `VIS_STEP` m (Auflösung des Geländes `H`, 100 m) bis
 * eine Zelle vor dem Rotor; Gelände = Zellwert des Rechengitters (bilinear
 * aus `H`). Abgetastet wird nur, bis der Strahl über dem höchsten Gelände
 * im Umkreis der Anlage liegt (liegt schon der Empfänger darüber, gar nicht).
 */
import type { SunTable } from './sun';
import type { FieldGrid } from './noise';

export const SHADOW_R = 86; // m, halber Rotordurchmesser V172
export const SHADOW_RANGE = 2000; // m
export const SHADOW_RECV_H = 2; // m über Grund
/** Abtastschritt der Sichtprüfung (m), wie die Auflösung von H */
export const VIS_STEP = 100;

export interface ShadowSource {
	x: number;
	y: number;
	/** Nabe über Meer */
	z: number;
	/** Rotorradius (m), Vorgabe SHADOW_R */
	R?: number;
	/** Bestandsanlage (nur für die getrennte Anzeige) */
	ex?: boolean;
}

export interface ShadowOpts {
	R?: number;
	rangeM?: number;
	recvH?: number;
	aborted?: () => boolean;
	tick?: () => Promise<void>;
	/** Schritte zwischen zwei tick()-Aufrufen */
	chunk?: number;
	/** Sichtprüfung durch Gelände (Vorgabe an) */
	visibility?: boolean;
	/**
	 * Bestandsanlagen (ex) nur auf Zellen rechnen, die eine eigene Anlage
	 * beschatten kann (Grobrechnung, siehe ownFootprint). Ohne: überall.
	 */
	exNearOwn?: boolean;
}

/** Grobraster der Maske „von eigenen Anlagen beschattbar“ (Vielfaches der Zelle) */
export const FOOTPRINT_F = 4;

export interface ShadowResult {
	/** beschattete Zeitschritte je Zelle (× stepMin = Minuten/Jahr) */
	steps: Uint32Array;
	/** höchste Zahl beschatteter Schritte an einem Tag */
	maxDay: Uint16Array;
	stepMin: number;
	/** mit exNearOwn: Zellen, auf denen der Bestand gerechnet wurde (1) */
	exMask?: Uint8Array;
	/** tatsächlich gerechnete Bestandsanlagen */
	exUsed: number;
}

/**
 * Feld über dem Gitter g. zg: Gelände über Meer je Zelle.
 * Gibt null zurück, wenn abgebrochen.
 */
export async function shadowField(g: FieldGrid, zg: Float32Array, src: ShadowSource[], sun: SunTable, o: ShadowOpts = {}): Promise<ShadowResult | null> {
	const R0 = o.R ?? SHADOW_R;
	const vis = o.visibility ?? true;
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
	const range2 = range * range;
	const Rmax = src.reduce((a, s) => Math.max(a, s.R ?? R0), R0);
	// lokales Gelände-Min/Max im Fenster ±(R + cs)
	const kw = Math.ceil(Rmax / cs) + 1;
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
	// Bestand nur, wo eigene Anlagen Schatten werfen können: Maske + Spaltenbereich je Zeile
	let mask: Uint8Array | null = null;
	const mLo = new Int32Array(h).fill(w), mHi = new Int32Array(h).fill(-1);
	const skip = new Uint8Array(src.length);
	if (o.exNearOwn && src.some((s) => s.ex)) {
		mask = await ownFootprint(g, zg, src.filter((s) => !s.ex), sun, { R: R0, rangeM: range, recvH });
		if (!mask) mask = new Uint8Array(n);
		for (let r = 0; r < h; r++)
			for (let c = 0; c < w; c++)
				if (mask[r * w + c]) {
					if (c < mLo[r]) mLo[r] = c;
					mHi[r] = c;
				}
		// Bestandsanlagen ohne Maskenzelle in Reichweite ganz auslassen
		src.forEach((s, t) => {
			if (!s.ex) return;
			const r0 = Math.max(0, Math.floor((g.y0 - s.y - range) / cs)), r1 = Math.min(h - 1, Math.ceil((g.y0 - s.y + range) / cs));
			const ca = Math.floor((s.x - range - g.x0) / cs), cb = Math.ceil((s.x + range - g.x0) / cs);
			for (let r = r0; r <= r1; r++) if (mHi[r] >= 0 && mHi[r] >= ca && mLo[r] <= cb) return;
			skip[t] = 1;
		});
	}
	const cellOf = (x: number, y: number) => {
		const c = Math.floor((x - g.x0) / cs);
		const r = Math.floor((g.y0 - y) / cs);
		return c < 0 || r < 0 || c >= w || r >= h ? -1 : r * w + c;
	};
	const zAt = (x: number, y: number) => {
		const i = cellOf(x, y);
		return i < 0 ? -Infinity : zg[i];
	};
	// Sichtprüfung schneller: Geländemaximum im Fenster ±(1,5·VIS_STEP + Zelle).
	// Je Abschnitt aus 4 Abtastpunkten erst gegen dieses Maximum prüfen; nur wenn der
	// Strahl dort nicht sicher darüber liegt, die 4 Punkte einzeln (Ergebnis wie blocked()).
	const zMax = vis ? localMinMax(zg, w, h, Math.ceil((1.5 * VIS_STEP) / cs) + 2)[1] : zg;
	const blockedFast = (x: number, y: number, z: number, dx: number, dy: number, tanh: number, len: number, top: number) => {
		const end = Math.min(len, (top - z) / tanh);
		for (let s0 = 0; s0 + VIS_STEP < end; s0 += 4 * VIS_STEP) {
			const m = s0 + 2.5 * VIS_STEP;
			const i = cellOf(x + dx * m, y + dy * m);
			if (i >= 0 && zMax[i] <= z + (s0 + VIS_STEP) * tanh) continue;
			for (let s = s0 + VIS_STEP; s <= s0 + 4 * VIS_STEP && s < end; s += VIS_STEP) if (zAt(x + dx * s, y + dy * s) > z + s * tanh) return true;
		}
		return false;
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
		const day = sun.day[k];
		for (let t = 0; t < src.length; t++) {
			if (skip[t]) continue;
			const s = src[t];
			const R = s.R ?? R0;
			const R2 = R * R;
			const vert = R / ch;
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
			const msk = s.ex ? mask : null;
			for (let r = rA; r <= rB; r++) {
				if (msk && mHi[r] < 0) continue;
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
				let cA = Math.max(0, Math.ceil((s.x + lo - g.x0) / cs - 0.5));
				let cB = Math.min(w - 1, Math.floor((s.x + hi - g.x0) / cs - 0.5));
				if (msk) {
					if (cA < mLo[r]) cA = mLo[r];
					if (cB > mHi[r]) cB = mHi[r];
				}
				const row = r * w;
				for (let c = cA; c <= cB; c++) {
					const j = row + c;
					if (last[j] === k || (msk && !msk[j])) continue;
					const wx = s.x - (g.x0 + (c + 0.5) * cs), wy = -dy;
					const h2 = wx * wx + wy * wy;
					if (h2 > range2) continue;
					const wz = s.z - zg[j] - recvH;
					const tt = wx * sx + wy * sy + wz * sz;
					if (tt <= 0) continue;
					if (h2 + wz * wz - tt * tt >= R2) continue;
					const zc = zg[j] + recvH;
					if (vis && zc < tHi[t] - recvH && blockedFast(s.x - wx, s.y - wy, zc, sx / ch, sy / ch, tanh, tt * ch - cs, tHi[t] - recvH)) continue;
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
	return { steps, maxDay, stepMin: sun.stepMin, exMask: mask ?? undefined, exUsed: src.filter((s, t) => s.ex && !skip[t]).length };
}

/**
 * Zellen, die eine der Anlagen src überhaupt beschatten kann (ohne
 * Sichtprüfung): Rechnung auf einem um FOOTPRINT_F gröberen Raster mit um
 * eine Grobzelle vergrößertem Rotor, danach um eine Grobzelle erweitert und
 * auf das Feldraster übertragen. Gelände je Grobzelle = Minimum der Feinzellen
 * (Schatten fällt dort am weitesten). Kostet ≈ 1/10 der Feinrechnung.
 */
export async function ownFootprint(
	g: FieldGrid,
	zg: Float32Array,
	src: ShadowSource[],
	sun: SunTable,
	o: { R?: number; rangeM?: number; recvH?: number } = {}
): Promise<Uint8Array | null> {
	if (!src.length) return null;
	const F = FOOTPRINT_F;
	const C = g.cs * F;
	const gc: FieldGrid = { x0: g.x0, y0: g.y0, cs: C, w: Math.ceil(g.w / F), h: Math.ceil(g.h / F) };
	const zc = new Float32Array(gc.w * gc.h).fill(Infinity);
	for (let r = 0; r < g.h; r++)
		for (let c = 0; c < g.w; c++) {
			const k = Math.floor(r / F) * gc.w + Math.floor(c / F);
			if (zg[r * g.w + c] < zc[k]) zc[k] = zg[r * g.w + c];
		}
	const R0 = o.R ?? SHADOW_R;
	const big = src.map((s) => ({ ...s, R: (s.R ?? R0) + C, ex: false }));
	const rc = await shadowField(gc, zc, big, sun, { R: R0 + C, rangeM: (o.rangeM ?? SHADOW_RANGE) + C, recvH: o.recvH, visibility: false });
	if (!rc) return null;
	// um eine Grobzelle erweitern
	const mc = new Uint8Array(gc.w * gc.h);
	for (let r = 0; r < gc.h; r++)
		for (let c = 0; c < gc.w; c++) {
			if (!rc.steps[r * gc.w + c]) continue;
			for (let dr = -1; dr <= 1; dr++)
				for (let dc = -1; dc <= 1; dc++) {
					const rr = r + dr, cc = c + dc;
					if (rr >= 0 && cc >= 0 && rr < gc.h && cc < gc.w) mc[rr * gc.w + cc] = 1;
				}
		}
	const m = new Uint8Array(g.w * g.h);
	for (let r = 0; r < g.h; r++)
		for (let c = 0; c < g.w; c++) m[r * g.w + c] = mc[Math.floor(r / F) * gc.w + Math.floor(c / F)];
	return m;
}

/**
 * Liegt der Strahl ab (x, y, z) in Richtung (dx, dy) (horizontal, Einheitsvektor),
 * Steigung tanh, bis zur horizontalen Länge len irgendwo unter dem Gelände?
 */
export function blocked(
	x: number,
	y: number,
	z: number,
	dx: number,
	dy: number,
	tanh: number,
	len: number,
	terrain: (x: number, y: number) => number,
	top = Infinity
): boolean {
	// über top (höchstes Gelände im Umkreis) kann nichts mehr verdecken
	const end = Math.min(len, (top - z) / tanh);
	for (let s = VIS_STEP; s < end; s += VIS_STEP) if (terrain(x + dx * s, y + dy * s) > z + s * tanh) return true;
	return false;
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
 * höchste Schritte an einem Tag, Schritte je Anlage, Schritte mit Schatten
 * einer Bestandsanlage. terrain: Gelände für die Sichtprüfung (ohne = keine).
 */
export function shadowAt(
	x: number,
	y: number,
	zGround: number,
	src: ShadowSource[],
	sun: SunTable,
	o: ShadowOpts & { terrain?: (x: number, y: number) => number; cs?: number } = {}
) {
	const R0 = o.R ?? SHADOW_R;
	const range2 = (o.rangeM ?? SHADOW_RANGE) ** 2;
	const pz = zGround + (o.recvH ?? SHADOW_RECV_H);
	const per = new Array(src.length).fill(0);
	const near = src.map((s) => (s.x - x) ** 2 + (s.y - y) ** 2 <= range2);
	const vis = (o.visibility ?? true) && o.terrain;
	let total = 0, exSteps = 0, ownSteps = 0, maxDay = 0, cur = 0, curDay = -1;
	for (let k = 0; k < sun.n; k++) {
		let hit = false, hitEx = false, hitOwn = false;
		const sx = sun.sx[k], sy = sun.sy[k], sz = sun.sz[k];
		const ch = Math.hypot(sx, sy);
		for (let t = 0; t < src.length; t++) {
			if (!near[t]) continue;
			const s = src[t];
			const wx = s.x - x, wy = s.y - y, wz = s.z - pz;
			const tt = wx * sx + wy * sy + wz * sz;
			if (tt <= 0) continue;
			if (wx * wx + wy * wy + wz * wz - tt * tt >= (s.R ?? R0) ** 2) continue;
			if (vis && ch > 1e-6 && blocked(x, y, pz, sx / ch, sy / ch, sz / ch, tt * ch - (o.cs ?? 25), o.terrain!)) continue;
			per[t]++;
			hit = true;
			if (s.ex) hitEx = true;
			else hitOwn = true;
		}
		if (!hit) continue;
		total++;
		if (hitEx) exSteps++;
		if (hitOwn) ownSteps++;
		if (sun.day[k] !== curDay) {
			curDay = sun.day[k];
			cur = 0;
		}
		cur++;
		if (cur > maxDay) maxDay = cur;
	}
	return { steps: total, exSteps, ownSteps, maxDaySteps: maxDay, perTurbine: per as number[] };
}
