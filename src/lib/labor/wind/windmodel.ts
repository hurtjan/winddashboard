/**
 * Windradlabor (Stufe 2) und Ökonomie (Stufe 3), läuft im Worker.
 *
 * Ertrag je Anlage:
 *   E = 8760 h · g · Σ_d w_d · (1/B) Σ_b P(v_db · φ_d · (1 − Defizit_db))
 * mit 108 Richtungen (36 Sektoren zu 10°, je drei Teilrichtungen, damit
 * schmale Nachläufe nicht vom Sektorraster abhängen), B = 12 gleich
 * wahrscheinlichen Geschwindigkeitsstufen der Weibull-Verteilung je Sektor,
 * A_s = A · Verhältnis_s (ERA5) und dem Faktor g, der den Bruttoertrag
 * ohne Gelände exakt auf den Windatlas-Wert normiert (Plan §5: die Rose
 * verteilt nur auf Richtungen). Alle Anlagen teilen dieselbe Stufe b je
 * Richtung, d. h. sie sehen dasselbe Wetter.
 *
 * Nachlauf: siehe wake.ts; Ct der oberen Anlage bei ihrer ungestörten
 * Geschwindigkeit; mehrere Nachläufe als Quadratsumme überlagert (Vorgabe
 * seit 12/2026, wie PyWake SquaredSum), wahlweise linear (gekappt bei 1).
 * Höhenversatz: Abstand zur Nachlaufachse enthält die
 * Differenz der Nabenhöhen über Meer.
 *
 * Gelände (zuschaltbar): Abschattungswinkel gegen den Wind in den 2–3
 * ertragreichsten Sektoren (drei Strahlen, 100–3000 m). Wirkung je Sektor
 * φ = 1 − Stärke · min(1, Winkel/10°) · 0,5 — eine Annahme, kein Buchwert —,
 * danach durch das Gebietsmittel geteilt: im Mittel bleibt der Windatlas.
 */
import { openTiff } from '../core/rangeTiff';
import type { AreaModel, Piece } from '../core/model';
import { edtSquared } from '../core/edt';
import { fillPolygon, labelComponents, traceComponents, ringsToPolygons } from '../core/raster';
import { toLonLat } from '../core/grid';
import { toPhysical, windSkala, type RasterBand } from '../core/scaled';
import { REST_RGBA, WIND_BLOCKED, WIND_LEE, WIND_LOW } from '../ui/palette';
import { TURBINE, power, thrust, meanPowerWeibull, gamma } from './turbine';
import { gaussDeficit, jensenDeficit } from './wake';
import { roseSpacingWeights, requiredDistance, bearingDeg } from './spacing';
import type {
	Economy,
	EconomyResult,
	Evaluation,
	OptimizeProgress,
	Turbine,
	TurbineResult,
	WindInfo,
	WindSettings,
	OptimizeStep
} from './types';
import { existingKey, DEFAULT_NOISE, DEFAULT_NOISE_LIMIT, DEFAULT_PATTERN, type NoiseEval, type PatternResult } from './types';
import { ImpactModel, EXISTING, EX_NOISE_DMAX, NOISE_CELL } from './impact/field';
import { lwaAt, NOISE_DMAX } from './impact/noise';
import { NoiseLimitModel, NoiseState, FIXED_TOL, type NoiseContrib } from './impact/limit';

const NS = 36;
const SUB = 3;
const ND = NS * SUB;
const NB = 12;
const WIND_CELL = 100;
const TERRAIN_MARGIN_M = 3500;
const D = TURBINE.rotorM;
const HUB = TURBINE.hubM;
const RATED_MW = TURBINE.ratedKw / 1000;

/** Voreinstellungen der Ökonomie (Annahmen, siehe Plan §6). */
export const ECONOMY_PRESETS: Record<'niedrig' | 'mittel' | 'hoch', Economy> = {
	niedrig: { minFlh: 1800, fixShare: 1.0, parkDistM: 1500 },
	mittel: { minFlh: 2050, fixShare: 1.5, parkDistM: 1500 },
	hoch: { minFlh: 2500, fixShare: 2.5, parkDistM: 1500 }
};

interface Init {
	windTifUrl: string;
	rosesUrl: string;
	osmTurbines: [number, number][];
}

interface RoseFile {
	zellen: { lat: number; lon: number; freq: number[]; ratio: number[] }[];
}

/** Quantile der Weibull-Verteilung für Stufe b: (−ln(1−q))^(1/k). */
function quantileFactors(k: number): Float64Array {
	const q = new Float64Array(NB);
	for (let b = 0; b < NB; b++) q[b] = Math.pow(-Math.log(1 - (b + 0.5) / NB), 1 / k);
	return q;
}

interface Dirs {
	theta: Float64Array; // Grad, aus der der Wind kommt
	ux: Float64Array; // Richtung, in die der Wind weht (Ost)
	uy: Float64Array; // (Nord)
	w: Float64Array; // Gewicht (Summe 1)
	ratio: Float64Array;
	sector: Int32Array;
	mainDeg: number;
	top: number[]; // Sektoren mit dem meisten Ertrag
	freq: number[]; // je Sektor nach Drehen/Schärfen
	spacingW: Float64Array; // Gewicht der Abstandsform „Windrose“ je Sektor (spacing.ts)
}

export class WindModel {
	private sel!: Uint8Array;
	private selBox = { x0: 0, y0: 0, x1: 0, y1: 0 };
	private wc0 = 0;
	private wr0 = 0;
	private ww = 0;
	private wh = 0;
	private A!: Float32Array;
	private K!: Float32Array;
	private H!: Float32Array;
	private rose = { freq: new Array(NS).fill(1 / NS), ratio: new Array(NS).fill(1) };
	private osm: [number, number][] = [];
	private selCells = 0;
	private rotorD2: Float32Array | null = null;
	private cache = new Map<string, unknown>();
	private lastMaskKey = '';
	private impactM: ImpactModel | null = null;
	/** Lärmgrenzen während eines Optimierungslaufs (Grenzen mit Toleranz für fixe Anlagen, Zähler) */
	private noiseRun: NoiseRun | null = null;

	private constructor(private area: AreaModel) {}

	static async create(area: AreaModel, ids: number[], init: Init, zonen = false): Promise<WindModel> {
		const m = new WindModel(area);
		// Zuschnitt auf gewidmete Windkraftzonen: Optimierer und Platzieren nur dort
		m.sel = zonen ? area.cutToZones(area.selectionMask(ids)) : area.selectionMask(ids);
		m.initSelBox();
		m.osm = init.osmTurbines;
		await m.loadWind(init.windTifUrl);
		await m.loadRose(init.rosesUrl);
		return m;
	}

	/**
	 * Nur für Tests: ohne Netz, mit fester Auswahlmaske und gleichförmigem
	 * Wind (Weibull A, k, Geländehöhe H) über das ganze Fenster.
	 */
	static forTest(
		area: AreaModel,
		sel: Uint8Array,
		A: number,
		K: number,
		H: number,
		rose?: { freq: number[]; ratio: number[] },
		osm: [number, number][] = []
	): WindModel {
		const m = new WindModel(area);
		m.sel = sel;
		m.initSelBox();
		m.osm = osm;
		const f = WIND_CELL / area.meta.pixel_m;
		const win = area.data.win;
		const margin = Math.ceil(TERRAIN_MARGIN_M / WIND_CELL);
		m.wc0 = Math.floor(win.c0 / f) - margin;
		m.wr0 = Math.floor(win.r0 / f) - margin;
		m.ww = Math.ceil(win.c1 / f) + margin - m.wc0;
		m.wh = Math.ceil(win.r1 / f) + margin - m.wr0;
		const n = m.ww * m.wh;
		m.A = new Float32Array(n).fill(A);
		m.K = new Float32Array(n).fill(K);
		m.H = new Float32Array(n).fill(H);
		if (rose) m.rose = rose;
		return m;
	}

	private initSelBox() {
		const area = this.area;
		let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
		this.selCells = 0;
		for (let y = 0; y < area.h; y++)
			for (let x = 0; x < area.w; x++)
				if (this.sel[y * area.w + x]) {
					this.selCells++;
					if (x < x0) x0 = x;
					if (y < y0) y0 = y;
					if (x > x1) x1 = x;
					if (y > y1) y1 = y;
				}
		this.selBox = { x0, y0, x1: x1 + 1, y1: y1 + 1 };
	}

	/** Nur für Tests: Grund der Unzulässigkeit eines Standorts (wie in der Bewertung). */
	testSiteReason(x: number, y: number, s: WindSettings): string | null {
		return this.siteReason(x, y, s);
	}

	private async loadWind(url: string) {
		const meta = this.area.meta;
		const f = WIND_CELL / meta.pixel_m;
		const win = this.area.data.win;
		const margin = Math.ceil(TERRAIN_MARGIN_M / WIND_CELL);
		const c0 = Math.floor(win.c0 / f) - margin;
		const r0 = Math.floor(win.r0 / f) - margin;
		const c1 = Math.ceil(win.c1 / f) + margin;
		const r1 = Math.ceil(win.r1 / f) + margin;
		const tiff = await openTiff(url);
		const img = await tiff.getImage();
		const W = img.getWidth();
		const Hh = img.getHeight();
		const cc0 = Math.max(0, c0), rr0 = Math.max(0, r0), cc1 = Math.min(W, c1), rr1 = Math.min(Hh, r1);
		const ras = (await img.readRasters({ window: [cc0, rr0, cc1, rr1], samples: [0, 1, 2], interleave: false })) as unknown as RasterBand[];
		// Neue Dateien: uint16 skaliert (0 = keine Daten → NaN), Skalen in sandbox_wind.json; alte: float32
		let skalen: Record<string, number> | undefined;
		if (!(ras[0] instanceof Float32Array)) {
			try {
				skalen = ((await (await fetch(url.replace(/\.tif$/, '.json'))).json()) as { skalen?: Record<string, number> }).skalen;
			} catch {
				skalen = undefined;
			}
		}
		this.wc0 = cc0;
		this.wr0 = rr0;
		this.ww = cc1 - cc0;
		this.wh = rr1 - rr0;
		this.A = toPhysical(ras[0], windSkala(skalen, 'weibull_a'));
		this.K = toPhysical(ras[1], windSkala(skalen, 'weibull_k'));
		this.H = toPhysical(ras[2], windSkala(skalen, 'hoehe'));
	}

	private async loadRose(url: string) {
		const data = (await (await fetch(url)).json()) as RoseFile;
		const [cx, cy] = this.area.toXY((this.selBox.x0 + this.selBox.x1) / 2, (this.selBox.y0 + this.selBox.y1) / 2);
		const [lon, lat] = toLonLat(cx, cy);
		// Gewichtung der vier nächsten ERA5-Zellen nach inversem Abstand
		const near = data.zellen
			.map((z) => ({ z, d: Math.hypot((z.lon - lon) * Math.cos((lat * Math.PI) / 180), z.lat - lat) }))
			.sort((a, b) => a.d - b.d)
			.slice(0, 4);
		const freq = new Array(NS).fill(0);
		const sp = new Array(NS).fill(0);
		let wsum = 0;
		for (const { z, d } of near) {
			const w = 1 / Math.max(d, 1e-3) ** 2;
			wsum += w;
			for (let s = 0; s < NS; s++) {
				freq[s] += w * z.freq[s];
				sp[s] += w * z.freq[s] * z.ratio[s];
			}
		}
		for (let s = 0; s < NS; s++) {
			sp[s] = freq[s] > 0 ? sp[s] / freq[s] : 1;
			freq[s] /= wsum;
		}
		const fs = freq.reduce((a, b) => a + b, 0);
		// Verhältnis so normieren, dass Σ f·ratio = 1 (Mittel bleibt das des Atlas)
		const mean = freq.reduce((a, f, s) => a + f * sp[s], 0) / fs;
		this.rose = { freq: freq.map((f) => f / fs), ratio: sp.map((r) => r / mean) };
	}

	// --- Hilfen: Raster --------------------------------------------------
	/** Bilinear aus dem 100-m-Raster (Zellmitten). */
	private sample(arr: Float32Array, x: number, y: number): number {
		const meta = this.area.meta;
		const fx = (x - meta.origin[0]) / WIND_CELL - 0.5 - this.wc0;
		const fy = (meta.origin[1] - y) / WIND_CELL - 0.5 - this.wr0;
		const ix = Math.max(0, Math.min(this.ww - 2, Math.floor(fx)));
		const iy = Math.max(0, Math.min(this.wh - 2, Math.floor(fy)));
		const tx = Math.max(0, Math.min(1, fx - ix));
		const ty = Math.max(0, Math.min(1, fy - iy));
		const i = iy * this.ww + ix;
		const a = arr[i], b = arr[i + 1], c = arr[i + this.ww], d = arr[i + this.ww + 1];
		const v = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
		return Number.isFinite(v) ? v : Number.isFinite(a) ? a : 0;
	}

	/** Geländehöhe über Meer (100-m-Raster, bilinear), für Lärm und Schatten. */
	heightAt(x: number, y: number): number {
		return this.sample(this.H, x, y);
	}

	private cell25(x: number, y: number): number {
		const [cx, cy] = this.area.toWin(x, y);
		const c = Math.floor(cx);
		const r = Math.floor(cy);
		if (c < 0 || r < 0 || c >= this.area.w || r >= this.area.h) return -1;
		return r * this.area.w + c;
	}

