/**
 * Flächenmodell des Labors (läuft im Worker).
 *
 * Ablauf je Rechnung, jeder Schritt nur, wenn seine Eingabe sich geändert hat:
 *   Quellen (Original ∪ hinzugefügt \ entfernt) → Distanzfeld je Familie
 *   → Zone (Schwellwert) → Ausschluss (Verodern mit festen Kriterien und
 *   eigenen Flächen) → Restfläche → Komponenten → Bild + Liste.
 *
 * Das Distanzfeld ist teuer (einige 10 ms), der Schwellwert billig: ein
 * Abstandsregler rechnet daher keine Transformation neu.
 */

import { edtSquared } from './edt';
import { bandSkala } from './scaled';
import { DIFF_GAINED, DIFF_LOST, EIGEN_MAP_RGBA, srcRgbaForFamily, rgbaForFamily, rgbaForFest, type RGBA } from '../ui/palette';
import { fillPolygon, labelComponents, traceComponents, ringsToPolygons, type Ring } from './raster';
import type { CellRect, LaborMeta } from './grid';
import type { RxSource } from '../wind/impact/receptors';

export type FamilyKey = 'siedlung' | 'hig' | 'nichtwohn' | 'seilbahn_geb' | 'gebaeude';
export const FAMILIES: FamilyKey[] = ['siedlung', 'hig', 'nichtwohn', 'seilbahn_geb', 'gebaeude'];
/** Klassen der Abstandszonen je Familie im Ergebnisraster (render). */
const FAM_CLS: Record<FamilyKey, number> = { siedlung: 3, hig: 4, gebaeude: 5, nichtwohn: 6, seilbahn_geb: 7 };
/** Klassen der Quellen selbst je Familie (eigene Farbe je Familie, palette.srcRgbaForFamily). */
export const SRC_CLS: Record<FamilyKey, number> = { siedlung: 8, hig: 9, gebaeude: 10, nichtwohn: 11, seilbahn_geb: 12 };
const isSrcCls = (c: number) => c >= 8 && c <= 12;

/** Vorrang beim Anklicken von Quellen (pickSource). */
const PICK_ORDER: FamilyKey[] = ['siedlung', 'hig', 'gebaeude', 'nichtwohn', 'seilbahn_geb'];

/** Treffer von pickSource: Quellgruppe einer Familie oder Zone eines festen Kriteriums. */
export type PickSourceHit =
	| { family: FamilyKey; fest?: undefined; label: string; cells: number; ha: number; polys: [number, number][][][] }
	| { fest: string; family?: undefined; label: string; cells: number; ha: number; polys: [number, number][][][] };

/**
 * Länder mit amtlichen Windkraftzonen im Band `official_wind_zoning` (laut
 * Manifest des Produzenten, Schema varianten-55-dez-2026; am TIF geprüft:
 * Zellen mit Zonenbit liegen in NÖ, Stmk, Bgld, Sbg, Ktn). Wien, OÖ, Tirol
 * und Vorarlberg haben keine.
 */
export const ZONE_LAENDER = ['Niederösterreich', 'Steiermark', 'Salzburg', 'Burgenland', 'Kärnten'];

export interface ZoneStats {
	selKm2: number;
	zoneKm2: number;
	laender: { name: string; selKm2: number; zoneKm2: number; covered: boolean }[];
	/** Produkt hat ein Zonenbit */
	hasBit: boolean;
}

export type EditKind ='add' | 'remove' | 'exclude' | 'release';

export interface Edit {
	id: string;
	kind: EditKind;
	/** Für add/remove: welche Quellfamilie. */
	family?: FamilyKey;
	/** Für exclude: Abstand um die Fläche in m (0 = nur die Fläche). */
	buffer_m?: number;
	/** Für release: nur dieses feste Kriterium (Schlüssel aus `fest`) aufheben; fehlt = alle Ausschlüsse. */
	fest?: string;
	/** Ringe in EPSG:31287 (Ost, Nord). */
	rings: [number, number][][];
}

export interface Params {
	/** Abstand je Familie in m; `null` = Vorgabe des Produzenten. */
	abstand: Record<FamilyKey, number | null>;
	/** Festes Kriterium aktiv? (Schlüssel aus flaechenlabor.json `fest`) */
	fest: Record<string, boolean>;
	view: 'analyse' | 'diff';
	/** Seehöhen-Grenze in m; null/fehlt = Vorgabe (festes Bit). Nur mit Band 5. */
	hoeheMax?: number | null;
	/** Hangneigungs-Grenze in Grad; null/fehlt = Vorgabe (festes Bit). Nur mit Band 6. */
	hangMaxGrad?: number | null;
	/** Mindest-Windleistungsdichte (W/m², 150 m); null/fehlt = Vorgabe (festes Bit). */
	windMin?: number | null;
	/** Familie ganz abgeschaltet: weder Quellen noch Abstand schließen aus (Legende im Labor). */
	off?: Partial<Record<FamilyKey, boolean>>;
}

export interface AreaInfo {
	id: number;
	cells: number;
	ha: number;
	atEdge: boolean;
	/** Beschriftungspunkt in EPSG:31287 */
	x: number;
	y: number;
}

export interface Piece {
	/** Ecken in EPSG:31287: links oben, rechts oben, rechts unten, links unten */
	corners: [number, number][];
	width: number;
	height: number;
	rgba: Uint8ClampedArray;
}

