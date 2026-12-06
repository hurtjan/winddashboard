/**
 * Lärmgrenzen als Nebenbedingung des Optimierers (läuft im Worker).
 *
 * Gerechnet wie im Reiter „Lärm“ (noise.ts noiseField): Interimsverfahren,
 * Schallleistung aus dem Wind der Lärm-Einstellungen, Empfänger 5 m über
 * Grund, Geländeabschirmung wie dort (Umweg über ein 100-m-Knotengitter,
 * bilinear auf die 25-m-Zellen), Bestand mit Ersatzwerten, wenn
 * eingeschaltet. Empfänger sind die Quellzellen Siedlung und Häuser im Grünen
 * (receptors.ts, wie die Quellen-Ansicht).
 *
 * Effizient: Je Anlage wird ihr Beitrag (Energie) an allen Empfängerzellen in
 * Reichweite einmal als dünnes Feld berechnet (ids + e) und in einer Summe je
 * Empfänger inkrementell addiert bzw. abgezogen; ein Zähler hält, wie viele
 * Empfänger über ihrer Grenze liegen. Den Umweg je Knoten merkt sich das
 * Modell je auf 100 m gerundeter Anlagenposition (die Abschirmung ändert sich
 * auf 100 m kaum; Abstand und Luftdämpfung bleiben exakt).
 */
import { A_GR, NOISE_DMAX, RECEIVER_H, SHIELD_DMAX, cellX, cellY, detour, shieldedSpec, type FieldGrid } from './noise';
import { RX_SIEDLUNG, type Receptors } from './receptors';

/** Grenzen in dB(A), null = aus */
export interface NoiseLimits {
	siedlung: number | null;
	hig: number | null;
}

/** Beitrag einer Anlage: Empfänger-Nummern und Energie (linear) */
export interface NoiseContrib {
	ids: Int32Array;
	e: Float32Array;
}

/** Quelle für einen Beitrag */
export interface LimitSource {
	x: number;
	y: number;
	/** Nabenhöhe über Grund */
	hub: number;
	lw: number;
	dmax: number;
}

const F = 4; // Knotengitter = 4 Feldzellen (100 m), wie shieldGrid
const BUCKET = 1000;
/** Toleranz über einer schon durch fixe Anlagen/Bestand überschrittenen Grenze (0,1 dB) */
export const FIXED_TOL = 10 ** (0.1 / 10);

export class NoiseLimitModel {
	readonly n: number;
	readonly x: Float64Array;
	readonly y: Float64Array;
	readonly zr: Float64Array;
	/** 1 Siedlung, 2 Haus im Grünen */
	readonly kind: Uint8Array;
	/** Grenze als Energie je Empfänger (Infinity = keine) */
	readonly capLim: Float64Array;
	private buckets = new Map<number, Int32Array>();
	private cw: number;
	private ch: number;
	private shieldCache = new Map<string, Float32Array>();
	private contribCache = new Map<string, NoiseContrib>();
	/** gerechnete Beiträge (für Laufzeitangaben) */
	computed = 0;

	constructor(
		private g: FieldGrid,
		rx: Receptors,
		private terrain: (x: number, y: number) => number,
		readonly limits: NoiseLimits,
		private opts: { gelaende: boolean; box?: [number, number, number, number]; reach?: number; quant?: number }
	) {
		const reach = opts.reach ?? NOISE_DMAX;
		const ids: number[] = [];
		const b = opts.box;
		for (let i = 0; i < rx.kind.length; i++) {
			if (!rx.kind[i]) continue;
			if (b) {
				const c = i % g.w, r = (i - c) / g.w;
				const x = cellX(g, c), y = cellY(g, r);
				const dx = Math.max(b[0] - x, 0, x - b[2]), dy = Math.max(b[1] - y, 0, y - b[3]);
				if (dx * dx + dy * dy > reach * reach) continue;
			}
			ids.push(i);
		}
		this.n = ids.length;
		this.x = new Float64Array(this.n);
		this.y = new Float64Array(this.n);
		this.zr = new Float64Array(this.n);
		this.kind = new Uint8Array(this.n);
		this.capLim = new Float64Array(this.n);
		const cell = new Int32Array(this.n);
		const lists = new Map<number, number[]>();
		const capS = limits.siedlung == null ? Infinity : 10 ** (limits.siedlung / 10);
		const capH = limits.hig == null ? Infinity : 10 ** (limits.hig / 10);
		ids.forEach((i, k) => {
			const c = i % g.w, r = (i - c) / g.w;
			this.x[k] = cellX(g, c);
			this.y[k] = cellY(g, r);
			this.zr[k] = terrain(this.x[k], this.y[k]) + RECEIVER_H;
			this.kind[k] = rx.kind[i];
			this.capLim[k] = rx.kind[i] === RX_SIEDLUNG ? capS : capH;
			cell[k] = i;
			const key = this.bkey(this.x[k], this.y[k]);
			let l = lists.get(key);
			if (!l) lists.set(key, (l = []));
			l.push(k);
		});
		this.cell = cell;
		for (const [k, l] of lists) this.buckets.set(k, Int32Array.from(l));
		this.cw = Math.ceil(g.w / F) + 1;
		this.ch = Math.ceil(g.h / F) + 1;
	}
	/** Feldzelle je Empfänger */
	readonly cell: Int32Array;