	// --- Richtungen ------------------------------------------------------
	private dirs(s: WindSettings): Dirs {
		const key = `dirs|${s.roseRotate}|${s.roseSharpen}`;
		const hit = this.cache.get(key) as Dirs | undefined;
		if (hit) return hit;
		const rot = s.roseRotate / 10; // in Sektoren
		const at = (arr: number[], pos: number) => {
			const p = ((pos % NS) + NS) % NS;
			const i = Math.floor(p);
			const t = p - i;
			return arr[i] * (1 - t) + arr[(i + 1) % NS] * t;
		};
		let freq = Array.from({ length: NS }, (_, k) => at(this.rose.freq, k - rot));
		const ratio = Array.from({ length: NS }, (_, k) => at(this.rose.ratio, k - rot));
		freq = freq.map((f) => Math.pow(Math.max(f, 1e-9), s.roseSharpen));
		const fs = freq.reduce((a, b) => a + b, 0);
		freq = freq.map((f) => f / fs);
		const n = ND;
		const d: Dirs = {
			theta: new Float64Array(n),
			ux: new Float64Array(n),
			uy: new Float64Array(n),
			w: new Float64Array(n),
			ratio: new Float64Array(n),
			sector: new Int32Array(n),
			mainDeg: 0,
			top: [],
			freq,
			spacingW: roseSpacingWeights(freq, ratio)
		};
		for (let k = 0; k < NS; k++)
			for (let j = 0; j < SUB; j++) {
				const i = k * SUB + j;
				const th = k * 10 + (j - (SUB - 1) / 2) * (10 / SUB);
				const rad = (th * Math.PI) / 180;
				d.theta[i] = th;
				d.ux[i] = -Math.sin(rad);
				d.uy[i] = -Math.cos(rad);
				d.w[i] = freq[k] / SUB;
				d.ratio[i] = ratio[k];
				d.sector[i] = k;
			}
		// Ertragsanteil je Sektor ~ f · ratio³, geglättet über ±1 Sektor
		const e = freq.map((f, k) => f * ratio[k] ** 3);
		const sm = e.map((_, k) => e[(k + NS - 1) % NS] * 0.5 + e[k] + e[(k + 1) % NS] * 0.5);
		const main = sm.indexOf(Math.max(...sm));
		d.mainDeg = main * 10;
		const order = e.map((v, k) => [v, k]).sort((a, b) => b[0] - a[0]);
		const total = e.reduce((a, b) => a + b, 0);
		let acc = 0;
		for (const [v, k] of order) {
			d.top.push(k);
			acc += v;
			if (d.top.length >= 3 || (d.top.length >= 2 && acc > 0.35 * total)) break;
		}
		this.cache.set(key, d);
		return d;
	}

	// --- Gelände: Abschattungswinkel ------------------------------------
	/** Höchster Geländewinkel über Nabenhöhe gegen den Wind aus Sektor k (Grad). */
	private shelterAngle(x: number, y: number, k: number): number {
		const z0 = this.sample(this.H, x, y) + HUB;
		let best = -90;
		for (const off of [-4, 0, 4]) {
			const rad = ((k * 10 + off) * Math.PI) / 180;
			// Richtung, aus der der Wind kommt
			const dx = Math.sin(rad);
			const dy = Math.cos(rad);
			for (let dist = 100; dist <= 3000; dist += 100) {
				const h = this.sample(this.H, x + dx * dist, y + dy * dist);
				const a = Math.atan2(h - z0, dist);
				if (a > best) best = a;
			}
		}
		return (best * 180) / Math.PI;
	}

	private phiRaw(angleDeg: number, strength: number): number {
		return 1 - strength * Math.min(1, Math.max(0, angleDeg) / 10) * 0.5;
	}

	/** Gebietsmittel von φ je Top-Sektor (für die Normierung), auf 200-m-Stichprobe. */
	private phiMean(s: WindSettings, dirs: Dirs): Map<number, number> {
		const key = `phimean|${s.roseRotate}|${s.roseSharpen}|${s.terrainStrength}`;
		const hit = this.cache.get(key) as Map<number, number> | undefined;
		if (hit) return hit;
		const res = new Map<number, number>();
		if (s.terrainStrength > 0) {
			const pts = this.samplePoints(8);
			for (const k of dirs.top) {
				let sum = 0;
				for (const [x, y] of pts) sum += this.phiRaw(this.shelterAngle(x, y, k), s.terrainStrength);
				res.set(k, pts.length ? sum / pts.length : 1);
			}
		}
		this.cache.set(key, res);
		return res;
	}

	/** Punkte in den gewählten Flächen auf einem Gitter (Schritt in 25-m-Zellen). */
	private samplePoints(step: number): [number, number][] {
		const out: [number, number][] = [];
		const { x0, y0, x1, y1 } = this.selBox;
		for (let y = y0; y < y1; y += step)
			for (let x = x0; x < x1; x += step) if (this.sel[y * this.area.w + x]) out.push(this.area.toXY(x + 0.5, y + 0.5));
		return out;
	}

	/** φ je Richtung an einem Standort (1 ohne Gelände). */
	private phiAt(x: number, y: number, s: WindSettings, dirs: Dirs): { phi: Float64Array; shelterDeg: number } {
		const phi = new Float64Array(ND).fill(1);
		let shelterDeg = 0;
		{
			// Winkel immer melden (für die Tabelle), Wirkung nur mit Stärke > 0
			const mean = this.phiMean(s, dirs);
			for (const k of dirs.top) {
				const a = this.shelterAngle(x, y, k);
				if (k === dirs.top[0]) shelterDeg = a;
				if (s.terrainStrength > 0) {
					const p = this.phiRaw(a, s.terrainStrength) / (mean.get(k) ?? 1);
					for (let j = 0; j < SUB; j++) phi[k * SUB + j] = p;
				}
			}
		}
		return { phi, shelterDeg };
	}

	// --- Zulässige Fläche -------------------------------------------------
	/** Bruttovolllaststunden je 100-m-Zelle (nur Atlas, ohne Nachlauf). */
	private flhGrid(): Float32Array {
		const hit = this.cache.get('flh') as Float32Array | undefined;
		if (hit) return hit;
		const g = new Float32Array(this.ww * this.wh).fill(NaN);
		const f = WIND_CELL / this.area.meta.pixel_m;
		const win = this.area.data.win;
		const { x0, y0, x1, y1 } = this.selBox;
		const c0 = Math.floor((win.c0 + x0) / f) - this.wc0;
		const c1 = Math.ceil((win.c0 + x1) / f) - this.wc0;
		const r0 = Math.floor((win.r0 + y0) / f) - this.wr0;
		const r1 = Math.ceil((win.r0 + y1) / f) - this.wr0;
		for (let r = Math.max(0, r0); r < Math.min(this.wh, r1); r++)
			for (let c = Math.max(0, c0); c < Math.min(this.ww, c1); c++) {
				const i = r * this.ww + c;
				g[i] = (8760 * meanPowerWeibull(this.A[i], this.K[i])) / TURBINE.ratedKw;
			}
		this.cache.set('flh', g);
		return g;
	}

	private flhAt(x: number, y: number): number {
		const meta = this.area.meta;
		const c = Math.floor((x - meta.origin[0]) / WIND_CELL) - this.wc0;
		const r = Math.floor((meta.origin[1] - y) / WIND_CELL) - this.wr0;
		if (c < 0 || r < 0 || c >= this.ww || r >= this.wh) return 0;
		return this.flhGrid()[r * this.ww + c];
	}

	private bestFlh(): number {
		const hit = this.cache.get('bestflh') as number | undefined;
		if (hit !== undefined) return hit;
		const vals: number[] = [];
		for (const [x, y] of this.samplePoints(2)) {
			const v = this.flhAt(x, y);
			if (Number.isFinite(v)) vals.push(v);
		}
		vals.sort((a, b) => a - b);
		// 95. Perzentil statt Maximum: einzelne Ausreißerzellen setzen die Schwelle nicht
		const best = vals.length ? vals[Math.floor(0.95 * (vals.length - 1))] : 0;
		this.cache.set('bestflh', best);
		return best;
	}

	private polyMask(key: string, polys: [number, number][][][]): Uint8Array | null {
		if (!polys.length) return null;
		const k = `poly|${key}|${JSON.stringify(polys)}`;
		const hit = this.cache.get(k) as Uint8Array | undefined;
		if (hit) return hit;
		const m = new Uint8Array(this.area.w * this.area.h);
		for (const p of polys) fillPolygon(m, this.area.w, this.area.h, p.map((r) => r.map(([x, y]) => this.area.toWin(x, y))), 1);
		this.cache.set(k, m);
		return m;
	}

	private rotorDist(): Float32Array {
		if (!this.rotorD2) {
			const notSel = new Uint8Array(this.sel.length);
			for (let i = 0; i < notSel.length; i++) notSel[i] = this.sel[i] ? 0 : 1;
			this.rotorD2 = edtSquared(notSel, this.area.w, this.area.h);
		}
		return this.rotorD2;
	}

	/** Abstand der Zelle i zum Flächenrand (m): Zellmitte bis Kante der nächsten Zelle außerhalb. */
	edgeDistM(i: number): number {
		return Math.max(0, Math.sqrt(this.rotorDist()[i]) - 0.5) * this.area.meta.pixel_m;
	}

	/**
	 * Liegt der Rotorkreis (Radius D/2) um den Turm ganz in der Fläche? Das
	 * Distanzfeld misst von Zellmitte zu Zellmitte; der Turm liegt aber
	 * irgendwo in seiner Zelle (bis √½ Zellen von der Mitte) und eine fremde
	 * Zelle beginnt schon eine halbe Zelle vor ihrer Mitte. Daher: sicher
	 * drin, wenn √d² − √½ − √½ ≥ r; sicher draußen, wenn √d² + √½ − ½ < r;
	 * dazwischen genau prüfen (Abstand Punkt–Quadrat für jede Zelle im Umkreis).
	 */
	private rotorFits(x: number, y: number, i: number): boolean {
		const r = D / 2 / this.area.meta.pixel_m;
		const d = Math.sqrt(this.rotorDist()[i]);
		if (d - 2 * Math.SQRT1_2 >= r) return true;
		if (d + Math.SQRT1_2 - 0.5 < r) return false;
		const [cx, cy] = this.area.toWin(x, y);
		const { w, h } = this.area;
		const r2 = r * r;
		for (let yy = Math.floor(cy - r); yy <= Math.floor(cy + r); yy++)
			for (let xx = Math.floor(cx - r); xx <= Math.floor(cx + r); xx++) {
				const inside = xx >= 0 && yy >= 0 && xx < w && yy < h && this.sel[yy * w + xx];
				if (inside) continue;
				const dx = Math.max(xx - cx, 0, cx - (xx + 1));
				const dy = Math.max(yy - cy, 0, cy - (yy + 1));
				if (dx * dx + dy * dy < r2) return false;
			}
		return true;
	}

	/** Warum ein Standort unzulässig ist, sonst null. */
	private siteReason(x: number, y: number, s: WindSettings, forOptimizer = false): string | null {
		const i = this.cell25(x, y);
		if (i < 0 || !this.sel[i]) return 'außerhalb der gewählten Flächen';
		if ((s.edgeMarginM ?? 0) > 0 && this.edgeDistM(i) < s.edgeMarginM!) return 'zu nah am Flächenrand';
		if (s.rotorInside && !this.rotorFits(x, y, i)) return 'Rotor ragt aus der Fläche';
		const blocked = this.polyMask('blocked', s.blocked);
		if (blocked && blocked[i]) return 'gesperrte Fläche';
		if (this.flhAt(x, y) < s.windThreshold * this.bestFlh()) return 'zu wenig Wind';
		if (forOptimizer) {
			const search = this.polyMask('search', s.search);
			if (search && !search[i]) return 'außerhalb der Suchfläche';
		}
		return null;
	}

	/** Nötiger Abstand (m) zwischen zwei Anlagen in Richtung (dx, dy) nach der gewählten Regel. */
	private needDist(dx: number, dy: number, s: WindSettings, dirs: Dirs): number {
		if (s.freeSpacing) return s.minSpacingD * D;
		if (s.spacingRule === 'rechteck') {
			// längs ODER quer: der kleinere nötige Abstand in dieser Richtung
			const rad = (dirs.mainDeg * Math.PI) / 180;
			const a = Math.abs(dx * Math.sin(rad) + dy * Math.cos(rad)), b = Math.abs(dx * Math.cos(rad) - dy * Math.sin(rad));
			const d = Math.hypot(dx, dy) || 1;
			return Math.min(a > 0 ? (s.spacingAlong * D * d) / a : Infinity, b > 0 ? (s.spacingAcross * D * d) / b : Infinity);
		}
		return this.roseOrEllipse(s, dirs, bearingDeg(dx, dy));
	}