export interface ComputeResult {
	areas: AreaInfo[];
	restKm2: number;
	refKm2: number;
	gainedKm2: number;
	lostKm2: number;
	pieces: Piece[];
	timings: Record<string, number>;
}

/** Rohdaten des Fensters, wie aus flaechenlabor.tif gelesen. */
export interface WindowData {
	/** Fenster im Gesamtgitter (mit Rand). */
	win: CellRect;
	/** Arbeitsgebiet im Gesamtgitter. */
	area: CellRect;
	quellen: Uint16Array;
	fest: Uint16Array;
	land: Uint16Array;
	referenz: Uint16Array;
	/** Höhenklasse floor(m / 25) (Band `hoehe_klasse25`), 0 = keine Daten. */
	hoehe?: Uint16Array;
	/** Hangneigung in Prozent × 100 (Band `hang`; der Worker rechnet andere Skalen um). */
	hang?: Uint16Array;
	/** Windleistungsdichte 150 m als Rohwert (× `skalen.pd` = W/m²), 0 = keine Daten. */
	pd?: Uint16Array;
}

const PIECE = 400; // Zellen je Bild-Teilstück (10 km)

type Abort = () => boolean;

export class AreaModel {
	readonly w: number;
	readonly h: number;
	/** Gebiet im Fenster (Zellen) */
	readonly ax0: number;
	readonly ay0: number;
	readonly ax1: number;
	readonly ay1: number;
	private bit: Record<string, number> = {};
	private fixedBit: Record<string, number> = {};
	private refBit: Record<string, number> = {};

	private srcCache = new Map<string, { sig: string; mask: Uint8Array }>();
	private dfCache = new Map<string, { sig: string; d2: Float32Array }>();
	private zoneCache = new Map<string, { key: string; zone: Uint8Array | null }>();
	private editMasks = new Map<string, Uint8Array>();
	/** Ergebnis der letzten Rechnung (für Export und Stufe 2) */
	rest: Uint8Array | null = null;
	labels: Int32Array | null = null;
	lastAreas: AreaInfo[] = [];

	constructor(
		readonly meta: LaborMeta,
		readonly data: WindowData
	) {
		this.w = data.win.c1 - data.win.c0;
		this.h = data.win.r1 - data.win.r0;
		this.ax0 = data.area.c0 - data.win.c0;
		this.ay0 = data.area.r0 - data.win.r0;
		this.ax1 = data.area.c1 - data.win.c0;
		this.ay1 = data.area.r1 - data.win.r0;
		for (const q of meta.quellen) this.bit[q.key] = q.bit;
		for (const f of meta.fest) this.fixedBit[f.key] = f.bit;
		for (const r of meta.referenz) this.refBit[r.key] = r.bit;
	}

	/** EPSG:31287 → Zellkoordinaten im Fenster */
	toWin(x: number, y: number): [number, number] {
		const m = this.meta;
		return [(x - m.origin[0]) / m.pixel_m - this.data.win.c0, (m.origin[1] - y) / m.pixel_m - this.data.win.r0];
	}
	/** Zellkoordinaten im Fenster → EPSG:31287 */
	toXY(cx: number, cy: number): [number, number] {
		const m = this.meta;
		return [m.origin[0] + (cx + this.data.win.c0) * m.pixel_m, m.origin[1] - (cy + this.data.win.r0) * m.pixel_m];
	}

	private editMask(e: Edit): Uint8Array {
		let m = this.editMasks.get(e.id);
		if (m) return m;
		m = new Uint8Array(this.w * this.h);
		const rings: Ring[] = e.rings.map((r) => r.map(([x, y]) => this.toWin(x, y)));
		// Editieren nur im Gebiet: außerhalb wieder löschen.
		fillPolygon(m, this.w, this.h, rings, 1);
		for (let y = 0; y < this.h; y++) {
			const inY = y >= this.ay0 && y < this.ay1;
			for (let x = 0; x < this.w; x++) {
				if (!inY || x < this.ax0 || x >= this.ax1) m[y * this.w + x] = 0;
			}
		}
		this.editMasks.set(e.id, m);
		return m;
	}

	/** Wirksame Quelle einer Familie: (Original ∪ hinzugefügt) \ entfernt. */
	private source(fam: FamilyKey, edits: Edit[]): { sig: string; mask: Uint8Array } {
		const mine = edits.filter((e) => (e.kind === 'add' || e.kind === 'remove') && e.family === fam);
		const sig = mine.map((e) => e.kind[0] + e.id).join(',');
		const hit = this.srcCache.get(fam);
		if (hit && hit.sig === sig) return hit;
		const n = this.w * this.h;
		const mask = new Uint8Array(n);
		const b = this.bit[fam];
		const q = this.data.quellen;
		for (let i = 0; i < n; i++) mask[i] = (q[i] >> b) & 1;
		// Reihenfolge der Edits zählt: späteres Entfernen schlägt früheres Hinzufügen.
		for (const e of mine) {
			const m = this.editMask(e);
			const v = e.kind === 'add' ? 1 : 0;
			for (let i = 0; i < n; i++) if (m[i]) mask[i] = v;
		}
		const res = { sig, mask };
		this.srcCache.set(fam, res);
		return res;
	}

