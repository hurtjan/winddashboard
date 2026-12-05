/**
 * Lärm- und Schattenfeld des Windradlabors (läuft im Worker): Gitter über
 * Arbeitsgebiet + Rand, Rechnung, Farbbild und Isolinien. Reine Anzeige,
 * wirkt nicht auf Platzierung und Optimierung.
 */
import { toLonLat, toLambert } from '../../core/grid';
import type { Turbine, NoiseSettings, ShadowSettings, ImpactField, ImpactAt } from '../types';
import { TURBINE } from '../turbine';
import {
	cellX,
	cellY,
	detour,
	barrierDz,
	levelOne,
	lwaAt,
	noiseField,
	shieldField,
	RECEIVER_H,
	NOISE_DMAX,
	type FieldGrid,
	type NoiseSource
} from './noise';
import { shadowAt, shadowField, SHADOW_RANGE, SHADOW_R, type ShadowSource, type ShadowResult } from './shadow';
import { sunTable, type SunTable } from './sun';
import { isolines } from './contour';

/** Rand um das Arbeitsgebiet (m), für Lärm und Schatten */
export const IMPACT_MARGIN_M = 2000;
export const NOISE_CELL = 25;
/** Schatten: immer 25-m-Raster wie Lärm (Rechnung läuft in Teilen, abbrechbar) */
export const SHADOW_MAX_25 = Infinity;
export const NOISE_LEVELS = [35, 40, 45];
export const SHADOW_LEVELS_H = [10, 30, 60];
export const SHADOW_LEVELS_MIN = [30];
export const ZUSCHLAG_DB = 2;

export { DEFAULT_NOISE, DEFAULT_SHADOW } from '../types';

type RGBA = [number, number, number, number];
/**
 * Farbklassen mit Schwerpunkt auf dem Bereich der Wahrnehmung und der
 * Richtwerte: fein um 35–45 dB(A) bzw. 30 h/Jahr und 30 min/Tag. Nahe an den
 * Anlagen (deutlich über dem Richtwert) nur noch blass grau – dort ist die
 * Frage ohnehin entschieden. Unter der ersten Klasse durchsichtig.
 */
type Cls = { lo: number; rgba: RGBA; label: string };
export const NOISE_CLASSES: Cls[] = [
	{ lo: 28, rgba: [171, 217, 233, 110], label: '28–32 hörbar bei Stille' },
	{ lo: 32, rgba: [255, 255, 178, 140], label: '32–35' },
	{ lo: 35, rgba: [254, 217, 118, 165], label: '35–38' },
	{ lo: 38, rgba: [253, 141, 60, 175], label: '38–40' },
	{ lo: 40, rgba: [227, 26, 28, 180], label: '40–42' },
	{ lo: 42, rgba: [153, 0, 51, 180], label: '42–45' },
	{ lo: 45, rgba: [110, 110, 110, 70], label: '≥ 45 dB(A) nahe Anlage' }
];

export const SHADOW_CLASSES_H: Cls[] = [
	{ lo: 1, rgba: [218, 218, 235, 100], label: '1–10' },
	{ lo: 10, rgba: [188, 189, 220, 140], label: '10–20' },
	{ lo: 20, rgba: [128, 125, 186, 165], label: '20–30' },
	{ lo: 30, rgba: [227, 26, 28, 175], label: '30–45' },
	{ lo: 45, rgba: [153, 0, 51, 175], label: '45–60' },
	{ lo: 60, rgba: [110, 110, 110, 70], label: '≥ 60 h/Jahr nahe Anlage' }
];

export const SHADOW_CLASSES_MIN: Cls[] = [
	{ lo: 1, rgba: [218, 218, 235, 100], label: '1–10' },
	{ lo: 10, rgba: [188, 189, 220, 140], label: '10–20' },
	{ lo: 20, rgba: [128, 125, 186, 165], label: '20–30' },
	{ lo: 30, rgba: [227, 26, 28, 175], label: '30–45' },
	{ lo: 45, rgba: [153, 0, 51, 175], label: '45–60' },
	{ lo: 60, rgba: [110, 110, 110, 70], label: '≥ 60 min/Tag nahe Anlage' }
];

/** Legende für die Panels (gleiche Farben wie die Karte) */
export const legend = (cl: Cls[]) =>
	cl.map((c) => ({ color: `rgba(${c.rgba[0]},${c.rgba[1]},${c.rgba[2]},${(c.rgba[3] / 255).toFixed(2)})`, label: c.label }));