	private bkey(x: number, y: number) {
		return Math.floor(x / BUCKET) * 100003 + Math.floor(y / BUCKET);
	}

	get active(): boolean {
		return this.limits.siedlung != null || this.limits.hig != null;
	}

	/** Umweg am Knoten (C, R) von der (gerundeten) Quelle; −1 = freie Sicht oder zu weit */
	private nodeZ(tab: Float32Array, C: number, R: number, sx: number, sy: number, sz: number, dmax: number): number {
		if (C >= this.cw || R >= this.ch) return -1;
		const k = R * this.cw + C;
		let v = tab[k];
		if (v === v) return v; // nicht NaN: schon gerechnet
		const g = this.g;
		const x = cellX(g, C * F), y = cellY(g, R * F);
		if (Math.hypot(x - sx, y - sy) > dmax + F * g.cs) v = -1;
		else {
			const c = Math.min(g.w - 1, C * F), r = Math.min(g.h - 1, R * F);
			const zr = this.terrain(cellX(g, c), cellY(g, r)) + RECEIVER_H;
			v = detour(this.terrain, sx, sy, sz, x, y, zr, 100);
		}
		tab[k] = v;
		return v;
	}

	/**
	 * Beitrag einer Quelle an allen Empfängern in Reichweite (gecacht je
	 * Position). exact: Abschirmung von der genauen Position statt der auf
	 * 100 m gerundeten (Schlussprüfung, deckt sich mit dem Lärm-Reiter).
	 */
	contrib(s: LimitSource, exact = false): NoiseContrib {
		const key = `${exact ? 'x' : ''}${s.x.toFixed(1)},${s.y.toFixed(1)},${s.hub},${s.lw},${s.dmax}`;
		const hit = this.contribCache.get(key);
		if (hit) {
			this.contribCache.delete(key);
			this.contribCache.set(key, hit);
			return hit;
		}
		const c = this.compute(s, exact);
		this.contribCache.set(key, c);
		if (this.contribCache.size > 200) this.contribCache.delete(this.contribCache.keys().next().value as string);
		return c;
	}