	/**
	 * Alle Verstöße einer Anlage mit Zahlen (für frei gesetzte Anlagen und
	 * den Tooltip): Flächen-/Quellenabstände, Rand, Rotor, Wind, Anlagenabstände.
	 */
	private violationDetails(L: Layout, i: number, s: WindSettings, dirs: Dirs): string[] {
		const t = L.t[i];
		const m = (v: number) => `${Math.round(v).toLocaleString('de-AT')} m`;
		const out: string[] = [];
		const k = this.cell25(t.x, t.y);
		if (k < 0 || !this.sel[k]) {
			const sf = this.area.sourceShortfall?.(t.x, t.y) ?? [];
			for (const f of sf)
				out.push(f.need > 0 ? `${f.label}: ${m(f.dist)} statt ${m(f.need)} (${m(f.need - f.dist)} zu nah)` : `liegt in Ausschlusszone „${f.label}“`);
			if (!sf.length) out.push('außerhalb der gewählten Flächen');
		} else {
			const edge = this.edgeDistM(k);
			if ((s.edgeMarginM ?? 0) > 0 && edge < s.edgeMarginM!) out.push(`Flächenrand: ${m(edge)} statt ${m(s.edgeMarginM!)} (${m(s.edgeMarginM! - edge)} zu nah)`);
			if (s.rotorInside && !this.rotorFits(t.x, t.y, k)) out.push(`Rotor ragt aus der Fläche (Rand ${m(edge)}, Rotorradius ${m(D / 2)})`);
			const blocked = this.polyMask('blocked', s.blocked);
			if (blocked && blocked[k]) out.push('in eigener gesperrter Fläche (Windradlabor)');
			const thr = s.windThreshold * this.bestFlh();
			const f = this.flhAt(t.x, t.y);
			if (f < thr) out.push(`zu wenig Wind: ${Math.round(f)} h statt ${Math.round(thr)} h`);
		}
		const own = L.t.filter((u) => !u.existing);
		for (let j = 0; j < L.n; j++) {
			if (j === i) continue;
			const u = L.t[j];
			const dx = t.x - u.x, dy = t.y - u.y;
			if (this.spacingOk(dx, dy, s, dirs)) continue;
			const d = Math.hypot(dx, dy), need = this.needDist(dx, dy, s, dirs);
			const who = u.existing ? 'Bestandsanlage' : `Anlage ${own.indexOf(u) + 1}`;
			out.push(`${who}: ${m(d)} statt ${m(need)} (${m(Math.max(0, need - d))} zu nah)`);
		}
		return out;
	}

	/** Abstandsregel zwischen zwei Standorten. */
	/** Erforderlicher Abstand (m) in Richtung φ nach der Abstandsform „Windrose“. */
	private roseDist(s: WindSettings, dirs: Dirs, deg: number): number {
		return requiredDistance(dirs.spacingW, deg, s.spacingAcross * D, s.spacingAlong * D);
	}

	private spacingOk(dx: number, dy: number, s: WindSettings, dirs: Dirs, scale = 1): boolean {
		if (s.freeSpacing) return dx * dx + dy * dy >= (s.minSpacingD * D * scale) ** 2;
		const rule = s.spacingRule ?? 'rose';
		if (rule === 'rose') {
			const d = this.roseDist(s, dirs, bearingDeg(dx, dy)) * scale;
			return dx * dx + dy * dy >= d * d - 1e-6;
		}
		const rad = (dirs.mainDeg * Math.PI) / 180;
		const a = dx * Math.sin(rad) + dy * Math.cos(rad);
		const b = dx * Math.cos(rad) - dy * Math.sin(rad);
		const la = s.spacingAlong * D * scale;
		const lc = s.spacingAcross * D * scale;
		// Rechteck (nur Option): längs ODER quer weit genug
		if (s.spacingRule === 'rechteck') return Math.abs(a) >= la - 1e-6 || Math.abs(b) >= lc - 1e-6;
		// Ellipse (Option), Achsen nach der Hauptwindrichtung der (gedrehten/geschärften) Rose
		return (a / la) ** 2 + (b / lc) ** 2 >= 1 - 1e-9;
	}

	// --- Bild der zulässigen Fläche --------------------------------------
	private maskPieces(s: WindSettings, dirs: Dirs): Piece[] {
		const { x0, y0, x1, y1 } = this.selBox;
		const w = this.area.w;
		const thr = s.windThreshold * this.bestFlh();
		const blocked = this.polyMask('blocked', s.blocked);
		const search = this.polyMask('search', s.search);
		const showLee = s.terrainStrength > 0;
		const edge = s.edgeMarginM ?? 0;
		const out: Piece[] = [];
		const P = 400;
		// Lee auf dem 100-m-Raster einmal je Bild
		const leeCache = new Map<number, number>();
		const lee = (x: number, y: number) => {
			const meta = this.area.meta;
			const c = Math.floor((x - meta.origin[0]) / WIND_CELL);
			const r = Math.floor((meta.origin[1] - y) / WIND_CELL);
			const key = r * 100000 + c;
			let v = leeCache.get(key);
			if (v === undefined) {
				const cx = meta.origin[0] + (c + 0.5) * WIND_CELL;
				const cy = meta.origin[1] - (r + 0.5) * WIND_CELL;
				v = this.shelterAngle(cx, cy, dirs.top[0]);
				leeCache.set(key, v);
			}
			return v;
		};
		for (let py = y0; py < y1; py += P)
			for (let px = x0; px < x1; px += P) {
				const pw = Math.min(P, x1 - px);
				const ph = Math.min(P, y1 - py);
				const rgba = new Uint8ClampedArray(pw * ph * 4);
				for (let yy = 0; yy < ph; yy++)
					for (let xx = 0; xx < pw; xx++) {
						const i = (py + yy) * w + px + xx;
						if (!this.sel[i]) continue;
						const [x, y] = this.area.toXY(px + xx + 0.5, py + yy + 0.5);
						let c: [number, number, number, number];
						// Farben aus ui/palette.ts: Fläche in Dashboard-Blau wie Stufe 1
						if (blocked && blocked[i]) c = WIND_BLOCKED;
						else if (this.flhAt(x, y) < thr) c = WIND_LOW;
						else if (showLee && lee(x, y) > 0) c = WIND_LEE;
						else c = (search && !search[i]) || (edge > 0 && this.edgeDistM(i) < edge) ? [REST_RGBA[0], REST_RGBA[1], REST_RGBA[2], 60] : REST_RGBA;
						const o = (yy * pw + xx) * 4;
						rgba[o] = c[0];
						rgba[o + 1] = c[1];
						rgba[o + 2] = c[2];
						rgba[o + 3] = c[3];
					}
				out.push({
					corners: [this.area.toXY(px, py), this.area.toXY(px + pw, py), this.area.toXY(px + pw, py + ph), this.area.toXY(px, py + ph)],
					width: pw,
					height: ph,
					rgba
				});
			}
		return out;
	}

	// --- Windkarte (Global Wind Atlas, 150 m) -----------------------------
	/** Mittlere Windgeschwindigkeit und Bruttovolllaststunden einer 100-m-Zelle (Index im Windfenster). */
	private windCell(i: number): { ws: number; flh: number } | null {
		const A = this.A[i], k = this.K[i];
		if (!(A > 0) || !(k > 0)) return null;
		return { ws: A * gamma(1 + 1 / k), flh: (8760 * meanPowerWeibull(A, k)) / TURBINE.ratedKw };
	}

	/**
	 * Bild der Windkarte über das ganze geladene Windfenster (Gebiet + Rand),
	 * ein Pixel je 100-m-Zelle. Farbskala hell gelb → dunkel violett,
	 * Spanne fest (m/s: 4–9, h: 1.500–4.000), damit Gebiete vergleichbar sind.
	 */
	windLayer(mode: 'ms' | 'flh'): { pieces: Piece[]; min: number; max: number } {
		const key = `windlayer|${mode}`;
		const hit = this.cache.get(key) as { pieces: Piece[]; min: number; max: number } | undefined;
		if (hit) return { ...hit, pieces: hit.pieces.map((p) => ({ ...p, rgba: p.rgba.slice() })) };
		const [min, max] = mode === 'ms' ? [4, 9] : [1500, 4000];
		const meta = this.area.meta;
		const rgba = new Uint8ClampedArray(this.ww * this.wh * 4);
		for (let i = 0; i < this.ww * this.wh; i++) {
			const c = this.windCell(i);
			if (!c) continue;
			const v = mode === 'ms' ? c.ws : c.flh;
			const [r, g, b] = windRamp((v - min) / (max - min));
			rgba.set([r, g, b, 255], i * 4);
		}
		const xy = (c: number, r: number): [number, number] => [meta.origin[0] + (this.wc0 + c) * WIND_CELL, meta.origin[1] - (this.wr0 + r) * WIND_CELL];
		const res = {
			pieces: [{ corners: [xy(0, 0), xy(this.ww, 0), xy(this.ww, this.wh), xy(0, this.wh)], width: this.ww, height: this.wh, rgba }],
			min,
			max
		};
		this.cache.set(key, res);
		return { ...res, pieces: res.pieces.map((p) => ({ ...p, rgba: p.rgba.slice() })) };
	}

	/** Wind an einem Punkt (EPSG:31287), Wert der 100-m-Zelle wie in der Karte. */
	windAt(x: number, y: number): { ws: number; flh: number } | null {
		const meta = this.area.meta;
		const c = Math.floor((x - meta.origin[0]) / WIND_CELL) - this.wc0;
		const r = Math.floor((meta.origin[1] - y) / WIND_CELL) - this.wr0;
		if (c < 0 || r < 0 || c >= this.ww || r >= this.wh) return null;
		return this.windCell(r * this.ww + c);
	}

	/** Umrisse der wirksamen Auswahl (nach Zuschnitt), EPSG:31287 */
	selPolygons(): [number, number][][][] {
		const a = this.area;
		const { labels } = labelComponents(this.sel, a.w, a.h);
		const out: [number, number][][][] = [];
		for (const rings of traceComponents(labels, a.w, a.h).values())
			for (const p of ringsToPolygons(rings)) out.push(p.map((r) => r.map(([cx, cy]) => a.toXY(cx, cy))));
		return out;
	}

	info(s: WindSettings): WindInfo {
		const dirs = this.dirs(s);
		const pts = this.samplePoints(4);
		let lo = Infinity, hi = -Infinity;
		for (const [x, y] of pts) {
			const A = this.sample(this.A, x, y);
			const k = this.sample(this.K, x, y);
			const v = A * gamma(1 + 1 / k);
			if (v < lo) lo = v;
			if (v > hi) hi = v;
		}
		this.lastMaskKey = this.maskKey(s);
		return {
			freq: this.rose.freq,
			ratio: this.rose.ratio,
			mainDirDeg: dirs.mainDeg,
			pieces: this.maskPieces(s, dirs),
			areaKm2: (this.selCells * this.area.meta.pixel_m ** 2) / 1e6,
			turbine: { name: TURBINE.name, ratedKw: TURBINE.ratedKw, rotorM: TURBINE.rotorM, hubM: TURBINE.hubM, source: TURBINE.source },
			meanWs: [lo, hi]
		};
	}

	private maskKey(s: WindSettings) {
		return JSON.stringify([s.windThreshold, s.rotorInside, s.blocked, s.search, s.terrainStrength, s.roseRotate, s.roseSharpen, s.edgeMarginM ?? 0]);
	}

	// --- Bewertung ---------------------------------------------------------
	/** Neue Anordnung; im Optimierungslauf mit Lärmgrenzen (noise = false: nie) */
	private newLayout(s: WindSettings, noise = true): Layout {
		const run = noise ? this.noiseRun : null;
		return new Layout(this, s, this.dirs(s), run ? { st: new NoiseState(run.m, run.cap), of: run.of, run } : null);
	}

	// --- Lärmgrenzen ----------------------------------------------------------
	/**
	 * Lärm an Siedlung/HiG wie im Reiter „Lärm“ (null ohne Quellzellen). Nur
	 * Empfänger bis 10 km um die gewählten Flächen.
	 */
	noiseModel(s: WindSettings): NoiseLimitModel | null {
		const src = this.area.rxSource?.();
		if (!src) return null;
		const n = s.noise ?? DEFAULT_NOISE;
		const lg = s.laermGrenze ?? DEFAULT_NOISE_LIMIT;
		const limits = { siedlung: lg.siedlungAn ? lg.siedlung : null, hig: lg.higAn ? lg.hig : null };
		const key = `nlm|${src.sig}|${n.gelaende}|${JSON.stringify(limits)}`;
		if (this.cache.has(key)) return this.cache.get(key) as NoiseLimitModel | null;
		this.impactM ??= new ImpactModel(this.area, (x, y) => this.heightAt(x, y));
		const rx = this.impactM.receptors(NOISE_CELL);
		let m: NoiseLimitModel | null = null;
		if (rx) {
			const { x0, y0, x1, y1 } = this.selBox;
			const [bx0, by1] = this.area.toXY(x0, y0);
			const [bx1, by0] = this.area.toXY(x1, y1);
			m = new NoiseLimitModel(rx.g, rx, (x, y) => this.heightAt(x, y), limits, { gelaende: n.gelaende, box: [bx0, by0, bx1, by1] });
		}
		// alte Modelle (andere Grenzen) verwerfen, Beitrags-Caches sind groß
		for (const k of [...this.cache.keys()]) if (k.startsWith('nlm|')) this.cache.delete(k);
		this.cache.set(key, m);
		return m;
	}