/** ΔL: Erhöhung des Hintergrunds L95 durch den Anlagenpegel L (dB). */
export const zusatz = (L: number, L95: number) => 10 * Math.log10(1 + 10 ** ((L - L95) / 10));

interface AreaLike {
	meta: { origin: [number, number]; pixel_m: number };
	data: { area: { c0: number; r0: number; c1: number; r1: number } };
}

interface Ctl {
	aborted?: () => boolean;
	tick?: () => Promise<void>;
}

export class ImpactModel {
	private zCache = new Map<number, { g: FieldGrid; z: Float32Array }>();
	private sun: SunTable | null = null;
	private fieldCache = new Map<string, ImpactField>();
	/** zuletzt gerechnete Anlagen und Einstellungen (für die Anzeige unter der Maus) */
	private lastNoise: { turbines: Turbine[]; s: NoiseSettings } | null = null;
	private lastShadow: { turbines: Turbine[] } | null = null;
	/** letztes Schattenergebnis vor der Anzeige (Umschalten h/Jahr ↔ min/Tag ohne neue Rechnung) */
	private rawShadow: { key: string; r: ShadowResult } | null = null;
	/** Hintergrund L95 (dB) je Punkt, sobald es Daten gibt (Schnittstelle, noch ohne Datei) */
	background: ((x: number, y: number) => number | null) | null = null;

	constructor(
		private area: AreaLike,
		private terrain: (x: number, y: number) => number
	) {}

	/** Gebiet (EPSG:31287): links, oben, rechts, unten */
	private bounds(): [number, number, number, number] {
		const { meta, data } = this.area;
		const p = meta.pixel_m;
		return [meta.origin[0] + data.area.c0 * p, meta.origin[1] - data.area.r0 * p, meta.origin[0] + data.area.c1 * p, meta.origin[1] - data.area.r1 * p];
	}

	grid(cs: number, margin = IMPACT_MARGIN_M): FieldGrid {
		const [l, t, r, b] = this.bounds();
		const x0 = Math.floor((l - margin) / cs) * cs;
		const y0 = Math.ceil((t + margin) / cs) * cs;
		return { x0, y0, cs, w: Math.ceil((r + margin - x0) / cs), h: Math.ceil((y0 - (b - margin)) / cs) };
	}

	/** Geländehöhe je Zelle (gecacht je Zellgröße) */
	ground(cs: number): { g: FieldGrid; z: Float32Array } {
		let hit = this.zCache.get(cs);
		if (!hit) {
			const g = this.grid(cs);
			const z = new Float32Array(g.w * g.h);
			for (let r = 0; r < g.h; r++) {
				const y = cellY(g, r);
				for (let c = 0; c < g.w; c++) z[r * g.w + c] = this.terrain(cellX(g, c), y);
			}
			hit = { g, z };
			this.zCache.set(cs, hit);
		}
		return hit;
	}

	/** Sonnentabelle für den Gebietsmittelpunkt (einmal je Gebiet) */
	sunTable(): SunTable {
		if (!this.sun) {
			const [l, t, r, b] = this.bounds();
			const cx = (l + r) / 2, cy = (t + b) / 2;
			const [lon, lat] = toLonLat(cx, cy);
			// Meridiankonvergenz: Richtung geographisch Nord im Gitter
			const [nx, ny] = toLambert(lon, lat + 0.05);
			const rot = (Math.atan2(nx - cx, ny - cy) * 180) / Math.PI;
			this.sun = sunTable(lat, lon, new Date().getUTCFullYear(), 5, 3, rot);
		}
		return this.sun;
	}

	private own(turbines: Turbine[]) {
		return turbines.filter((t) => !t.existing);
	}

	noiseSources(turbines: Turbine[], s: NoiseSettings): NoiseSource[] {
		const lw = lwaAt(s.ws) + (s.zuschlag ? ZUSCHLAG_DB : 0);
		return this.own(turbines).map((t) => ({ x: t.x, y: t.y, z: this.terrain(t.x, t.y) + TURBINE.hubM, lw }));
	}

	shadowSources(turbines: Turbine[]): ShadowSource[] {
		return this.own(turbines).map((t) => ({ x: t.x, y: t.y, z: this.terrain(t.x, t.y) + TURBINE.hubM }));
	}

	private key(kind: string, turbines: Turbine[], s: unknown) {
		return `${kind}|${JSON.stringify(s)}|${this.own(turbines)
			.map((t) => `${Math.round(t.x)},${Math.round(t.y)}`)
			.join(';')}`;
	}