	private field(key: string, sig: string, mask: () => Uint8Array): Float32Array {
		const hit = this.dfCache.get(key);
		if (hit && hit.sig === sig) return hit.d2;
		const d2 = edtSquared(mask(), this.w, this.h, hit?.d2);
		this.dfCache.set(key, { sig, d2 });
		return d2;
	}

	private any(mask: Uint8Array): boolean {
		for (let i = 0; i < mask.length; i++) if (mask[i]) return true;
		return false;
	}

	/** Einstellungen der letzten Rechnung (für Abstandsangaben im Windradlabor) */
	lastParams: Params | null = null;
	lastEdits: Edit[] = [];

	/**
	 * Welche Abstände ein Punkt unterschreitet (frei gesetzte Windräder): je
	 * Quellfamilie der nötige und der tatsächliche Abstand zur nächsten
	 * Quellzelle (Zellmitten, Regel wie in compute), eigene Ausschlüsse mit
	 * Puffer und feste Ausschlusskriterien am Punkt. Stand der letzten Rechnung.
	 */
	sourceShortfall(x: number, y: number): { label: string; need: number; dist: number }[] {
		const p = this.lastParams ?? { abstand: {} as Params['abstand'], fest: {}, view: 'analyse' };
		const [fx, fy] = this.toWin(x, y);
		const c = Math.floor(fx), r = Math.floor(fy);
		const { w, h } = this;
		if (c < 0 || r < 0 || c >= w || r >= h) return [];
		const pix = this.meta.pixel_m;
		const i0 = r * w + c;
		const out: { label: string; need: number; dist: number }[] = [];
		const nearest = (mask: Uint8Array, needOf: (j: number) => number, maxNeed: number) => {
			const R = Math.ceil(maxNeed / pix);
			let worst: { need: number; dist: number } | null = null;
			for (let yy = Math.max(0, r - R); yy <= Math.min(h - 1, r + R); yy++)
				for (let xx = Math.max(0, c - R); xx <= Math.min(w - 1, c + R); xx++) {
					const j = yy * w + xx;
					if (!mask[j]) continue;
					const d = Math.hypot(xx - c, yy - r) * pix;
					const need = needOf(j);
					if (d <= need && (!worst || need - d > worst.need - worst.dist)) worst = { need, dist: d };
				}
			return worst;
		};
		const land = this.data.land;
		for (const fam of FAMILIES) {
			if (p.off?.[fam] || !(fam in this.bit)) continue;
			const def = this.meta.quellen.find((q) => q.key === fam);
			const user = p.abstand[fam] ?? null;
			const mask = this.source(fam, this.lastEdits).mask;
			let needOf: (j: number) => number;
			let maxNeed: number;
			if (fam === 'siedlung') {
				const je = this.meta.siedlung_abstand_je_land;
				const grenze = this.meta.siedlung_abstand_grenze_m;
				needOf = (j) => {
					const name = this.meta.laender[String(land[j])];
					const eigen = user ?? (name ? je[name] : grenze) ?? grenze;
					return land[j] === land[i0] ? eigen : (user ?? Math.min(eigen, grenze));
				};
				maxNeed = user ?? Math.max(grenze, ...Object.values(je));
			} else {
				const a = user ?? def?.abstand_m ?? 0;
				needOf = () => a;
				maxNeed = a;
			}
			if (!(maxNeed > 0)) continue;
			const wv = nearest(mask, needOf, maxNeed);
			if (wv) out.push({ label: def?.label ?? fam, ...wv });
		}
		for (const e of this.lastEdits) {
			if (e.kind !== 'exclude') continue;
			const b = Math.max(0, e.buffer_m ?? 0);
			const m = this.editMask(e);
			if (m[i0]) out.push({ label: 'eigener Ausschluss', need: b, dist: 0 });
			else if (b > 0) {
				const wv = nearest(m, () => b, b);
				if (wv) out.push({ label: 'eigener Ausschluss', ...wv });
			}
		}
		const fest = this.data.fest[i0];
		for (const f of this.meta.fest)
			if (f.ausschluss && p.fest[f.key] !== false && (fest >> f.bit) & 1) out.push({ label: f.label, need: 0, dist: 0 });
		return out;
	}