	/** Beitrag einer Anlage zum Lärm (Bestand nur, wenn im Lärm-Reiter eingerechnet) */
	noiseContrib(m: NoiseLimitModel, t: Turbine, s: WindSettings, exact = false): NoiseContrib | null {
		const n = s.noise ?? DEFAULT_NOISE;
		if (t.existing) return n.bestand ? m.contrib({ x: t.x, y: t.y, hub: EXISTING.hubM, lw: EXISTING.lwa, dmax: EX_NOISE_DMAX }, exact) : null;
		return m.contrib({ x: t.x, y: t.y, hub: HUB, lw: lwaAt(n.ws), dmax: NOISE_DMAX }, exact);
	}

	/**
	 * Schlussprüfung mit Abschirmung von der genauen Anlagenposition (wie der
	 * Lärm-Reiter): solange eine Grenze überschritten ist, die freie Anlage mit
	 * dem größten Anteil an den Überschreitungen entfernen.
	 */
	private exactNoiseFix(L: Layout, s: WindSettings) {
		const run = this.noiseRun;
		if (!run) return;
		for (;;) {
			const st = new NoiseState(run.m, run.cap);
			const cs = L.t.map((t) => this.noiseContrib(run.m, t, s, true));
			for (const c of cs) st.apply(c, 1);
			if (!st.over) return;
			let best = -1, bv = 0;
			for (let i = 0; i < L.n; i++) {
				const t = L.t[i], c = cs[i];
				if (t.existing || t.locked || !c) continue;
				let v = 0;
				for (let q = 0; q < c.ids.length; q++) if (st.E[c.ids[q]] > st.cap[c.ids[q]]) v += c.e[q];
				if (v > bv) (bv = v), (best = i);
			}
			if (best < 0) return;
			L.remove(best);
		}
	}

	/** Lärmkennzahlen einer Anordnung (aus dem Lauf, sonst neu summiert) */
	private noiseEval(L: Layout, s: WindSettings): NoiseEval | undefined {
		const m = this.noiseModel(s);
		if (!m || !m.n) return undefined;
		let st = L.noiseState();
		if (!st) {
			st = new NoiseState(m);
			for (const t of L.t) st.apply(this.noiseContrib(m, t, s), 1);
		}
		const mx = st.maxDb();
		const { siedlung: limS, hig: limH } = m.limits;
		const run = L.noiseRun();
		return {
			siedlung: mx.siedlung,
			hig: mx.hig,
			limS,
			limH,
			bindS: limS != null && mx.siedlung != null && mx.siedlung >= limS - 0.5,
			bindH: limH != null && mx.hig != null && mx.hig >= limH - 0.5,
			overS: st.overS,
			overH: st.overH,
			rejectS: run?.rejS,
			rejectH: run?.rejH,
			fixedOver: run?.fixedOver,
			cells: m.n
		};
	}

	/** Lauf vorbereiten: Grenzen, wo fixierte Anlagen/Bestand sie schon überschreiten, um 0,1 dB über deren Pegel */
	private startNoiseRun(s: WindSettings, fixed: Turbine[]) {
		this.noiseRun = null;
		const m = this.noiseModel(s);
		if (!m || !m.active || !m.n) return;
		const st0 = new NoiseState(m);
		for (const t of fixed) st0.apply(this.noiseContrib(m, t, s), 1);
		const cap = m.capLim.slice();
		let fixedOver = false;
		for (let k = 0; k < cap.length; k++)
			if (st0.E[k] > cap[k]) {
				cap[k] = st0.E[k] * FIXED_TOL;
				fixedOver = true;
			}
		this.noiseRun = { m, cap, of: (t) => this.noiseContrib(m, t, s), rejS: 0, rejH: 0, fixedOver };
	}

	/** Freie Anlagen entfernen, bis die Lärmgrenzen halten (die mit der größten Entlastung zuerst). */
	private repairNoise(L: Layout) {
		while (!L.noiseOk(false)) {
			let best = -1, bo = Infinity;
			for (let i = 0; i < L.n; i++) {
				const t = L.t[i];
				if (t.existing || t.locked) continue;
				L.remove(i);
				const o = L.noiseOver();
				L.insertAt(i, t);
				if (o < bo) {
					bo = o;
					best = i;
				}
			}
			if (best < 0) return;
			L.remove(best);
		}
	}

	/** Standortdaten für das Layout (Atlas, Gelände, Normierung). */
	siteData(x: number, y: number, s: WindSettings, dirs: Dirs) {
		const A = this.sample(this.A, x, y);
		const k = Math.max(0.8, this.sample(this.K, x, y));
		const z = this.sample(this.H, x, y);
		const q = quantileFactors(k);
		const { phi, shelterDeg } = this.phiAt(x, y, s, dirs);
		const v = new Float64Array(ND * NB);
		const vRaw = new Float64Array(ND * NB);
		let pRaw = 0;
		for (let d = 0; d < ND; d++) {
			const As = A * dirs.ratio[d];
			let sp = 0;
			for (let b = 0; b < NB; b++) {
				const vr = As * q[b];
				vRaw[d * NB + b] = vr;
				v[d * NB + b] = vr * phi[d];
				sp += power(vr);
			}
			pRaw += (dirs.w[d] * sp) / NB;
		}
		const target = meanPowerWeibull(A, k);
		const g = pRaw > 0 ? target / pRaw : 0;
		const ct = new Float64Array(ND * NB);
		for (let i = 0; i < ND * NB; i++) ct[i] = thrust(v[i]);
		return { z, v, ct, g, meanWs: A * gamma(1 + 1 / k), shelterDeg };
	}

	evaluate(turbines: Turbine[], s: WindSettings, withEconomy = true): Evaluation {
		const L = this.newLayout(s, false);
		const all = this.withExisting(turbines, s);
		for (const t of all) L.add(t);
		const ev = this.summarize(L, s, withEconomy);
		const key = this.maskKey(s);
		if (key !== this.lastMaskKey) {
			this.lastMaskKey = key;
			ev.pieces = this.maskPieces(s, this.dirs(s));
			ev.mainDirDeg = this.dirs(s).mainDeg;
		}
		return ev;
	}

	private withExisting(turbines: Turbine[], s: WindSettings): Turbine[] {
		const own = turbines.filter((t) => !t.existing);
		// Bestandsanlagen im Umkreis des Gebiets, immer fix; ganz oder einzeln abschaltbar
		if (s.existingMode === 'keine') return own;
		const ign = new Set(s.ignoredExisting ?? []);
		const ex: Turbine[] = this.osm
			.map(([x, y], i) => ({ id: `osm${i}`, x, y, locked: true, existing: true }))
			.filter((t) => !ign.has(existingKey(t.x, t.y)));
		return [...ex, ...own];
	}

	private summarize(L: Layout, s: WindSettings, withEconomy: boolean): Evaluation {
		const dirs = this.dirs(s);
		const res: TurbineResult[] = [];
		let gross = 0, net = 0, count = 0;
		for (let i = 0; i < L.n; i++) {
			const t = L.t[i];
			if (t.existing) continue;
			const [gMWh, nMWh] = L.energy(i);
			let reason = this.siteReason(t.x, t.y, s);
			if (!reason)
				for (let j = 0; j < L.n; j++)
					if (j !== i && !this.spacingOk(t.x - L.t[j].x, t.y - L.t[j].y, s, dirs)) {
						reason = L.t[j].existing ? 'zu nah an einer Bestandsanlage' : 'zu nah an einer anderen Anlage';
						break;
					}
			const details = reason ? this.violationDetails(L, i, s, dirs) : undefined;
			res.push({
				id: t.id,
				grossMWh: gMWh,
				netMWh: nMWh,
				lossPct: gMWh > 0 ? (100 * (gMWh - nMWh)) / gMWh : 0,
				flh: nMWh / RATED_MW,
				valid: !reason,
				reason: reason ?? undefined,
				details,
				meanWs: L.meanWs[i],
				shelterDeg: L.shelter[i]
			});
			gross += gMWh;
			net += nMWh;
			count++;
		}
		const areaKm2 = (this.selCells * this.area.meta.pixel_m ** 2) / 1e6;
		const ev: Evaluation = {
			turbines: res,
			count,
			mw: count * RATED_MW,
			grossGWh: gross / 1000,
			netGWh: net / 1000,
			lossPct: gross > 0 ? (100 * (gross - net)) / gross : 0,
			flh: count ? net / (count * RATED_MW) : 0,
			mwPerKm2: areaKm2 > 0 ? (count * RATED_MW) / areaKm2 : 0,
			areaKm2,
			economy: null
		};
		if (withEconomy && s.economy && count) ev.economy = this.economy(L, s);
		if (withEconomy) ev.noise = this.noiseEval(L, s);
		return ev;
	}