	async noise(turbines: Turbine[], s: NoiseSettings, ctl: Ctl = {}): Promise<ImpactField | null> {
		const key = this.key('laerm', turbines, s);
		this.lastNoise = { turbines, s };
		const hit = this.fieldCache.get(key);
		if (hit) return clone(hit);
		const t0 = performance.now();
		const { g, z } = this.ground(NOISE_CELL);
		const zr = new Float32Array(z.length);
		for (let i = 0; i < z.length; i++) zr[i] = z[i] + RECEIVER_H;
		const src = this.noiseSources(turbines, s);
		let shield: (Float32Array | null)[] | undefined;
		if (s.gelaende) {
			shield = [];
			for (const so of src) {
				shield.push(shieldField(g, zr, so, this.terrain));
				if (ctl.tick) {
					await ctl.tick();
					if (ctl.aborted?.()) return null;
				}
			}
		}
		let L = noiseField(g, zr, src, { shield });
		let note: string | undefined;
		if (s.anzeige === 'zusatz') {
			if (!this.background) note = 'Hintergrunddaten fehlen noch – angezeigt wird der Pegel der Windräder.';
			else {
				const bg = this.background;
				const out = new Float32Array(L.length);
				for (let r = 0; r < g.h; r++)
					for (let c = 0; c < g.w; c++) {
						const j = r * g.w + c;
						const b = bg(cellX(g, c), cellY(g, r));
						out[j] = b == null || !Number.isFinite(L[j]) ? -Infinity : zusatz(L[j], b);
					}
				L = out;
			}
		}
		let max = -Infinity;
		for (let i = 0; i < L.length; i++) if (L[i] > max) max = L[i];
		const res: ImpactField = {
			kind: 'laerm',
			pieces: [render(g, L, NOISE_CLASSES, NOISE_CLASSES[0].lo)],
			lines: NOISE_LEVELS.map((lv) => ({ level: lv, label: `${lv} dB`, coords: toWgs(isolines(g, L, lv)) })),
			stats: {
				ms: performance.now() - t0,
				cs: g.cs,
				cells: g.w * g.h,
				max: Number.isFinite(max) ? max : 0,
				areaKm2: NOISE_LEVELS.map((lv) => ({ level: lv, km2: countAbove(L, lv) * (g.cs * g.cs) / 1e6 })),
				note
			}
		};
		this.fieldCache.set(key, res);
		trimCache(this.fieldCache);
		return clone(res);
	}

	async shadow(turbines: Turbine[], s: ShadowSettings, ctl: Ctl = {}): Promise<ImpactField | null> {
		const key = this.key('schatten', turbines, s);
		this.lastShadow = { turbines };
		const hit = this.fieldCache.get(key);
		if (hit) return clone(hit);
		const t0 = performance.now();
		const sun = this.sunTable();
		const cs = this.own(turbines).length <= SHADOW_MAX_25 ? 25 : 50;
		const { g, z } = this.ground(cs);
		const src = this.shadowSources(turbines);
		const rawKey = this.key('schatten-roh', turbines, cs);
		let r = this.rawShadow?.key === rawKey ? this.rawShadow.r : null;
		if (!r) {
			r = await shadowField(g, z, src, sun, { aborted: ctl.aborted, tick: ctl.tick });
			if (!r) return null;
			this.rawShadow = { key: rawKey, r };
		}
		const hours = s.anzeige === 'stunden';
		const v = new Float32Array(g.w * g.h);
		let max = 0;
		for (let i = 0; i < v.length; i++) {
			v[i] = hours ? (r.steps[i] * r.stepMin) / 60 : r.maxDay[i] * r.stepMin;
			if (v[i] > max) max = v[i];
		}
		const levels = hours ? SHADOW_LEVELS_H : SHADOW_LEVELS_MIN;
		// Für die Klassen gilt „über 0“: 0 bleibt durchsichtig
		for (let i = 0; i < v.length; i++) if (v[i] === 0) v[i] = -Infinity;
		const res: ImpactField = {
			kind: 'schatten',
			pieces: [render(g, v, hours ? SHADOW_CLASSES_H : SHADOW_CLASSES_MIN, 0)],
			lines: levels.map((lv) => ({ level: lv, label: hours ? `${lv} h` : `${lv} min`, coords: toWgs(isolines(g, v, lv)) })),
			stats: {
				ms: performance.now() - t0,
				cs,
				cells: g.w * g.h,
				max,
				areaKm2: levels.map((lv) => ({ level: lv, km2: countAbove(v, lv) * (cs * cs) / 1e6 }))
			}
		};
		this.fieldCache.set(key, res);
		trimCache(this.fieldCache);
		return clone(res);
	}