	async compute(params: Params, edits: Edit[], aborted: Abort, tick: () => Promise<void>): Promise<ComputeResult | null> {
		this.lastParams = params;
		this.lastEdits = edits;
		const t: Record<string, number> = {};
		let t0 = performance.now();
		const lap = (k: string) => {
			const t1 = performance.now();
			t[k] = (t[k] ?? 0) + t1 - t0;
			t0 = t1;
		};
		const { w, h } = this;
		const n = w * h;
		const pix = this.meta.pixel_m;
		const land = this.data.land;

		// Klassen je Zelle (für das Bild), kleinere Zahl = höhere Priorität
		const excl = new Uint8Array(n); // 0 frei
		// Klassen: 2 eigener Ausschluss, 3–7 Abstandszonen je Familie (FAM_CLS),
		// 8–12 Quellen je Familie (SRC_CLS), 16 + Bit je festem Kriterium.
		// Farben je Klasse: render() mit ui/palette.ts.
		const CLS = { eigen: 2 } as const;

		// --- Quellen und Zonen (je Familie gecacht: Distanzfeld UND Zone) --
		const zones: Partial<Record<FamilyKey, Uint8Array | null>> = {};
		const srcMasks: Uint8Array[] = [];
		for (const fam of FAMILIES) {
			const src = this.source(fam, edits);
			srcMasks.push(src.mask);
			lap('quellen');
			const def = this.meta.quellen.find((q) => q.key === fam)!;
			const user = params.abstand[fam];
			const m = src.mask;
			if (fam === 'siedlung') {
				const key = `${src.sig}|${user}`;
				const hit = this.zoneCache.get(fam);
				if (hit && hit.key === key) {
					zones[fam] = hit.zone;
				} else {
					// Grenzregel: je Herkunftsland ein Distanzfeld.
					const zone = new Uint8Array(n);
					const je = this.meta.siedlung_abstand_je_land;
					const grenze = this.meta.siedlung_abstand_grenze_m;
					const codes = new Set<number>();
					for (let i = 0; i < n; i++) if (m[i]) codes.add(land[i]);
					for (const code of codes) {
						const name = this.meta.laender[String(code)];
						const eigen = user ?? (name ? je[name] : grenze);
						const fremd = user ?? Math.min(eigen, grenze);
						const re = (eigen / pix) ** 2 + 1e-9;
						const rf = (fremd / pix) ** 2 + 1e-9;
						const d2 = this.field(`siedlung:${code}`, src.sig, () => {
							const s = new Uint8Array(n);
							for (let i = 0; i < n; i++) s[i] = m[i] && land[i] === code ? 1 : 0;
							return s;
						});
						for (let i = 0; i < n; i++) if (d2[i] <= (land[i] === code ? re : rf)) zone[i] = 1;
						await tick();
						if (aborted()) return null;
					}
					this.zoneCache.set(fam, { key, zone });
					zones[fam] = zone;
				}
				lap('siedlung');
			} else {
				const abstand = user ?? def.abstand_m ?? 0;
				const key = `${src.sig}|${abstand}`;
				const hit = this.zoneCache.get(fam);
				if (hit && hit.key === key) zones[fam] = hit.zone;
				else if (abstand > 0 && this.any(m)) {
					const r2 = (abstand / pix) ** 2 + 1e-9;
					const d2 = this.field(fam, src.sig, () => m);
					const zone = new Uint8Array(n);
					for (let i = 0; i < n; i++) zone[i] = d2[i] <= r2 ? 1 : 0;
					this.zoneCache.set(fam, { key, zone });
					zones[fam] = zone;
				} else {
					this.zoneCache.set(fam, { key, zone: null });
					zones[fam] = null;
				}
				lap(fam);
				await tick();
				if (aborted()) return null;
			}
		}

		// --- eigene Ausschlussflächen (optional mit Abstand) -------------
		const own = edits.filter((e) => e.kind === 'exclude');
		let eigenZone: Uint8Array | null = null;
		if (own.length) {
			eigenZone = new Uint8Array(n);
			const byBuffer = new Map<number, Edit[]>();
			for (const e of own) {
				const b = Math.max(0, e.buffer_m ?? 0);
				byBuffer.set(b, [...(byBuffer.get(b) ?? []), e]);
			}
			for (const [buf, list] of byBuffer) {
				const sig = list.map((e) => e.id).join(',');
				const union = new Uint8Array(n);
				for (const e of list) {
					const m = this.editMask(e);
					for (let i = 0; i < n; i++) if (m[i]) union[i] = 1;
				}
				if (buf > 0) {
					const r2 = (buf / pix) ** 2 + 1e-9;
					const d2 = this.field(`eigen:${buf}`, sig, () => union);
					for (let i = 0; i < n; i++) if (d2[i] <= r2) eigenZone[i] = 1;
				} else {
					for (let i = 0; i < n; i++) if (union[i]) eigenZone[i] = 1;
				}
			}
		}
		const release = edits.filter((e) => e.kind === 'release' && !e.fest).map((e) => this.editMask(e));
		// Aufheben nur eines festen Kriteriums: dessen Bit in der Fläche ausblenden
		const releaseKey = edits
			.filter((e) => e.kind === 'release' && e.fest && this.fixedBit[e.fest] !== undefined)
			.map((e) => ({ m: this.editMask(e), keep: ~(1 << this.fixedBit[e.fest!]) }));
		lap('eigen');

		// Abgeschaltete Familien (params.off): Quellen und Zone fallen weg
		if (params.off) {
			let empty: Uint8Array | null = null;
			FAMILIES.forEach((fam, k) => {
				if (!params.off![fam]) return;
				zones[fam] = null;
				srcMasks[k] = empty ??= new Uint8Array(n);
			});
		}

		// --- Zusammensetzen, nur im Gebiet -------------------------------
		// Feste Kriterien in Manifest-Reihenfolge: erstes gesetztes Bit bestimmt die Klasse
		const festOrder: [number, number][] = [];
		let festMask = 0;
		for (const f of this.meta.fest) {
			if (!f.ausschluss || params.fest[f.key] === false || f.key === 'hig_noe') continue;
			festOrder.push([1 << f.bit, 16 + f.bit]);
			festMask |= 1 << f.bit;
		}
		const higNoe = params.fest['hig_noe'] === false ? 0 : 1 << this.fixedBit['hig_noe'];
		const higNoeCls = 16 + this.fixedBit['hig_noe'];
		// Eigene Schwellen für Hang/Höhe: Bit aus den Rohbändern neu setzen
		// (Regel wie der Produzent: Hang aus, wenn pct > tan(grad)·100; Höhe aus, wenn m > max)
		const thr = thresholdBits(this.meta, this.fixedBit, params, this.data.hoehe, this.data.hang, this.data.pd);
		const fest = this.data.fest;
		const zS = zones.siedlung ?? null;
		const zH = zones.hig ?? null;
		const zG = (['gebaeude', 'nichtwohn', 'seilbahn_geb'] as const)
			.map((f) => [zones[f], FAM_CLS[f]] as const)
			.filter((z): z is readonly [Uint8Array, number] => !!z[0]);
		const [s0, s1, s2, s3, s4] = srcMasks;
		for (let y = this.ay0; y < this.ay1; y++) {
			const row = y * w;
			for (let x = this.ax0; x < this.ax1; x++) {
				const i = row + x;
				let c = 0;
				let v = fest[i];
				if (thr)
					v =
						(v & thr.clear) |
						(thr.hang && thr.hang[i] > thr.hangLim ? thr.hangBit : 0) |
						(thr.hoehe && thr.hoehe[i] > thr.hoeheLim ? thr.hoeheBit : 0) |
						(thr.pd && (thr.pd[i] === 0 || thr.pd[i] < thr.pdLim) ? thr.windBit : 0);
				for (const r of releaseKey) if (r.m[i]) v &= r.keep;
				// Quellen, Vorrang Siedlung > Häuser im Grünen > Gebäude > Nicht-Wohn > Seilbahn
				// (srcMasks in FAMILIES-Reihenfolge: siedlung, hig, nichtwohn, seilbahn_geb, gebaeude)
				if (s0[i]) c = SRC_CLS.siedlung;
				else if (s1[i]) c = SRC_CLS.hig;
				else if (s4[i]) c = SRC_CLS.gebaeude;
				else if (s2[i]) c = SRC_CLS.nichtwohn;
				else if (s3[i]) c = SRC_CLS.seilbahn_geb;
				else if (eigenZone && eigenZone[i]) c = CLS.eigen;
				else if (zS && zS[i]) c = FAM_CLS.siedlung;
				else if (zH && zH[i]) c = FAM_CLS.hig;
				else if (v & higNoe) c = higNoeCls;
				else {
					for (let k = 0; k < zG.length; k++)
						if (zG[k][0][i]) {
							c = zG[k][1];
							break;
						}
					if (!c && v & festMask)
						for (const [b, k] of festOrder)
							if (v & b) {
								c = k;
								break;
							}
				}
				if (c > 1 && !isSrcCls(c) && release.length) for (const m of release) if (m[i]) c = 0;
				excl[i] = c;
			}
		}
		lap('fest');
		await tick();
		if (aborted()) return null;

		// --- Restfläche und Komponenten im Gebiet ------------------------
		const rest = new Uint8Array(n);
		const refRest = 1 << this.refBit['rest_roh'];
		const ref = this.data.referenz;
		// Rechengebiet wie der Produzent: Land-Band ODER vom Produzenten bewertete Zelle
		// (rest_roh / alle_ausschluesse). An der Staatsgrenze ist der Gültigkeitsbereich
		// des Produzenten etwas größer als das gerasterte Land-Band.
		const valid = this.validRefMask();
		let restCells = 0;
		let refCells = 0;
		let gained = 0;
		let lost = 0;
		for (let y = this.ay0; y < this.ay1; y++) {
			for (let x = this.ax0; x < this.ax1; x++) {
				const i = y * w + x;
				const r = excl[i] === 0 && (land[i] > 0 || (ref[i] & valid) !== 0) ? 1 : 0;
				rest[i] = r;
				const rr = ref[i] & refRest ? 1 : 0;
				restCells += r;
				refCells += rr;
				if (r && !rr) gained++;
				if (!r && rr) lost++;
			}
		}
		const comp = labelComponents(rest, w, h, this.ax0, this.ay0, this.ax1, this.ay1);
		lap('komponenten');
		// Beschriftungspunkt: Zelle mit größtem Abstand zum Rand der Fläche
		// (Chamfer 3-4, zwei Durchgänge: genau genug für eine Beschriftung)
		const inner = chamfer(rest, w, h, this.ax0, this.ay0, this.ax1, this.ay1);
		const best = new Int32Array(comp.count + 1).fill(-1);
		const bestIdx = new Int32Array(comp.count + 1);
		for (let y = this.ay0; y < this.ay1; y++)
			for (let x = this.ax0; x < this.ax1; x++) {
				const i = y * w + x;
				const l = comp.labels[i];
				if (l && inner[i] > best[l]) {
					best[l] = inner[i];
					bestIdx[l] = i;
				}
			}
		const cellHa = (pix * pix) / 10000;
		const areas: AreaInfo[] = [];
		for (let l = 1; l <= comp.count; l++) {
			const i = bestIdx[l];
			const [x, y] = this.toXY((i % w) + 0.5, Math.floor(i / w) + 0.5);
			areas.push({ id: l, cells: comp.size[l], ha: comp.size[l] * cellHa, atEdge: !!comp.touchesEdge[l], x, y });
		}
		areas.sort((a, b) => b.cells - a.cells);
		lap('beschriftung');

		this.rest = rest;
		this.labels = comp.labels;
		this.lastAreas = areas;

		// --- Bild ----------------------------------------------------------
		const pieces = this.render(excl, rest, params.view);
		lap('bild');

		const km2 = (pix * pix) / 1e6;
		return {
			areas,
			restKm2: restCells * km2,
			refKm2: refCells * km2,
			gainedKm2: gained * km2,
			lostKm2: lost * km2,
			pieces,
			timings: t
		};
	}