	// --- Ökonomie ---------------------------------------------------------
	private parks(pts: { x: number; y: number }[], distM: number) {
		const n = pts.length;
		const parent = pts.map((_, i) => i);
		const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a])));
		for (let i = 0; i < n; i++)
			for (let j = i + 1; j < n; j++)
				if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) <= distM) parent[find(i)] = find(j);
		const groups = new Map<number, number[]>();
		for (let i = 0; i < n; i++) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
		return { parks: groups.size };
	}

	/** Kostendeckung = Σ Netto / ((n + Fix·Parks) · Mindestertrag · Nennleistung). */
	coverage(netMWh: number, n: number, parks: number, e: Economy): number {
		const denom = (n + e.fixShare * parks) * e.minFlh * RATED_MW;
		return denom > 0 ? netMWh / denom : 0;
	}

	/** Überschuss in Anlagen-Äquivalenten: Ertragswert Σ Netto / (Mindestertrag · Nennleistung) minus Kosten (n + Fix · Parks). */
	surplus(netMWh: number, n: number, parks: number, e: Economy): number {
		return netMWh / (e.minFlh * RATED_MW) - (n + e.fixShare * parks);
	}

	private economy(L: Layout, s: WindSettings): EconomyResult {
		const useSurplus = (s.costObjective ?? 'ueberschuss') === 'ueberschuss';
		/** Bewertung für Kurve und Optimum: dasselbe Ziel wie der Optimierer */
		const score = (net: number, n: number, parks: number, p: Economy) =>
			useSurplus ? this.surplus(net, n, parks, p) : this.coverage(net, n, parks, p);
		const e = s.economy!;
		const ownIdx = () => L.t.map((t, i) => (t.existing ? -1 : i)).filter((i) => i >= 0);
		const stats = () => {
			const idx = ownIdx();
			const pts = idx.map((i) => L.t[i]);
			let net = 0;
			for (const i of idx) net += L.energy(i)[1];
			return { idx, net, ...this.parks(pts, e.parkDistM) };
		};
		const cur = stats();
		const result: EconomyResult = {
			parks: cur.parks,
			coverage: this.coverage(cur.net, cur.idx.length, cur.parks, e),
			surplus: this.surplus(cur.net, cur.idx.length, cur.parks, e),
			curve: [],
			bestRange: [cur.idx.length, cur.idx.length]
		};
		// Kurve: von der jetzigen Anordnung aus jeweils die Anlage entfernen,
		// deren Wegfall das Ziel (Überschuss bzw. Kostendeckung, Voreinstellung „mittel") am wenigsten senkt.
		const presets = [ECONOMY_PRESETS.niedrig, ECONOMY_PRESETS.mittel, ECONOMY_PRESETS.hoch].map((p) => ({ ...p, parkDistM: e.parkDistM }));
		if (cur.idx.length > 60) return result;
		const C = L.clone();
		const push = () => {
			const st = (() => {
				const idx = C.t.map((t, i) => (t.existing ? -1 : i)).filter((i) => i >= 0);
				let net = 0;
				for (const i of idx) net += C.energy(i)[1];
				return { n: idx.length, net, ...this.parks(idx.map((i) => C.t[i]), e.parkDistM) };
			})();
			result.curve.push({
				n: st.n,
				netGWh: st.net / 1000,
				coverage: presets.map((p) => this.coverage(st.net, st.n, st.parks, p)) as [number, number, number],
				score: presets.map((p) => score(st.net, st.n, st.parks, p)) as [number, number, number]
			});
		};
		push();
		while (true) {
			const idx = C.t.map((t, i) => (t.existing ? -1 : i)).filter((i) => i >= 0);
			if (idx.length <= 1) break;
			let bestI = -1, bestV = -Infinity;
			for (const i of idx) {
				const t = C.t[i];
				C.remove(i);
				let net = 0;
				const rest: { x: number; y: number }[] = [];
				for (let j = 0; j < C.n; j++)
					if (!C.t[j].existing) {
						net += C.energy(j)[1];
						rest.push(C.t[j]);
					}
				const pk = this.parks(rest, e.parkDistM);
				const v = score(net, rest.length, pk.parks, presets[1]);
				C.insertAt(i, t);
				if (v > bestV) {
					bestV = v;
					bestI = i;
				}
			}
			C.remove(bestI);
			push();
		}
		result.curve.sort((a, b) => a.n - b.n);
		const argmax = (k: number) => result.curve.reduce((a, b) => (b.score[k] > a.score[k] ? b : a)).n;
		const ns = [argmax(0), argmax(1), argmax(2)];
		result.bestRange = [Math.min(...ns), Math.max(...ns)];
		return result;
	}

	// --- Optimierung ------------------------------------------------------
	/** Kostendeckung einer Anordnung (null ohne Ökonomie). */
	private coverageOf(L: Layout, s: WindSettings): number | null {
		if (!s.economy) return null;
		const own = L.t.filter((t) => !t.existing);
		if (!own.length) return 0;
		const pk = this.parks(own, s.economy.parkDistM);
		return this.coverage(this.ownNet(L), own.length, pk.parks, s.economy);
	}

	/** Zeile fürs Protokoll: „<Schritt>: 12 Anlagen · Kostendeckung 1,18 · 7,8 MW/km²". */
	private logLine(prefix: string, L: Layout, s: WindSettings): string {
		const n = L.t.filter((t) => !t.existing).length;
		const f = (v: number, d: number) => v.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
		const cov = this.coverageOf(L, s);
		const km2 = (this.selCells * this.area.meta.pixel_m ** 2) / 1e6;
		let mid = cov !== null ? `Kostendeckung ${f(cov, 2)}` : `${f(this.ownNet(L) / 1000, 1)} GWh netto`;
		if (s.economy) {
			const own = L.t.filter((t) => !t.existing);
			const pk = this.parks(own, s.economy.parkDistM);
			mid += ` · Überschuss ${f(this.surplus(this.ownNet(L), own.length, pk.parks, s.economy), 1)} Anlagen`;
		}
		let tail = '';
		if (L.noiseRun()) {
			const ne = this.noiseEval(L, s);
			const b = [ne?.bindS ? `Siedlung ${f(ne.siedlung!, 1)} dB(A)` : '', ne?.bindH ? `Häuser im Grünen ${f(ne.hig!, 1)} dB(A)` : ''].filter(Boolean);
			tail = b.length ? ` · Lärmgrenze bindet: ${b.join(', ')}` : ' · Lärmgrenzen nicht bindend';
		}
		return `${prefix}: ${n} Anlage${n === 1 ? '' : 'n'} · ${mid} · ${f(km2 > 0 ? (n * RATED_MW) / km2 : 0, 1)} MW/km²${tail}`;
	}

	/** Liegt Anlage i näher als parkDist an einer anderen eigenen Anlage? */
	private joinsPark(L: Layout, i: number, distM: number): boolean {
		const t = L.t[i];
		for (let j = 0; j < L.n; j++) if (j !== i && !L.t[j].existing && Math.hypot(L.t[j].x - t.x, L.t[j].y - t.y) <= distM) return true;
		return false;
	}

	/**
	 * Parks (Gruppen näher als parkDist) aus nur freien Anlagen als Ganzes
	 * prüfen: senkt ein Park das Ziel, fällt er ganz weg.
	 */
	dropBadParks(L: Layout, s: WindSettings) {
		if (s.objective !== 'kostendeckung' || !s.economy) return;
		const dist = s.economy.parkDistM;
		for (let changed = true; changed; ) {
			changed = false;
			const idx = L.t.map((t, i) => (t.existing ? -1 : i)).filter((i) => i >= 0);
			const parent = new Map(idx.map((i) => [i, i]));
			const find = (a: number): number => (parent.get(a) === a ? a : find(parent.get(a)!));
			for (const a of idx) for (const b of idx) if (a < b && Math.hypot(L.t[a].x - L.t[b].x, L.t[a].y - L.t[b].y) <= dist) parent.set(find(a), find(b));
			const groups = new Map<number, number[]>();
			for (const i of idx) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
			const base = this.objective(L, s);
			for (const g of groups.values()) {
				if (g.some((i) => L.t[i].locked)) continue;
				const saved = g.map((i) => L.t[i]);
				for (const i of [...g].sort((a, b) => b - a)) L.remove(i);
				if (this.objective(L, s) > base + 1e-9) {
					changed = true;
					break;
				}
				for (const t of saved) L.add(t);
			}
		}
	}

	/** Nettoertrag aller eigenen Anlagen (MWh/a). */
	private ownNet(L: Layout): number {
		let net = 0;
		for (let i = 0; i < L.n; i++) if (!L.t[i].existing) net += L.energy(i)[1];
		return net;
	}

	/** Grenzertrag je eigener Anlage (Anteil des freien Bruttoertrags), in Reihenfolge der Eingabe. */
	marginalShares(turbines: Turbine[], s: WindSettings): number[] {
		const L = this.newLayout(s, false);
		for (const t of this.withExisting(turbines, s)) L.add(t);
		const out: number[] = [];
		for (const t of turbines) {
			const i = L.t.findIndex((u) => u.id === t.id);
			out.push(this.marginalShare(L, i));
		}
		return out;
	}

	/** Grenzertrag der Anlage i relativ zu ihrem freien Bruttoertrag (nur Anzeige/Tests, keine Regel mehr). */
	marginalShare(L: Layout, i: number): number {
		const t = L.t[i];
		const gross = L.energy(i)[0];
		const withI = this.ownNet(L);
		L.remove(i);
		const without = this.ownNet(L);
		L.insertAt(i, t);
		return gross > 0 ? (withI - without) / gross : 0;
	}

	/**
	 * Abschluss, rein wirtschaftlich (keine feste Grenzertrag-Regel mehr):
	 * solange es eine verschiebbare eigene Anlage gibt, deren Wegfall das Ziel
	 * erhöht, die mit dem größten Gewinn entfernen.
	 */
	prune(L: Layout, s: WindSettings) {
		for (;;) {
			const base = this.objective(L, s);
			let best = -1, bv = base + 1e-9;
			for (let i = 0; i < L.n; i++) {
				const t = L.t[i];
				if (t.existing || t.locked) continue;
				L.remove(i);
				const v = this.objective(L, s);
				L.insertAt(i, t);
				if (v > bv) {
					bv = v;
					best = i;
				}
			}
			if (best < 0) return;
			L.remove(best);
		}
	}

	private objective(L: Layout, s: WindSettings): number {
		let net = 0, n = 0;
		const own: { x: number; y: number }[] = [];
		for (let i = 0; i < L.n; i++) {
			if (L.t[i].existing) continue;
			net += L.energy(i)[1];
			n++;
			own.push(L.t[i]);
		}
		if (s.objective === 'anzahl') return n * 1e7 + net;
		if (s.objective === 'kostendeckung' && s.economy) {
			const pk = this.parks(own, s.economy.parkDistM);
			// Überschuss (Vorgabe) steigt mit jeder Fläche, die sich selbst trägt
			// (Kostendeckung > 1), auch wenn sie den Durchschnitt senkt
			if ((s.costObjective ?? 'ueberschuss') === 'ueberschuss') return this.surplus(net, n, pk.parks, s.economy);
			return this.coverage(net, n, pk.parks, s.economy);
		}
		return net;
	}

	private candidates(s: WindSettings): Int32Array {
		const key = `cand|${this.maskKey(s)}|${s.freeSpacing}`;
		const hit = this.cache.get(key) as Int32Array | undefined;
		if (hit) return hit;
		const list: number[] = [];
		const { x0, y0, x1, y1 } = this.selBox;
		for (let y = y0; y < y1; y++)
			for (let x = x0; x < x1; x++) {
				const i = y * this.area.w + x;
				if (!this.sel[i]) continue;
				const [px, py] = this.area.toXY(x + 0.5, y + 0.5);
				if (!this.siteReason(px, py, s, true)) list.push(i);
			}
		const arr = Int32Array.from(list);
		this.cache.set(key, arr);
		return arr;
	}

	// --- Startbelegung: Raster je Fläche ------------------------------------
	/** Zusammenhängende gewählte Flächen (4er-Nachbarschaft), gecacht. */
	private components(): { labels: Int32Array; count: number; size: Int32Array } {
		const hit = this.cache.get('comps') as { labels: Int32Array; count: number; size: Int32Array } | undefined;
		if (hit) return hit;
		const c = labelComponents(this.sel, this.area.w, this.area.h);
		const res = { labels: c.labels, count: c.count, size: c.size };
		this.cache.set('comps', res);
		return res;
	}

	/** Lange Achse einer Fläche (Kompassgrad) aus den Hauptträgheitsachsen der Zellen. */
	private longAxisDeg(label: number): number {
		const { labels } = this.components();
		const w = this.area.w;
		let n = 0, mx = 0, my = 0;
		for (let i = 0; i < labels.length; i++)
			if (labels[i] === label) {
				n++;
				mx += i % w;
				my += Math.floor(i / w);
			}
		mx /= n;
		my /= n;
		let sxx = 0, syy = 0, sxy = 0;
		for (let i = 0; i < labels.length; i++)
			if (labels[i] === label) {
				const dx = (i % w) - mx;
				const dy = -(Math.floor(i / w) - my); // Nord nach oben
				sxx += dx * dx;
				syy += dy * dy;
				sxy += dx * dy;
			}
		const th = 0.5 * Math.atan2(2 * sxy, sxx - syy); // gegen Ost, mathematisch
		return 90 - (th * 180) / Math.PI;
	}

	/**
	 * Gitter mit Basisvektoren u (längs, Winkel ang) und v (quer, mit Versatz
	 * sh·u für versetzte Reihen), so gestreckt, dass alle nahen Gitternachbarn
	 * die Abstandsform (mal scale) einhalten.
	 */
	private latticeBasis(s: WindSettings, dirs: Dirs, ang: number, sh: number, scale: number): [number, number, number, number] {
		const rad = (ang * Math.PI) / 180;
		const ax = Math.sin(rad), ay = Math.cos(rad);
		const bx = Math.cos(rad), by = -Math.sin(rad);
		let la = this.roseOrEllipse(s, dirs, ang) * scale;
		let lc = this.roseOrEllipse(s, dirs, ang + 90) * scale;
		const ok = () => {
			for (let i = -3; i <= 3; i++)
				for (let j = -2; j <= 2; j++) {
					if (!i && !j) continue;
					const dx = i * la * ax + j * (lc * bx + sh * la * ax);
					const dy = i * la * ay + j * (lc * by + sh * la * ay);
					if (!this.spacingOk(dx, dy, s, dirs, scale)) return false;
				}
			return true;
		};
		for (let k = 0; k < 40 && !ok(); k++) {
			la *= 1.03;
			lc *= 1.03;
		}
		return [la, lc, rad, sh];
	}

	/** Nötiger Abstand in Richtung φ nach der gewählten Form (Windrose oder Ellipse). */
	private roseOrEllipse(s: WindSettings, dirs: Dirs, deg: number): number {
		if ((s.spacingRule ?? 'rose') === 'rose') return this.roseDist(s, dirs, deg);
		const la = s.spacingAlong * D, lc = s.spacingAcross * D;
		const a = ((deg - dirs.mainDeg) * Math.PI) / 180;
		// Radius der Ellipse in Richtung a (Halbachsen la längs, lc quer)
		return 1 / Math.sqrt((Math.cos(a) / la) ** 2 + (Math.sin(a) / lc) ** 2);
	}

	/**
	 * Je zusammenhängender Fläche ein eigenes Raster: mehrere Winkel (um die
	 * Hauptwindrichtung und nach der langen Achse), mit und ohne versetzte
	 * Reihen, 8 × 8 Verschiebungen. Behalten wird je Fläche die Lage mit den
	 * meisten zulässigen Punkten (dann der höchsten Windsumme). Danach Fläche
	 * für Fläche (beste zuerst) füllen; jede weitere Anlage darf das Ziel nicht
	 * senken, die Fläche als Ganzes auch nicht (eine
	 * einzelne Anlage in einer neuen Fläche zahlt allein oft die Parkkosten
	 * nicht, mehrere zusammen schon).
	 */
	areaLattices(s: WindSettings, dirs: Dirs, fixed: Turbine[], scale: number, newId: () => string): Layout {
		const { labels, count } = this.components();
		const w = this.area.w;
		const L = this.newLayout(s);
		for (const t of fixed) L.add(t);
		const fitsL = (x: number, y: number) => {
			for (let j = 0; j < L.n; j++) if (!this.spacingOk(x - L.t[j].x, y - L.t[j].y, s, dirs)) return false;
			return true;
		};
		const groups: { pts: [number, number, number][]; score: number }[] = [];
		for (let lab = 1; lab <= count; lab++) {
			// Ausdehnung der Fläche
			let cx0 = Infinity, cy0 = Infinity, cx1 = -Infinity, cy1 = -Infinity;
			for (let i = 0; i < labels.length; i++)
				if (labels[i] === lab) {
					const x = i % w, y = (i - x) / w;
					if (x < cx0) cx0 = x;
					if (x > cx1) cx1 = x;
					if (y < cy0) cy0 = y;
					if (y > cy1) cy1 = y;
				}
			const [px0, py1] = this.area.toXY(cx0, cy0);
			const [px1, py0] = this.area.toXY(cx1 + 1, cy1 + 1);
			const mx = (px0 + px1) / 2, my = (py0 + py1) / 2;
			const R = Math.hypot(px1 - px0, py1 - py0) / 2 + D;
			const longAx = this.longAxisDeg(lab);
			const angles = [0, -15, 15, -30, 30].map((d) => dirs.mainDeg + d).concat([longAx, longAx + 90]);
			let best: [number, number, number][] = [];
			let bestKey = -Infinity;
			for (const ang of angles)
				for (const sh of [0, 0.5]) {
					const [la, lc, rad] = this.latticeBasis(s, dirs, ang, sh, scale);
					const ax = Math.sin(rad), ay = Math.cos(rad), bx = Math.cos(rad), by = -Math.sin(rad);
					for (let oi = 0; oi < 8; oi++)
						for (let oj = 0; oj < 8; oj++) {
							const pts: [number, number, number][] = [];
							let wsum = 0;
							const nA = Math.ceil(R / la) + 1, nB = Math.ceil(R / lc) + 1;
							for (let i = -nA; i <= nA; i++)
								for (let j = -nB; j <= nB; j++) {
									const a = (i + oi / 8 + sh * j) * la;
									const b = (j + oj / 8) * lc;
									const x = mx + a * ax + b * bx, y = my + a * ay + b * by;
									const k = this.cell25(x, y);
									if (k < 0 || labels[k] !== lab || this.siteReason(x, y, s, true)) continue;
									const f = this.flhAt(x, y);
									pts.push([x, y, f]);
									wsum += f;
								}
							const key = pts.length * 1e7 + wsum;
							if (key > bestKey) {
								bestKey = key;
								best = pts;
							}
						}
				}
			if (best.length) groups.push({ pts: best.sort((p, q) => q[2] - p[2]), score: best.reduce((a, p) => a + p[2], 0) });
		}
		// Flächen mit der größten Windsumme zuerst
		groups.sort((a, b) => b.score - a.score);
		for (const g of groups) {
			const objBefore = this.objective(L, s);
			const added: number[] = [];
			for (const [x, y] of g.pts) {
				if (!fitsL(x, y)) continue;
				const before = this.objective(L, s);
				const i = L.add({ id: newId(), x, y, locked: false });
				// erste Anlage der Fläche trägt die Parkkosten allein: nur Folgeanlagen einzeln prüfen
				if (!L.noiseOk() || (added.length && this.objective(L, s) < before)) L.remove(i);
				else added.push(i);
			}
			// ganze Fläche wieder heraus, wenn sie das Ziel senkt (Indizes von hinten)
			if (added.length && this.objective(L, s) < objBefore) for (const i of added.sort((a, b) => b - a)) L.remove(i);
		}
		return L;
	}

	/**
	 * Lücken füllen: an zufälligen zulässigen Stellen, die nur an EINER
	 * freien Nachbaranlage scheitern, diese so weit wegschieben, wie die
	 * Abstandsform verlangt (höchstens ½ D), und die neue Anlage einsetzen.
	 * Bleibt nur, wenn das Ziel nicht sinkt (und Lärmgrenzen halten).
	 */
	nudgeFill(L: Layout, s: WindSettings, dirs: Dirs, cand: Int32Array, rng: () => number, newId: () => string, tries: number) {
		if (!cand.length) return;
		const w = this.area.w;
		const conflicts = (x: number, y: number, skip = -1) => {
			const out: number[] = [];
			for (let j = 0; j < L.n; j++) if (j !== skip && !this.spacingOk(x - L.t[j].x, y - L.t[j].y, s, dirs)) out.push(j);
			return out;
		};
		for (let k = 0; k < tries; k++) {
			const c = cand[Math.floor(rng() * cand.length)];
			const [x, y] = this.area.toXY((c % w) + 0.5, Math.floor(c / w) + 0.5);
			const cf = conflicts(x, y);
			const objBefore = this.objective(L, s);
			let moved: { j: number; ox: number; oy: number } | null = null;
			if (cf.length === 1) {
				const j = cf[0];
				const q = L.t[j];
				if (q.locked || q.existing) continue;
				const dx = q.x - x, dy = q.y - y;
				const dist = Math.hypot(dx, dy) || 1;
				const need = this.roseOrEllipse(s, dirs, bearingDeg(dx, dy)) + 1;
				if (need - dist > D / 2) continue;
				const nx = x + (dx / dist) * need, ny = y + (dy / dist) * need;
				if (this.siteReason(nx, ny, s, true) || conflicts(nx, ny, j).length) continue;
				moved = { j, ox: q.x, oy: q.y };
				L.move(j, nx, ny);
			} else if (cf.length) continue;
			const i = L.add({ id: newId(), x, y, locked: false });
			if (L.noiseOk() && this.objective(L, s) >= objBefore) continue;
			L.remove(i);
			if (moved) L.move(moved.j, moved.ox, moved.oy);
		}
	}

	/** Rasterweiten des Musters aus der Abstandsregel: längs d(Hauptrichtung), quer d(Hauptrichtung + 90°) (m) */
	patternDefaults(s: WindSettings): { along: number; across: number; angle: number } {
		const dirs = this.dirs(s);
		if (s.freeSpacing) return { along: Math.max(5 * D, s.minSpacingD * D), across: Math.max(3 * D, s.minSpacingD * D), angle: dirs.mainDeg };
		return { along: this.roseOrEllipse(s, dirs, dirs.mainDeg), across: this.roseOrEllipse(s, dirs, dirs.mainDeg + 90), angle: dirs.mainDeg };
	}

	/**
	 * „Muster setzen“: regelmäßiges Raster (Reihen quer zum Wind im Abstand
	 * „längs“, in der Reihe „quer“, wahlweise versetzt), ohne Optimierung.
	 * Ursprung in 10 × 10 Schritten verschoben; genommen wird die Lage mit den
	 * meisten zulässigen Punkten (Fläche, Randabstand, Zonen, Suchflächen,
	 * Windschwelle, Abstandsregel zu fixierten Anlagen und Bestand; dann
	 * höchste Windsumme). Mit Lärmgrenzen fallen Punkte (schwächster Wind
	 * zuerst) weg, bis die Grenzen halten; dafür werden die besten 5 Lagen
	 * ganz geprüft. Fixierte Anlagen bleiben, freie werden ersetzt.
	 */
	pattern(start: Turbine[], s: WindSettings): PatternResult {
		const dirs = this.dirs(s);
		const p = { ...DEFAULT_PATTERN, ...(s.muster ?? {}) };
		const def = this.patternDefaults(s);
		const la = Math.max(D, p.along ?? def.along);
		const lc = Math.max(D, p.across ?? def.across);
		const ang = p.angle ?? def.angle;
		const fixed = this.withExisting(start.filter((t) => t.locked || t.existing), s);
		const rad = (ang * Math.PI) / 180;
		const ax = Math.sin(rad), ay = Math.cos(rad); // längs (Windrichtung)
		const bx = Math.cos(rad), by = -Math.sin(rad); // quer
		const { x0, y0, x1, y1 } = this.selBox;
		const [px0, py1] = this.area.toXY(x0, y0);
		const [px1, py0] = this.area.toXY(x1, y1);
		const mx = (px0 + px1) / 2, my = (py0 + py1) / 2;
		const R = Math.hypot(px1 - px0, py1 - py0) / 2 + Math.max(la, lc);
		const nA = Math.ceil(R / la) + 1, nB = Math.ceil(R / lc) + 1;
		const fixedOk = (x: number, y: number) => {
			for (const t of fixed) if (!this.spacingOk(x - t.x, y - t.y, s, dirs)) return false;
			return true;
		};
		const N = 10;
		const cands: { pts: [number, number, number][]; key: number }[] = [];
		for (let oi = 0; oi < N; oi++)
			for (let oj = 0; oj < N; oj++) {
				const pts: [number, number, number][] = [];
				let wsum = 0;
				for (let i = -nA; i <= nA; i++)
					for (let j = -nB; j <= nB; j++) {
						const a = (i + oi / N) * la;
						const b = (j + oj / N + (p.stagger && i & 1 ? 0.5 : 0)) * lc;
						const x = mx + a * ax + b * bx, y = my + a * ay + b * by;
						if (this.siteReason(x, y, s, true) || !fixedOk(x, y)) continue;
						const f = this.flhAt(x, y);
						pts.push([x, y, f]);
						wsum += f;
					}
				cands.push({ pts, key: pts.length * 1e7 + wsum });
			}
		cands.sort((a, b) => b.key - a.key);
		this.startNoiseRun(s, fixed);
		let idc = 0;
		try {
			let best: Layout | null = null;
			let bestKey = -Infinity;
			for (const c of cands.slice(0, this.noiseRun ? 5 : 1)) {
				const L = this.newLayout(s);
				for (const t of fixed) L.add(t);
				let wsum = 0;
				// stärkster Wind zuerst: mit Lärmgrenzen fallen die schwächsten weg
				for (const [x, y, f] of [...c.pts].sort((a, b) => b[2] - a[2])) {
					let ok = true;
					// Abstandsregel auch innerhalb des Musters (enger als die Regel: einzelne Punkte fallen weg)
					for (let j = 0; j < L.n && ok; j++) if (!this.spacingOk(x - L.t[j].x, y - L.t[j].y, s, dirs)) ok = false;
					if (!ok) continue;
					const i = L.add({ id: `p${Date.now().toString(36)}${(idc++).toString(36)}`, x, y, locked: false });
					if (!L.noiseOk(false)) {
						L.remove(i);
						continue;
					}
					wsum += f;
				}
				if (this.noiseRun) this.exactNoiseFix(L, s);
				const n = L.t.filter((t) => !t.existing && !t.locked).length;
				const key = n * 1e7 + wsum;
				if (key > bestKey) {
					bestKey = key;
					best = L;
				}
			}
			const L = best!;
			return {
				turbines: L.t.filter((t) => !t.existing).map((t) => ({ ...t })),
				evaluation: this.summarize(L, s, true),
				along: la,
				across: lc,
				angle: ((ang % 360) + 360) % 360,
				stagger: p.stagger,
				offsets: N * N
			};
		} finally {
			this.noiseRun = null;
		}
	}

	async optimize(
		start: Turbine[],
		s: WindSettings,
		budgetMs: number,
		h: { aborted: () => boolean; tick: () => Promise<void>; progress: (p: OptimizeProgress) => void },
		/** alles = ganzes Verfahren; start = nur Startbelegung; abkuehlen = von der jetzigen Anordnung aus abkühlen */
		step: OptimizeStep = 'alles',
		/** Zahl der Lösungen (1–3): weitere, deutlich andere als Alternativen im letzten Fortschritt */
		alts = 1
	) {
		const t0 = performance.now();
		const dirs = this.dirs(s);
		const rng = mulberry32(s.seed >>> 0 || 1);
		const fixed = this.withExisting(start.filter((t) => t.locked || t.existing), s);
		this.startNoiseRun(s, fixed);
		try {
			await this.optimizeRun(start, s, budgetMs, h, step, t0, dirs, rng, fixed, alts);
		} finally {
			this.noiseRun = null;
		}
	}

	private async optimizeRun(
		start: Turbine[],
		s: WindSettings,
		budgetMs: number,
		h: { aborted: () => boolean; tick: () => Promise<void>; progress: (p: OptimizeProgress) => void },
		step: OptimizeStep,
		t0: number,
		dirs: Dirs,
		rng: () => number,
		fixed: Turbine[],
		alts: number
	) {
		const cand = this.candidates(s);
		const w = this.area.w;
		/** Startbelegungen für Alternativen (beste zuerst) */
		const pool: { L: Layout; obj: number }[] = [];
		const keep = (L: Layout, obj: number) => {
			if (alts <= 1) return;
			pool.push({ L, obj });
			if (pool.length > 16) {
				pool.sort((a, b) => b.obj - a.obj);
				pool.length = 16;
			}
		};
		/** Zwei Lösungen deutlich verschieden: höchstens 60 % der freien Anlagen haben ein Gegenstück näher als 1 D */
		const distinct = (A: Layout, Bl: Layout) => {
			const fa = A.t.filter((t) => !t.existing && !t.locked);
			const fb = Bl.t.filter((t) => !t.existing && !t.locked);
			if (!fa.length || !fb.length) return fa.length !== fb.length;
			let same = 0;
			for (const a of fa) if (fb.some((b) => Math.hypot(a.x - b.x, a.y - b.y) < D)) same++;
			return same / Math.max(fa.length, fb.length) <= 0.6;
		};
		const candXY = (k: number): [number, number] => {
			const i = cand[k];
			// innerhalb der 25-m-Zelle zufällig verschieben; zulässig ist die
			// Zelle nur für ihre Mitte geprüft (Rotor in der Fläche hängt vom
			// genauen Punkt ab), daher den versetzten Punkt nachprüfen
			for (let k = 0; k < 4; k++) {
				const p = this.area.toXY((i % w) + rng(), Math.floor(i / w) + rng());
				if (!this.siteReason(p[0], p[1], s, true)) return p;
			}
			return this.area.toXY((i % w) + 0.5, Math.floor(i / w) + 0.5);
		};
		let idCounter = 0;
		const newId = () => `o${Date.now().toString(36)}${(idCounter++).toString(36)}`;
		const report = (L: Layout, phase: string, done: boolean, spread: [number, number] | null, log?: string, alternatives?: OptimizeProgress['alternatives']) =>
			h.progress({
				log,
				alternatives,
				turbines: L.t.filter((t) => !t.existing).map((t) => ({ ...t })),
				evaluation: this.summarize(L, s, done),
				phase,
				elapsedMs: performance.now() - t0,
				done,
				spread
			});
		if (!cand.length) {
			const L = this.newLayout(s);
			for (const t of fixed) L.add(t);
			report(L, 'keine zulässigen Standorte', true, null);
			return;
		}
		// scale > 1: vergrößerte Abstandsellipse (gierige Füllung eines Starts); Abkühlen nur mit dem Minimum
		const fits = (L: Layout, x: number, y: number, skip = -1, scale = 1) => {
			for (let j = 0; j < L.n; j++) if (j !== skip && !this.spacingOk(x - L.t[j].x, y - L.t[j].y, s, dirs, scale)) return false;
			return true;
		};

		// Gierig füllen: Punkte nach Wind, Abstand + Lärmgrenze + Ziel prüfen
		const tryAdd = (L: Layout, x: number, y: number, obj: { v: number }, scale = 1): boolean => {
			if (!fits(L, x, y, -1, scale)) return false;
			const i = L.add({ id: newId(), x, y, locked: false });
			if (!L.noiseOk()) {
				L.remove(i);
				return false;
			}
			// Ziel nur, wenn die Anlage einem bestehenden Park beitritt: die erste
			// Anlage eines neuen Parks trägt dessen Fixkosten allein und senkt das
			// Ziel fast immer. Neue Parks prüft dropBadParks danach als Ganzes.
			if (s.objective === 'kostendeckung' && s.economy && this.joinsPark(L, i, s.economy.parkDistM)) {
				const o = this.objective(L, s);
				if (o < obj.v) {
					L.remove(i);
					return false;
				}
				obj.v = o;
			} else obj.v = this.objective(L, s);
			return true;
		};
		const { x0, y0, x1, y1 } = this.selBox;
		const [bx0, by1] = this.area.toXY(x0, y0);
		const [bx1, by0] = this.area.toXY(x1, y1);
		const cxm = (bx0 + bx1) / 2, cym = (by0 + by1) / 2;
		const radius = Math.hypot(bx1 - bx0, by1 - by0) / 2 + D;
		/** Versetztes Raster (Winkel, Weiten, Versatz), windstärkste Punkte zuerst gefüllt. */
		const lattice = (ang: number, la: number, lc: number, offA: number, offB: number, scale = 1): Layout => {
			const L = this.newLayout(s);
			for (const t of fixed) L.add(t);
			const rad = (ang * Math.PI) / 180;
			const ax = Math.sin(rad), ay = Math.cos(rad); // längs
			const bxv = Math.cos(rad), byv = -Math.sin(rad); // quer
			const pts: [number, number, number][] = [];
			for (let a = -radius; a <= radius; a += la)
				for (let b = -radius; b <= radius; b += lc) {
					// versetzte Reihen
					const bb = b + offB + (Math.round(a / la) % 2 ? lc / 2 : 0);
					const x = cxm + (a + offA) * ax + bb * bxv;
					const y = cym + (a + offA) * ay + bb * byv;
					if (this.siteReason(x, y, s, true)) continue;
					pts.push([x, y, this.flhAt(x, y)]);
				}
			pts.sort((p, q) => q[2] - p[2]);
			const obj = { v: this.objective(L, s) };
			for (const [x, y] of pts) tryAdd(L, x, y, obj, scale);
			this.dropBadParks(L, s);
			return L;
		};
		/** Jetzige Anordnung, soweit zulässig (Ausgang für „weiter suchen" und „weiter abkühlen"). */
		const current = start.filter((t) => !t.locked && !t.existing);
		const currentLayout = (): Layout => {
			const L = this.newLayout(s);
			for (const t of fixed) L.add(t);
			for (const t of current)
				if (!this.siteReason(t.x, t.y, s, true) && fits(L, t.x, t.y)) {
					const i = L.add(t);
					if (!L.noiseOk(false)) L.remove(i);
				}
			return L;
		};

		/** Rasterweiten längs/quer: bei „Windrose“ d(Hauptrichtung) und d(Hauptrichtung + 90°). */
		const baseSpacing = (): [number, number] =>
			(s.spacingRule ?? 'rose') === 'rose'
				? [this.roseDist(s, dirs, dirs.mainDeg), this.roseDist(s, dirs, dirs.mainDeg + 90)]
				: [s.spacingAlong * D, s.spacingAcross * D];
		/** Sicherung + Abschluss: Anlagen entfernen, deren Wegfall das Ziel erhöht (gilt für jedes Verfahren). */
		const finish = (ts: Turbine[]): Layout => {
			const B = this.newLayout(s);
			for (const t of ts) if (t.existing || t.locked || !this.siteReason(t.x, t.y, s, true)) B.add(t);
			this.repairNoise(B);
			this.exactNoiseFix(B, s);
			this.prune(B, s);
			return B;
		};
		let startNo = 0;
		let bestL: Layout | null = null;
		let bestObj = -Infinity;
		let spread: [number, number] | null = null;
		const method = s.method ?? 'starts_abkuehlen';
		const doStart = step !== 'abkuehlen';
		const doAnneal = step === 'abkuehlen' || (step === 'alles' && method === 'starts_abkuehlen');

		if (!doStart) {
			bestL = currentLayout();
			bestObj = this.objective(bestL, s);
		} else if (method === 'zufall') {
			// Grundlinie: zufällige zulässige Standorte, bis nichts mehr passt
			const L = this.newLayout(s);
			for (const t of fixed) L.add(t);
			const obj = { v: this.objective(L, s) };
			let miss = 0, tries = 0;
			while (miss < 3000 && performance.now() - t0 < budgetMs) {
				tries++;
				const [x, y] = candXY(Math.floor(rng() * cand.length));
				if (tryAdd(L, x, y, obj)) miss = 0;
				else miss++;
				if (tries % 500 === 0) {
					await h.tick();
					if (h.aborted()) return;
				}
			}
			this.dropBadParks(L, s);
			bestL = finish(L.t);
			bestObj = this.objective(bestL, s);
			report(bestL, 'Zufall', false, null, this.logLine(`Zufall (${tries.toLocaleString('de-AT')} Versuche)`, bestL, s));
		} else if (method === 'gierig') {
			// Ein Raster in Hauptwindrichtung, genau die Abstandsregel, fester Versatz
			let [la, lc] = baseSpacing();
			if (s.freeSpacing) {
				la = Math.max(5 * D, s.minSpacingD * D);
				lc = Math.max(3 * D, s.minSpacingD * D);
			}
			bestL = finish(lattice(dirs.mainDeg, la, lc, 0, 0).t);
			bestObj = this.objective(bestL, s);
			report(bestL, 'Raster', false, null, this.logLine('Gierig (ein Raster in Hauptwindrichtung)', bestL, s));
		} else {
			// Mehrere Starts: gedrehte Raster, gierig gefüllt
			const results: number[] = [];
			const nets: number[] = [];
			const startBudget = method === 'starts' || step === 'start' ? budgetMs : budgetMs * 0.35;
			let bestMult = 1;
			let bestTxt = '';
			if (current.length) {
				const L = currentLayout();
				bestObj = this.objective(L, s);
				bestL = L;
				results.push(bestObj);
			}
			// Raster je Fläche (systematisch verschoben und gedreht), dann Lücken füllen
			if (!s.freeSpacing) {
				for (const mult of [1, 1.2, 1.4]) {
					const L = this.areaLattices(s, dirs, fixed, mult, newId);
					this.nudgeFill(L, s, dirs, cand, rng, newId, 300);
					const obj = this.objective(L, s);
					results.push(obj);
					nets.push(this.ownNet(L));
					keep(L, obj);
					if (obj > bestObj) {
						bestObj = obj;
						bestL = L;
						bestMult = mult;
						bestTxt = 'Raster je Fläche';
						report(L, `Raster je Fläche ${mult.toLocaleString('de-AT')}×`, false, null);
					}
					await h.tick();
					if (h.aborted()) return;
				}
			}
			while (performance.now() - t0 < startBudget || startNo < 2) {
				const ang = dirs.mainDeg + (startNo === 0 ? 0 : (rng() - 0.5) * 60);
				// Rasterweite: Vielfache der Abstandsregel; die ersten Starts gehen von
				// weit (2,0×) nach eng (1,0×), danach zufällig
				const MULTS = [2.0, 1.7, 1.4, 1.2, 1.0];
				const mult = startNo < MULTS.length ? MULTS[startNo] : MULTS[Math.floor(rng() * MULTS.length)];
				const [la0, lc0] = baseSpacing();
				let la = la0 * mult, lc = lc0 * mult;
				if (s.freeSpacing) {
					la = [3, 4, 5, 6, 7][Math.floor(rng() * 5)] * D;
					lc = [2.5, 3, 4, 5][Math.floor(rng() * 4)] * D;
					la = Math.max(la, s.minSpacingD * D);
					lc = Math.max(lc, s.minSpacingD * D);
				}
				const L = lattice(ang, la, lc, rng() * la, rng() * lc, s.freeSpacing ? 1 : mult);
				const obj = this.objective(L, s);
				results.push(obj);
				nets.push(this.ownNet(L));
				keep(L, obj);
				if (obj > bestObj) {
					bestObj = obj;
					bestL = L;
					bestMult = mult;
					bestTxt = '';
					report(L, `Start ${startNo + 1}`, false, null);
				}
				startNo++;
				await h.tick();
				if (h.aborted()) return;
			}
			if (nets.length) spread = [Math.min(...nets) / 1000, Math.max(...nets) / 1000];
			bestL = finish(bestL!.t);
			bestObj = this.objective(bestL, s);
			const rasterTxt = s.freeSpacing ? 'Abstände frei' : `${bestTxt || 'Raster'} ${bestMult.toLocaleString('de-AT')}×`;
			report(bestL!, 'Startbelegung', false, spread, this.logLine(`Startbelegung (${rasterTxt}, ${startNo} Starts)`, bestL!, s));
		}

		// Spätere Anlagen drücken den Ertrag früherer: Startbelegung schon hier prüfen
		const startFinal = finish(bestL!.t); // eigene Kopie: das Abkühlen ändert bestL
		if (!doAnneal) {
			const alt: Layout[] = [];
			for (const p of pool.sort((a, b) => b.obj - a.obj)) {
				if (alt.length >= Math.min(2, alts - 1)) break;
				const F = finish(p.L.t);
				if (distinct(F, startFinal) && alt.every((q) => distinct(F, q))) alt.push(F);
			}
			const alternatives = alt.map((A) => ({ turbines: A.t.filter((t) => !t.existing).map((t) => ({ ...t })), evaluation: this.summarize(A, s, true) }));
			report(startFinal, 'fertig', true, spread, undefined, alts > 1 ? alternatives : undefined);
			return;
		}

		// 2./3. Lokale Suche mit simuliertem Abkühlen (bis endAt; live: Zwischenstände melden)
		const anneal = async (L: Layout, endAt: number, live: boolean): Promise<{ bestPos: Turbine[]; iter: number } | null> => {
			let cur = this.objective(L, s);
			let best = cur;
			let bestPos = L.t.map((t) => ({ ...t }));
			const T0 = Math.max(1e-6, Math.abs(cur) * (s.objective === 'kostendeckung' ? 0.01 : 0.002));
			const saStart = performance.now();
			const saBudget = endAt - saStart;
			let lastReport = saStart;
			let iter = 0;
			const freeIdx = () => {
				const r: number[] = [];
				for (let i = 0; i < L.n; i++) if (!L.t[i].existing && !L.t[i].locked) r.push(i);
				return r;
			};
			while (performance.now() < endAt) {
				iter++;
				const frac = Math.min(1, (performance.now() - saStart) / Math.max(1, saBudget));
				const T = T0 * Math.pow(1e-3, frac);
				const free = freeIdx();
				const r = rng();
				let undo: (() => void) | null = null;
				if (free.length && r < 0.6) {
					// verschieben
					const i = free[Math.floor(rng() * free.length)];
					const t = L.t[i];
					const step = D * (0.15 + 1.5 * (1 - frac));
					const nx = t.x + gauss(rng) * step;
					const ny = t.y + gauss(rng) * step;
					if (this.siteReason(nx, ny, s, true) || !fits(L, nx, ny, i)) continue;
					const ox = t.x, oy = t.y;
					L.move(i, nx, ny);
					if (!L.noiseOk()) {
						L.move(i, ox, oy);
						continue;
					}
					undo = () => L.move(i, ox, oy);
				} else if (free.length && r < 0.72) {
					// springen (= tauschen gegen einen neuen Standort)
					const i = free[Math.floor(rng() * free.length)];
					const [nx, ny] = candXY(Math.floor(rng() * cand.length));
					if (!fits(L, nx, ny, i)) continue;
					const old = L.t[i];
					L.remove(i);
					const k = L.add({ ...old, x: nx, y: ny });
					if (!L.noiseOk()) {
						L.remove(k);
						L.insertAt(i, old);
						continue;
					}
					undo = () => {
						L.remove(k);
						L.insertAt(i, old);
					};
				} else if (r < 0.88) {
					// hinzufügen
					const [nx, ny] = candXY(Math.floor(rng() * cand.length));
					if (!fits(L, nx, ny)) continue;
					const i = L.add({ id: newId(), x: nx, y: ny, locked: false });
					if (!L.noiseOk()) {
						L.remove(i);
						continue;
					}
					undo = () => L.remove(i);
				} else if (free.length) {
					// entfernen
					const i = free[Math.floor(rng() * free.length)];
					const t = L.t[i];
					L.remove(i);
					undo = () => L.insertAt(i, t);
				} else continue;
				const o = this.objective(L, s);
				if (o >= cur || rng() < Math.exp((o - cur) / T)) {
					cur = o;
					if (o > best) {
						best = o;
						bestPos = L.t.map((t) => ({ ...t }));
					}
				} else undo!();
				// gelegentliche Störung: Gruppe entfernen und gierig neu füllen
				if (iter % 400 === 0 && free.length > 3 && frac < 0.7) {
					const k = 1 + Math.floor(rng() * Math.min(4, free.length / 3));
					for (let q = 0; q < k; q++) {
						const fr = freeIdx();
						if (!fr.length) break;
						L.remove(fr[Math.floor(rng() * fr.length)]);
					}
					for (let q = 0; q < 40; q++) {
						const [nx, ny] = candXY(Math.floor(rng() * cand.length));
						if (!fits(L, nx, ny)) continue;
						const before = this.objective(L, s);
						const i = L.add({ id: newId(), x: nx, y: ny, locked: false });
						if (!L.noiseOk() || this.objective(L, s) < before) L.remove(i);
					}
					cur = this.objective(L, s);
					if (cur > best) {
						best = cur;
						bestPos = L.t.map((t) => ({ ...t }));
					}
				}
				if (iter % 25 === 0) {
					if (L.drift() > 2000) L.rebuild();
					const now = performance.now();
					if (live && now - lastReport > 350) {
						lastReport = now;
						const B = this.newLayout(s);
						for (const t of bestPos) B.add(t);
						report(B, 'Suche', false, spread);
					}
					await h.tick();
					if (h.aborted()) return null;
				}
			}
			return { bestPos, iter };
		};
		const saStart = performance.now();
		const objStart = this.objective(startFinal, s);
		const covStart = this.coverageOf(startFinal, s);
		const nAlt = Math.max(0, Math.min(2, alts - 1));
		// mit Alternativen: 60 % der Restzeit für die beste Lösung, der Rest zu gleichen Teilen
		const mainEnd = nAlt ? saStart + (t0 + budgetMs - saStart) * 0.6 : t0 + budgetMs;
		const ar = await anneal(bestL!, mainEnd, true);
		if (!ar) return;
		const { bestPos, iter } = ar;
		// Beste Anordnung des Abkühlens nach der Abschlussprüfung; fällt sie hinter
		// die (ebenso geprüfte) Ausgangsanordnung zurück, bleibt diese
		let B = finish(bestPos);
		if (this.objective(B, s) < this.objective(startFinal, s)) B = startFinal;
		const secs = Math.round((performance.now() - saStart) / 1000);
		// Alternativen: die besten deutlich anderen Startbelegungen, kurz abgekühlt
		const altOut: Layout[] = [];
		if (nAlt) {
			const per = (t0 + budgetMs - performance.now()) / nAlt;
			for (const p of pool.sort((a, b) => b.obj - a.obj)) {
				if (altOut.length >= nAlt) break;
				if (!distinct(p.L, B) || altOut.some((q) => !distinct(p.L, q))) continue;
				const A = finish(p.L.t);
				const r = await anneal(A, performance.now() + per, false);
				if (!r) return;
				const F = finish(r.bestPos);
				if (distinct(F, B) && altOut.every((q) => distinct(F, q))) altOut.push(F);
			}
		}
		// ist eine Alternative besser als die beste (kurze Rechenzeit), tauschen: die beste kommt zuerst
		altOut.sort((a, b) => this.objective(b, s) - this.objective(a, s));
		if (altOut.length && this.objective(altOut[0], s) > this.objective(B, s)) [B, altOut[0]] = [altOut[0], B];
		const alternatives = altOut.map((A) => ({ turbines: A.t.filter((t) => !t.existing).map((t) => ({ ...t })), evaluation: this.summarize(A, s, true) }));
		const covEnd = this.coverageOf(B, s);
		const gain =
			covStart && covEnd ? covEnd / covStart - 1 : objStart > 0 ? this.objective(B, s) / objStart - 1 : 0;
		const pct = `${gain >= 0 ? '+' : '−'}${Math.abs(Math.round(gain * 100))} %`;
		report(
			B,
			`fertig (${startNo ? `${startNo} Starts, ` : ''}${iter} Schritte)`,
			true,
			spread,
			this.logLine(`Abkühlen ${secs} s (${iter.toLocaleString('de-AT')} Schritte)`, B, s) + ` (${pct})`,
			alternatives
		);
	}
}