	private compute(s: LimitSource, exact: boolean): NoiseContrib {
		this.computed++;
		const g = this.g;
		const zs = this.terrain(s.x, s.y) + s.hub;
		const w0 = 10 ** ((s.lw - 11 - A_GR) / 10);
		const dmax2 = s.dmax * s.dmax;
		const shD = Math.min(SHIELD_DMAX, s.dmax);
		let tab: Float32Array | null = null;
		let qx = s.x, qy = s.y, qz = zs;
		if (this.opts.gelaende) {
			const q = exact ? 0 : (this.opts.quant ?? 100);
			if (q > 0) {
				qx = Math.round(s.x / q) * q;
				qy = Math.round(s.y / q) * q;
				qz = this.terrain(qx, qy) + s.hub;
			}
			const sk = `${qx},${qy},${s.hub},${shD}`;
			tab = this.shieldCache.get(sk) ?? null;
			if (!tab) {
				tab = new Float32Array(this.cw * this.ch).fill(NaN);
				this.shieldCache.set(sk, tab);
				if (this.shieldCache.size > 300) this.shieldCache.delete(this.shieldCache.keys().next().value as string);
			} else {
				this.shieldCache.delete(sk);
				this.shieldCache.set(sk, tab);
			}
		}
		const shReach2 = (shD + 2 * F * g.cs) ** 2;
		const ids: number[] = [];
		const es: number[] = [];
		const b0x = Math.floor((s.x - s.dmax) / BUCKET), b1x = Math.floor((s.x + s.dmax) / BUCKET);
		const b0y = Math.floor((s.y - s.dmax) / BUCKET), b1y = Math.floor((s.y + s.dmax) / BUCKET);
		for (let bx = b0x; bx <= b1x; bx++)
			for (let by = b0y; by <= b1y; by++) {
				const list = this.buckets.get(bx * 100003 + by);
				if (!list) continue;
				for (let q = 0; q < list.length; q++) {
					const k = list[q];
					const dx = this.x[k] - s.x, dy = this.y[k] - s.y;
					const h2 = dx * dx + dy * dy;
					if (h2 > dmax2) continue;
					const dz = zs - this.zr[k];
					const d2 = h2 + dz * dz;
					const d = Math.sqrt(d2);
					let frac = 0, zz = 0;
					if (tab && h2 <= shReach2) {
						// wie noiseField: Anteil abgeschirmter Knoten und mittlerer Umweg, bilinear
						const i = this.cell[k];
						const c = i % g.w, r = (i - c) / g.w;
						const C = Math.floor(c / F), R = Math.floor(r / F);
						const tx = (c - C * F) / F, ty = (r - R * F) / F;
						const z00 = this.nodeZ(tab, C, R, qx, qy, qz, shD);
						const z01 = this.nodeZ(tab, C + 1, R, qx, qy, qz, shD);
						const z10 = this.nodeZ(tab, C, R + 1, qx, qy, qz, shD);
						const z11 = this.nodeZ(tab, C + 1, R + 1, qx, qy, qz, shD);
						const w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty;
						if (z00 > 0) (frac += w00), (zz += w00 * z00);
						if (z01 > 0) (frac += w01), (zz += w01 * z01);
						if (z10 > 0) (frac += w10), (zz += w10 * z10);
						if (z11 > 0) (frac += w11), (zz += w11 * z11);
						if (frac > 1e-6) zz /= frac;
					}
					ids.push(k);
					es.push((w0 / d2) * shieldedSpec(d, frac, zz));
				}
			}
		return { ids: Int32Array.from(ids), e: Float32Array.from(es) };
	}

	/** Pegel (dB) aus Energie */
	static db(e: number): number | null {
		return e > 0 ? 10 * Math.log10(e) : null;
	}
}

/** Summe je Empfänger und Zahl der Empfänger über der Grenze, inkrementell. */
export class NoiseState {
	E: Float64Array;
	/** Empfänger über der Grenze: Siedlung, Häuser im Grünen */
	overS = 0;
	overH = 0;
	constructor(
		readonly m: NoiseLimitModel,
		public cap: Float64Array = m.capLim
	) {
		this.E = new Float64Array(m.n);
	}

	clone(): NoiseState {
		const c = new NoiseState(this.m, this.cap);
		c.E = this.E.slice();
		c.overS = this.overS;
		c.overH = this.overH;
		return c;
	}

	get over(): number {
		return this.overS + this.overH;
	}

	apply(c: NoiseContrib | null, sign: 1 | -1) {
		if (!c) return;
		const { E, cap } = this;
		const kind = this.m.kind;
		for (let q = 0; q < c.ids.length; q++) {
			const k = c.ids[q];
			const was = E[k] > cap[k];
			E[k] += sign * c.e[q];
			const now = E[k] > cap[k];
			if (was !== now) {
				const d = now ? 1 : -1;
				if (kind[k] === RX_SIEDLUNG) this.overS += d;
				else this.overH += d;
			}
		}
	}

	/** Neue Grenzen (z. B. Toleranz für fixe Anlagen), Zähler neu */
	setCap(cap: Float64Array) {
		this.cap = cap;
		this.recount();
	}

	recount() {
		this.overS = this.overH = 0;
		for (let k = 0; k < this.E.length; k++)
			if (this.E[k] > this.cap[k]) {
				if (this.m.kind[k] === RX_SIEDLUNG) this.overS++;
				else this.overH++;
			}
	}

	/** Höchster Pegel je Kategorie (dB(A)), null ohne Beitrag */
	maxDb(): { siedlung: number | null; hig: number | null; atS: number; atH: number } {
		let ms = 0, mh = 0, atS = -1, atH = -1;
		for (let k = 0; k < this.E.length; k++) {
			const e = this.E[k];
			if (this.m.kind[k] === RX_SIEDLUNG) {
				if (e > ms) (ms = e), (atS = k);
			} else if (e > mh) (mh = e), (atH = k);
		}
		return { siedlung: NoiseLimitModel.db(ms), hig: NoiseLimitModel.db(mh), atS, atH };
	}
}