	/** Referenzbits, die eine Zelle als Teil des Produzenten-Rechengebiets markieren. */
	private validRefMask(): number {
		let v = 1 << this.refBit['rest_roh'];
		if (this.refBit['alle_ausschluesse'] !== undefined) v |= 1 << this.refBit['alle_ausschluesse'];
		return v;
	}

	private render(excl: Uint8Array, rest: Uint8Array, view: 'analyse' | 'diff'): Piece[] {
		// Farben je Klasse (RGBA); 0 = frei/Restfläche, separat
		// Farben wie die Legende (ui/palette.ts, aus den Bandfarben des Dashboards)
		const PAL: Record<number, RGBA> = { 2: EIGEN_MAP_RGBA };
		for (const f of FAMILIES) {
			PAL[FAM_CLS[f]] = rgbaForFamily(f);
			PAL[SRC_CLS[f]] = srcRgbaForFamily(f);
		}
		for (const f of this.meta.fest) PAL[16 + f.bit] = rgbaForFest(f.key, f.band);
		const { w } = this;
		const refRest = 1 << this.refBit['rest_roh'];
		const ref = this.data.referenz;
		const land = this.data.land;
		const valid = this.validRefMask();
		const out: Piece[] = [];
		for (let py = this.ay0; py < this.ay1; py += PIECE) {
			for (let px = this.ax0; px < this.ax1; px += PIECE) {
				const pw = Math.min(PIECE, this.ax1 - px);
				const ph = Math.min(PIECE, this.ay1 - py);
				const rgba = new Uint8ClampedArray(pw * ph * 4);
				for (let y = 0; y < ph; y++) {
					for (let x = 0; x < pw; x++) {
						const i = (py + y) * w + px + x;
						const o = (y * pw + x) * 4;
						if (land[i] === 0 && (ref[i] & valid) === 0) continue;
						let c: [number, number, number, number] | null = null;
						const wasRest = (ref[i] & refRest) !== 0;
						if (view === 'diff') {
							if (rest[i] && !wasRest) c = DIFF_GAINED;
							else if (!rest[i] && wasRest) c = DIFF_LOST;
							// unveränderte Restfläche: Vektor in Dashboard-Blau (LaborApp)
							else if (isSrcCls(excl[i])) c = PAL[excl[i]];
						} else {
							c = rest[i] ? null : (PAL[excl[i]] ?? null); // Restfläche als Vektor
						}
						if (!c) continue;
						rgba[o] = c[0];
						rgba[o + 1] = c[1];
						rgba[o + 2] = c[2];
						rgba[o + 3] = c[3];
					}
				}
				out.push({
					corners: [this.toXY(px, py), this.toXY(px + pw, py), this.toXY(px + pw, py + ph), this.toXY(px, py + ph)],
					width: pw,
					height: ph,
					rgba
				});
			}
		}
		return out;
	}