	/** Wert am Punkt und Beitrag je Anlage (exakt am Punkt gerechnet) */
	at(kind: 'laerm' | 'schatten', x: number, y: number): ImpactAt {
		const own = (ts: Turbine[]) => this.own(ts);
		const g = this.grid(NOISE_CELL);
		const inside = x >= g.x0 && x <= g.x0 + g.w * g.cs && y <= g.y0 && y >= g.y0 - g.h * g.cs;
		if (!inside) return { kind, value: null, parts: [] };
		const zg = this.terrain(x, y);
		if (kind === 'laerm') {
			if (!this.lastNoise) return { kind, value: null, parts: [] };
			const { turbines, s } = this.lastNoise;
			const ts = own(turbines);
			const src = this.noiseSources(turbines, s);
			const zr = zg + RECEIVER_H;
			const parts = src
				.map((so, i) => {
					const d = Math.hypot(so.x - x, so.y - y, so.z - zr);
					if (Math.hypot(so.x - x, so.y - y) > NOISE_DMAX) return { id: ts[i].id, v: -Infinity };
					let l = levelOne(so.lw, Math.max(d, 1));
					if (s.gelaende) l -= barrierDz(detour(this.terrain, so.x, so.y, so.z, x, y, zr));
					return { id: ts[i].id, v: l };
				})
				.filter((p) => Number.isFinite(p.v));
			const E = parts.reduce((a, p) => a + 10 ** (p.v / 10), 0);
			let value: number | null = E > 0 ? 10 * Math.log10(E) : null;
			if (value != null && s.anzeige === 'zusatz' && this.background) {
				const b = this.background(x, y);
				value = b == null ? null : zusatz(value, b);
			}
			parts.sort((a, b) => b.v - a.v);
			return { kind, value, parts };
		}
		if (!this.lastShadow) return { kind, value: null, parts: [] };
		const ts = own(this.lastShadow.turbines);
		const sun = this.sunTable();
		const r = shadowAt(x, y, zg, this.shadowSources(this.lastShadow.turbines), sun);
		const toH = (n: number) => (n * sun.stepMin) / 60;
		const parts = r.perTurbine.map((n, i) => ({ id: ts[i].id, v: toH(n) })).filter((p) => p.v > 0);
		parts.sort((a, b) => b.v - a.v);
		return { kind, value: toH(r.steps), value2: r.maxDaySteps * sun.stepMin, parts };
	}
}

export const SHADOW_INFO = { R: SHADOW_R, rangeM: SHADOW_RANGE };

function countAbove(v: Float32Array, lv: number) {
	let n = 0;
	for (let i = 0; i < v.length; i++) if (v[i] >= lv) n++;
	return n;
}

function toWgs(lines: [number, number][][]): [number, number][][] {
	return lines.map((l) => l.map(([x, y]) => toLonLat(x, y)));
}

function clone(f: ImpactField): ImpactField {
	return { ...f, pieces: f.pieces.map((p) => ({ ...p, rgba: p.rgba.slice() })) };
}

function trimCache(m: Map<string, unknown>) {
	while (m.size > 8) m.delete(m.keys().next().value as string);
}

/** Farbklassen → Bild (ein Pixel je Zelle). Werte unter minV bleiben durchsichtig. */
export function render(g: FieldGrid, v: Float32Array, classes: { lo: number; rgba: RGBA }[], minV: number) {
	const rgba = new Uint8ClampedArray(g.w * g.h * 4);
	for (let i = 0; i < v.length; i++) {
		const x = v[i];
		if (!(x >= minV) || (minV === 0 && !(x > 0))) continue;
		let k = -1;
		for (let j = classes.length - 1; j >= 0; j--)
			if (x >= classes[j].lo) {
				k = j;
				break;
			}
		if (k < 0) continue;
		rgba.set(classes[k].rgba, i * 4);
	}
	const xy = (c: number, r: number): [number, number] => [g.x0 + c * g.cs, g.y0 - r * g.cs];
	return { corners: [xy(0, 0), xy(g.w, 0), xy(g.w, g.h), xy(0, g.h)], width: g.w, height: g.h, rgba };
}