/**
 * Anordnung mit inkrementell gepflegten Nachlaufdefiziten: Verschieben,
 * Hinzufügen und Entfernen einer Anlage rechnen nur deren Paare neu.
 */
class Layout {
	t: Turbine[] = [];
	n = 0;
	private z: number[] = [];
	private v: Float64Array[] = [];
	private ct: Float64Array[] = [];
	private g: number[] = [];
	private def: Float64Array[] = [];
	meanWs: number[] = [];
	shelter: number[] = [];
	private ops = 0;
	/** Lärmbeitrag je Anlage (nur mit Lärmgrenzen im Lauf) */
	private nc: (NoiseContrib | null)[] = [];
	private wakeFn: (x: number, r2: number, ct: number) => number;
	/** Lineare Überlagerung (Option), sonst Quadratsumme (Vorgabe) */
	private lin: boolean;

	constructor(
		private m: WindModel,
		private s: WindSettings,
		private dirs: Dirs,
		private nz: { st: NoiseState; of: (t: Turbine) => NoiseContrib | null; run: NoiseRun } | null = null
	) {
		const ti = s.ti;
		this.lin = s.superposition === 'linear';
		this.wakeFn = s.wake === 'jensen' ? (x, r2, ct) => jensenDeficit(x, r2, D, ct) : (x, r2, ct) => gaussDeficit(x, r2, D, ct, ti);
	}