	/**
	 * Restflächen als Polygone in EPSG:31287 (nur die gewünschten Nummern,
	 * sonst alle). Außenring zuerst, Löcher danach.
	 */
	polygons(ids: number[] | null = null): { id: number; ha: number; atEdge: boolean; polys: [number, number][][][] }[] {
		if (!this.labels) return [];
		const wanted = ids ? new Set(ids) : null;
		const traced = traceComponents(this.labels, this.w, this.h, wanted);
		const info = new Map(this.lastAreas.map((a) => [a.id, a]));
		const out = [];
		for (const [id, rings] of traced) {
			const polys = ringsToPolygons(rings).map((p) => p.map((ring) => ring.map(([cx, cy]) => this.toXY(cx, cy))));
			const a = info.get(id)!;
			out.push({ id, ha: a.ha, atEdge: a.atEdge, polys });
		}
		out.sort((a, b) => b.ha - a.ha);
		return out;
	}

	/**
	 * Quelle per Klick wählen: Ist die Zelle unter (x, y) eine wirksame
	 * Quellzelle (Stand der letzten Rechnung, also mit Edits), kommt die
	 * zusammenhängende Gruppe (4er-Nachbarschaft, nur im Gebiet) dieser Familie
	 * als Polygone in EPSG:31287 zurück. Vorrang bei mehreren Familien:
	 * Siedlung > Häuser im Grünen > Gebäude > Nichtwohngebäude > Seilbahn.
	 * Sonst die Zone „Häuser im Grünen NÖ" (festes Kriterium), sonst null.
	 */
	pickSource(x: number, y: number): PickSourceHit | null {
		const [fx, fy] = this.toWin(x, y);
		const c = Math.floor(fx);
		const r = Math.floor(fy);
		if (c < this.ax0 || r < this.ay0 || c >= this.ax1 || r >= this.ay1) return null;
		const i = r * this.w + c;
		const cellHa = this.meta.pixel_m ** 2 / 10000;
		for (const fam of PICK_ORDER) {
			if (!(fam in this.bit)) continue;
			const mask = this.effectiveSource(fam);
			if (!mask[i]) continue;
			const { cells, polys } = this.component(mask, i);
			const label = this.meta.quellen.find((q) => q.key === fam)?.label ?? fam;
			return { family: fam, label, cells, ha: cells * cellHa, polys };
		}
		const fb = this.fixedBit['hig_noe'];
		if (fb !== undefined) {
			const f = this.data.fest;
			const n = this.w * this.h;
			const mask = new Uint8Array(n);
			for (let k = 0; k < n; k++) mask[k] = (f[k] >> fb) & 1;
			if (mask[i]) {
				const { cells, polys } = this.component(mask, i);
				const label = this.meta.fest.find((q) => q.key === 'hig_noe')?.label ?? 'hig_noe';
				return { fest: 'hig_noe', label, cells, ha: cells * cellHa, polys };
			}
		}
		return null;
	}

	/** Wirksame Quelle aus der letzten Rechnung (ohne Rechnung: Original). */
	private effectiveSource(fam: FamilyKey): Uint8Array {
		const hit = this.srcCache.get(fam);
		if (hit) return hit.mask;
		return this.source(fam, []).mask;
	}

	/** 4er-Komponente von `mask` mit Zelle `seed`, nur im Gebiet, als Polygone. */
	private component(mask: Uint8Array, seed: number): { cells: number; polys: [number, number][][][] } {
		const { w } = this;
		const lab = new Int32Array(w * this.h);
		const stack = [seed];
		lab[seed] = 1;
		let cells = 0;
		while (stack.length) {
			const k = stack.pop()!;
			cells++;
			const x = k % w;
			const y = (k - x) / w;
			const nb: [number, number][] = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
			for (const [nx, ny] of nb) {
				if (nx < this.ax0 || ny < this.ay0 || nx >= this.ax1 || ny >= this.ay1) continue;
				const j = ny * w + nx;
				if (mask[j] && !lab[j]) {
					lab[j] = 1;
					stack.push(j);
				}
			}
		}
		const rings = traceComponents(lab, w, this.h).get(1) ?? [];
		const polys = ringsToPolygons(rings).map((p) => p.map((ring) => ring.map(([cx, cy]) => this.toXY(cx, cy))));
		return { cells, polys };
	}

	/**
	 * Siedlung und Häuser im Grünen als Empfänger für Lärm/Schatten (Stand der
	 * letzten Rechnung, also mit Edits). `sig` ändert sich mit den Quellen.
	 */
	rxSource(): RxSource {
		const n = this.w * this.h;
		const get = (f: FamilyKey) => (f in this.bit ? this.effectiveSource(f) : new Uint8Array(n));
		const sig = (['siedlung', 'hig'] as FamilyKey[]).map((f) => this.srcCache.get(f)?.sig ?? '').join('|');
		return { w: this.w, h: this.h, siedlung: get('siedlung'), hig: get('hig'), toXY: (cx, cy) => this.toXY(cx, cy), sig };
	}

	/** Umrisse von Siedlung und Häusern im Grünen im ganzen Fenster (EPSG:31287). */
	sourceOutlines(): { siedlung: [number, number][][][]; hig: [number, number][][][] } {
		const rx = this.rxSource();
		const trace = (mask: Uint8Array) => {
			const { labels } = labelComponents(mask, this.w, this.h);
			const out: [number, number][][][] = [];
			for (const rings of traceComponents(labels, this.w, this.h).values())
				for (const p of ringsToPolygons(rings)) out.push(p.map((ring) => ring.map(([cx, cy]) => this.toXY(cx, cy))));
			return out;
		};
		// HiG ohne Zellen, die auch Siedlung sind (Siedlung hat Vorrang)
		const hig = rx.hig.slice();
		for (let i = 0; i < hig.length; i++) if (rx.siedlung[i]) hig[i] = 0;
		return { siedlung: trace(rx.siedlung), hig: trace(hig) };
	}

	/** Bit der amtlichen Windkraftzonen in `fest` (Schlüssel `zonen` bzw. Band `official_wind_zoning`), sonst undefined */
	zoneBit(): number | undefined {
		return this.meta.fest.find((f) => f.key === 'zonen' || f.band === 'official_wind_zoning')?.bit;
	}

	/**
	 * Auswahl auf gewidmete Windkraftzonen zuschneiden: Zellen der Auswahl ohne
	 * Zonenbit fallen weg. Ohne Zonenbit im Produkt bleibt die Auswahl leer.
	 */
	cutToZones(sel: Uint8Array): Uint8Array {
		const b = this.zoneBit();
		const out = new Uint8Array(sel.length);
		if (b === undefined) return out;
		const f = this.data.fest;
		for (let i = 0; i < sel.length; i++) if (sel[i] && (f[i] >> b) & 1) out[i] = 1;
		return out;
	}