	clone(): Layout {
		const c = new Layout(this.m, this.s, this.dirs, this.nz ? { ...this.nz, st: this.nz.st.clone() } : null);
		c.nc = this.nc.slice();
		c.t = this.t.map((t) => ({ ...t }));
		c.n = this.n;
		c.z = [...this.z];
		c.v = this.v.slice();
		c.ct = this.ct.slice();
		c.g = [...this.g];
		c.def = this.def.map((d) => d.slice());
		c.meanWs = [...this.meanWs];
		c.shelter = [...this.shelter];
		return c;
	}

	/** Beitrag j → i (Vorzeichen ±1) zu den Defiziten von i (linear summiert oder quadriert). */
	private pair(j: number, i: number, sign: number) {
		const a = this.t[j];
		const b = this.t[i];
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const dz = this.z[i] - this.z[j];
		const dist2 = dx * dx + dy * dy;
		if (dist2 > (60 * D) ** 2) return; // jenseits von 60 D vernachlässigbar
		const d = this.dirs;
		const ctj = this.ct[j];
		const di = this.def[i];
		for (let k = 0; k < ND; k++) {
			const x = dx * d.ux[k] + dy * d.uy[k];
			if (x <= 0) continue;
			const lat = dx * d.uy[k] - dy * d.ux[k];
			if (Math.abs(lat) > 0.25 * x + 2 * D) continue;
			const r2 = lat * lat + dz * dz;
			const base = k * NB;
			for (let q = 0; q < NB; q++) {
				const df = this.wakeFn(x, r2, ctj[base + q]);
				if (df > 0) di[base + q] += sign * (this.lin ? df : df * df);
			}
		}
	}