	/** Gewählte Fläche, davon in Zonen, und je Land (für Bilanz und Hinweis) */
	zoneStats(ids: number[]): ZoneStats {
		const sel = this.selectionMask(ids);
		const cut = this.cutToZones(sel);
		const km2 = (this.meta.pixel_m * this.meta.pixel_m) / 1e6;
		const perLand = new Map<number, { sel: number; zone: number }>();
		let nSel = 0, nZone = 0;
		for (let i = 0; i < sel.length; i++) {
			if (!sel[i]) continue;
			nSel++;
			if (cut[i]) nZone++;
			const l = this.data.land[i];
			let e = perLand.get(l);
			if (!e) perLand.set(l, (e = { sel: 0, zone: 0 }));
			e.sel++;
			if (cut[i]) e.zone++;
		}
		const laender = [...perLand.entries()]
			.filter(([l]) => l > 0)
			.map(([l, e]) => {
				const name = this.meta.laender[String(l)] ?? String(l);
				return { name, selKm2: e.sel * km2, zoneKm2: e.zone * km2, covered: ZONE_LAENDER.includes(name) };
			})
			.sort((a, b) => b.selKm2 - a.selKm2);
		return { selKm2: nSel * km2, zoneKm2: nZone * km2, laender, hasBit: this.zoneBit() !== undefined };
	}

	/** Maske der gewählten Restflächen (für Stufe 2). */
	selectionMask(ids: number[]): Uint8Array {
		const m = new Uint8Array(this.w * this.h);
		if (!this.labels) return m;
		const s = new Set(ids);
		const L = this.labels;
		for (let i = 0; i < m.length; i++) if (L[i] && s.has(L[i])) m[i] = 1;
		return m;
	}
}

/** Chamfer-Distanz (3-4) zur nächsten Nicht-Rest-Zelle, nur im Rechteck. */
function chamfer(mask: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number): Int32Array {
	const d = new Int32Array(w * h);
	const BIG = 1 << 29;
	for (let y = y0; y < y1; y++)
		for (let x = x0; x < x1; x++) {
			const i = y * w + x;
			if (!mask[i]) continue;
			let v = BIG;
			if (y > y0) {
				v = Math.min(v, d[i - w] + 3);
				if (x > x0) v = Math.min(v, d[i - w - 1] + 4);
				if (x < x1 - 1) v = Math.min(v, d[i - w + 1] + 4);
			} else v = 3;
			if (x > x0) v = Math.min(v, d[i - 1] + 3);
			else v = Math.min(v, 3);
			d[i] = v;
		}
	for (let y = y1 - 1; y >= y0; y--)
		for (let x = x1 - 1; x >= x0; x--) {
			const i = y * w + x;
			if (!mask[i]) continue;
			let v = d[i];
			if (y < y1 - 1) {
				v = Math.min(v, d[i + w] + 3);
				if (x < x1 - 1) v = Math.min(v, d[i + w + 1] + 4);
				if (x > x0) v = Math.min(v, d[i + w - 1] + 4);
			} else v = Math.min(v, 3);
			if (x < x1 - 1) v = Math.min(v, d[i + 1] + 3);
			else v = Math.min(v, 3);
			d[i] = v;
		}
	return d;
}

/**
 * Schwellen für Hang/Höhe aus den Rohbändern (ganzzahliger Vergleich).
 * Gibt null zurück, wenn beide auf Vorgabe stehen oder die Bänder fehlen.
 * hang: Prozent × 100 > tan(grad)·100·100; hoehe: Klasse ≥ max/25.
 */
export function thresholdBits(
	meta: LaborMeta,
	fixedBit: Record<string, number>,
	params: Params,
	hoehe?: Uint16Array,
	hang?: Uint16Array,
	pd?: Uint16Array
) {
	const useWind = params.windMin != null && !!pd && fixedBit['wind'] !== undefined;
	const useHang = params.hangMaxGrad != null && !!hang && fixedBit['hang'] !== undefined;
	const useHoehe = params.hoeheMax != null && !!hoehe && fixedBit['hoehe'] !== undefined;
	if (!useHang && !useHoehe && !useWind) return null;
	const windBit = useWind ? 1 << fixedBit['wind'] : 0;
	// Rohwert × Skala = W/m² bzw. m (flaechenlabor.json `skalen`)
	const pdSkala = bandSkala(meta.skalen, 'pd');
	const hangBit = useHang ? 1 << fixedBit['hang'] : 0;
	const hoeheBit = useHoehe ? 1 << fixedBit['hoehe'] : 0;
	const skHang = 0.01; // Hang immer Prozent × 100 (Worker)
	const klasse = bandSkala(meta.skalen, 'hoehe_klasse25');
	return {
		clear: ~(hangBit | hoeheBit | windBit),
		// Wind: ausgeschlossen, wenn keine Daten oder pd < min
		pd: useWind ? pd! : null,
		windBit,
		pdLim: useWind ? params.windMin! / pdSkala : 0,
		hang: useHang ? hang! : null,
		hangBit,
		// Rohwert × skala = Prozent; Grenze in Rohwert-Einheiten
		hangLim: useHang ? Math.tan((params.hangMaxGrad! * Math.PI) / 180) * 100 / skHang : 0,
		hoehe: useHoehe ? hoehe! : null,
		hoeheBit,
		// Höhenklasse k = floor(m/25): ausgeschlossen, wenn k ≥ T/25 (⇔ m ≥ T)
		hoeheLim: useHoehe ? Math.ceil(params.hoeheMax! / klasse) - 0.5 : 0
	};
}