	private load(i: number) {
		const tt = this.t[i];
		const sd = this.m.siteData(tt.x, tt.y, this.s, this.dirs);
		this.z[i] = sd.z;
		this.v[i] = sd.v;
		this.ct[i] = sd.ct;
		this.g[i] = sd.g;
		this.meanWs[i] = sd.meanWs;
		this.shelter[i] = sd.shelterDeg;
	}

	add(t: Turbine): number {
		const i = this.n++;
		this.t[i] = { ...t };
		this.load(i);
		this.def[i] = new Float64Array(ND * NB);
		if (this.nz) {
			this.nc[i] = this.nz.of(this.t[i]);
			this.nz.st.apply(this.nc[i], 1);
		}
		for (let j = 0; j < i; j++) {
			this.pair(j, i, 1);
			this.pair(i, j, 1);
		}
		this.ops++;
		return i;
	}

	insertAt(i: number, t: Turbine) {
		// Hängt hinten an und tauscht an Position i (Reihenfolge ist egal, Index soll stimmen)
		const k = this.add(t);
		if (k !== i) this.swap(i, k);
	}

	private swap(a: number, b: number) {
		const sw = <T>(arr: T[]) => {
			const tmp = arr[a];
			arr[a] = arr[b];
			arr[b] = tmp;
		};
		sw(this.t);
		sw(this.z);
		sw(this.v);
		sw(this.ct);
		sw(this.g);
		sw(this.def);
		sw(this.meanWs);
		sw(this.shelter);
		sw(this.nc);
	}

	remove(i: number) {
		for (let j = 0; j < this.n; j++) {
			if (j === i) continue;
			this.pair(i, j, -1);
		}
		if (this.nz) this.nz.st.apply(this.nc[i], -1);
		const last = this.n - 1;
		if (i !== last) this.swap(i, last);
		this.n--;
		this.t.length = this.n;
		this.z.length = this.n;
		this.v.length = this.n;
		this.ct.length = this.n;
		this.g.length = this.n;
		this.def.length = this.n;
		this.meanWs.length = this.n;
		this.shelter.length = this.n;
		this.nc.length = this.n;
		this.ops++;
	}

	move(i: number, x: number, y: number) {
		for (let j = 0; j < this.n; j++) if (j !== i) this.pair(i, j, -1);
		this.t[i].x = x;
		this.t[i].y = y;
		if (this.nz) {
			this.nz.st.apply(this.nc[i], -1);
			this.nc[i] = this.nz.of(this.t[i]);
			this.nz.st.apply(this.nc[i], 1);
		}
		this.load(i);
		this.def[i].fill(0);
		for (let j = 0; j < this.n; j++) {
			if (j === i) continue;
			this.pair(j, i, 1);
			this.pair(i, j, 1);
		}
		this.ops++;
	}

	drift() {
		return this.ops;
	}

	/** Lärmgrenzen eingehalten (immer wahr ohne Grenzen); count: Ablehnung je Kategorie zählen */
	noiseOk(count = true): boolean {
		if (!this.nz) return true;
		const st = this.nz.st;
		if (!st.over) return true;
		if (count) {
			if (st.overS) this.nz.run.rejS++;
			if (st.overH) this.nz.run.rejH++;
		}
		return false;
	}
	noiseOver(): number {
		return this.nz ? this.nz.st.over : 0;
	}
	noiseState(): NoiseState | null {
		return this.nz?.st ?? null;
	}
	noiseRun(): NoiseRun | null {
		return this.nz?.run ?? null;
	}

	/** Alle Defizite neu (gegen Rundungsfehler der Subtraktion). */
	rebuild() {
		for (let i = 0; i < this.n; i++) this.def[i].fill(0);
		for (let i = 0; i < this.n; i++) for (let j = 0; j < this.n; j++) if (i !== j) this.pair(j, i, 1);
		if (this.nz) {
			const st = this.nz.st;
			st.E.fill(0);
			st.overS = st.overH = 0;
			for (let i = 0; i < this.n; i++) st.apply(this.nc[i], 1);
		}
		this.ops = 0;
	}

	/** [brutto, netto] in MWh/a. */
	energy(i: number): [number, number] {
		const v = this.v[i];
		const df = this.def[i];
		const w = this.dirs.w;
		let pg = 0, pn = 0;
		for (let k = 0; k < ND; k++) {
			let sg = 0, sn = 0;
			const base = k * NB;
			for (let q = 0; q < NB; q++) {
				const vv = v[base + q];
				sg += power(vv);
				// linear: Summe der Defizite, gekappt bei 1; quadratisch: Wurzel der Quadratsumme
				const dd = df[base + q];
				sn += dd > 1e-12 ? power(vv * Math.max(0, 1 - (this.lin ? dd : Math.sqrt(dd)))) : power(vv);
			}
			pg += w[k] * sg;
			pn += w[k] * sn;
		}
		const f = (8760 * this.g[i]) / NB / 1000;
		return [pg * f, pn * f];
	}
}

/** Farbskala der Windkarte (0..1): hell gelb → grün-blau → dunkel violett, wahrnehmungsmäßig geordnet. */
const WIND_STOPS: [number, number, number][] = [
	[255, 255, 204],
	[199, 233, 180],
	[127, 205, 187],
	[65, 182, 196],
	[44, 127, 184],
	[37, 52, 148],
	[63, 0, 125]
];
export function windRamp(t: number): [number, number, number] {
	const u = Math.min(1, Math.max(0, t)) * (WIND_STOPS.length - 1);
	const i = Math.min(WIND_STOPS.length - 2, Math.floor(u));
	const f = u - i;
	const a = WIND_STOPS[i], b = WIND_STOPS[i + 1];
	return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function mulberry32(a: number) {
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function gauss(r: () => number) {
	const u = Math.max(1e-12, r());
	return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

interface NoiseRun {
	m: NoiseLimitModel;
	cap: Float64Array;
	of: (t: Turbine) => NoiseContrib | null;
	rejS: number;
	rejH: number;
	fixedOver: boolean;
}

export type { Dirs };
