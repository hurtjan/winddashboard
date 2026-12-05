/**
 * Lärm- und Schattenfeld des Windradlabors (läuft im Worker): Gitter über
 * Arbeitsgebiet + Rand, Rechnung, Farbbild und Isolinien. Reine Anzeige,
 * wirkt nicht auf Platzierung und Optimierung.
 */
import { toLonLat, toLambert } from '../../core/grid';
import { existingKey, type Turbine, type NoiseSettings, type ShadowSettings, type ImpactField, type ImpactAt, type ExistingSel } from '../types';
import { TURBINE } from '../turbine';
import {
	cellX,
	cellY,
	detour,
	levelOne,
	lwaAt,
	noiseField,
	shieldGrid,
	RECEIVER_H,
	NOISE_DMAX,
	SHIELD_DMAX,
	type FieldGrid,
	type NoiseSource,
	type ShieldGrid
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
/**
 * Ersatzwerte für Bestandsanlagen aus OSM (Typ unbekannt): typische Anlage
 * der Jahre 2005–2016 im Osten Österreichs (2–3 MW, z. B. E-82, V90, SWT-2.3:
 * Nabe 80–138 m, Rotor 82–101 m, L_WA bei Nennleistung etwa 102–105 dB(A)).
 * Gewählt: L_WA 104 dB(A) (oberes Mittel, ohne Zuschlag), Nabe 100 m,
 * Rotor 90 m. Spektrum wie für die eigenen Anlagen (LAI-Referenzspektrum).
 */
export const EXISTING = { lwa: 104, hubM: 100, rotorM: 90 };
const ALL_EXISTING: ExistingSel = { mode: 'alle', ignored: [] };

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
	private lastNoise: { turbines: Turbine[]; s: NoiseSettings; sel: ExistingSel } | null = null;
	private lastShadow: { turbines: Turbine[]; s: ShadowSettings; sel: ExistingSel } | null = null;
	/** Bestandsanlagen (OSM) im Umkreis des Gebiets, EPSG:31287 */
	existing: [number, number][] = [];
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

	/**
	 * Geltende Bestandsanlagen (wie bei Abstand und Nachlauf: alle außer den
	 * einzeln ignorierten, oder keine), soweit näher als reach am Feldgitter.
	 */
	existingIn(sel: ExistingSel, reach: number): [number, number][] {
		if (sel.mode === 'keine') return [];
		const ign = new Set(sel.ignored);
		const g = this.grid(NOISE_CELL);
		const x1 = g.x0 + g.w * g.cs, y1 = g.y0 - g.h * g.cs;
		return this.existing.filter(([x, y]) => {
			if (ign.has(existingKey(x, y))) return false;
			const dx = Math.max(g.x0 - x, 0, x - x1), dy = Math.max(y1 - y, 0, y - g.y0);
			return Math.hypot(dx, dy) <= reach;
		});
	}

	noiseSources(turbines: Turbine[], s: NoiseSettings, sel: ExistingSel = ALL_EXISTING): NoiseSource[] {
		const lw = lwaAt(s.ws) + (s.zuschlag ? ZUSCHLAG_DB : 0);
		const own = this.own(turbines).map((t) => ({ x: t.x, y: t.y, z: this.terrain(t.x, t.y) + TURBINE.hubM, lw }));
		if (s.bestand === false) return own;
		const ex = this.existingIn(sel, NOISE_DMAX).map(([x, y]) => ({ x, y, z: this.terrain(x, y) + EXISTING.hubM, lw: EXISTING.lwa, ex: true }));
		return [...own, ...ex];
	}

	shadowSources(turbines: Turbine[], s: ShadowSettings = { anzeige: 'stunden' }, sel: ExistingSel = ALL_EXISTING): ShadowSource[] {
		const own = this.own(turbines).map((t) => ({ x: t.x, y: t.y, z: this.terrain(t.x, t.y) + TURBINE.hubM }));
		if (!s.bestand) return own;
		const ex = this.existingIn(sel, SHADOW_RANGE).map(([x, y]) => ({ x, y, z: this.terrain(x, y) + EXISTING.hubM, R: EXISTING.rotorM / 2, ex: true }));
		return [...own, ...ex];
	}

	private key(kind: string, turbines: Turbine[], s: unknown, sel?: ExistingSel) {
		return `${kind}|${JSON.stringify(s)}|${sel ? `${sel.mode}:${[...sel.ignored].sort().join(',')}` : ''}|${this.own(turbines)
			.map((t) => `${Math.round(t.x)},${Math.round(t.y)}`)
			.join(';')}`;
	}

	async noise(turbines: Turbine[], s: NoiseSettings, ctl: Ctl = {}, sel: ExistingSel = ALL_EXISTING): Promise<ImpactField | null> {
		const key = this.key('laerm', turbines, s, sel);
		this.lastNoise = { turbines, s, sel };
		const hit = this.fieldCache.get(key);
		if (hit) return clone(hit);
		const t0 = performance.now();
		const { g, z } = this.ground(NOISE_CELL);
		const zr = new Float32Array(z.length);
		for (let i = 0; i < z.length; i++) zr[i] = z[i] + RECEIVER_H;
		const src = this.noiseSources(turbines, s, sel);
		const exN = src.filter((so) => so.ex).length;
		let shield: (ShieldGrid | null)[] | undefined;
		if (s.gelaende) {
			shield = [];
			for (const so of src) {
				shield.push(shieldGrid(g, zr, so, this.terrain));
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
				note,
				exN
			}
		};
		this.fieldCache.set(key, res);
		trimCache(this.fieldCache);
		return clone(res);
	}

	async shadow(turbines: Turbine[], s: ShadowSettings, ctl: Ctl = {}, sel: ExistingSel = ALL_EXISTING): Promise<ImpactField | null> {
		const key = this.key('schatten', turbines, s, sel);
		this.lastShadow = { turbines, s, sel };
		const hit = this.fieldCache.get(key);
		if (hit) return clone(hit);
		const t0 = performance.now();
		const sun = this.sunTable();
		const cs = this.own(turbines).length <= SHADOW_MAX_25 ? 25 : 50;
		const { g, z } = this.ground(cs);
		const src = this.shadowSources(turbines, s, sel);
		const exN = src.filter((so) => so.ex).length;
		const rawKey = this.key('schatten-roh', turbines, [cs, !!s.bestand], s.bestand ? sel : undefined);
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
				areaKm2: levels.map((lv) => ({ level: lv, km2: countAbove(v, lv) * (cs * cs) / 1e6 })),
				exN
			}
		};
		this.fieldCache.set(key, res);
		trimCache(this.fieldCache);
		return clone(res);
	}

	/** Wert am Punkt, Beitrag je eigener Anlage und Bestand zusammen (exakt am Punkt gerechnet) */
	at(kind: 'laerm' | 'schatten', x: number, y: number): ImpactAt {
		const g = this.grid(NOISE_CELL);
		const inside = x >= g.x0 && x <= g.x0 + g.w * g.cs && y <= g.y0 && y >= g.y0 - g.h * g.cs;
		if (!inside) return { kind, value: null, parts: [] };
		const zg = this.terrain(x, y);
		if (kind === 'laerm') {
			if (!this.lastNoise) return { kind, value: null, parts: [] };
			const { turbines, s, sel } = this.lastNoise;
			const ts = this.own(turbines);
			const src = this.noiseSources(turbines, s, sel);
			const zr = zg + RECEIVER_H;
			let eOwn = 0, eEx = 0, exN = 0;
			const parts: { id: string; v: number }[] = [];
			src.forEach((so, i) => {
				const h = Math.hypot(so.x - x, so.y - y);
				if (h > NOISE_DMAX) return;
				const d = Math.max(Math.hypot(h, so.z - zr), 1);
				const z = s.gelaende && h <= SHIELD_DMAX ? detour(this.terrain, so.x, so.y, so.z, x, y, zr, 100) : -1;
				const l = levelOne(so.lw, d, z);
				if (so.ex) {
					eEx += 10 ** (l / 10);
					exN++;
				} else {
					eOwn += 10 ** (l / 10);
					parts.push({ id: ts[i].id, v: l });
				}
			});
			const db = (e: number) => (e > 0 ? 10 * Math.log10(e) : null);
			let value = db(eOwn + eEx);
			if (value != null && s.anzeige === 'zusatz' && this.background) {
				const b = this.background(x, y);
				value = b == null ? null : zusatz(value, b);
			}
			parts.sort((a, b) => b.v - a.v);
			return { kind, value, parts, own: exN ? db(eOwn) : undefined, ex: exN ? db(eEx) : undefined, exN };
		}
		if (!this.lastShadow) return { kind, value: null, parts: [] };
		const { turbines, s, sel } = this.lastShadow;
		const ts = this.own(turbines);
		const sun = this.sunTable();
		const src = this.shadowSources(turbines, s, sel);
		// Sichtprüfung mit demselben Gelände wie das Feld (Zellwert im 25-m-Gitter)
		const { g: g25, z: z25 } = this.ground(25);
		const terr = (px: number, py: number) => {
			const c = Math.floor((px - g25.x0) / g25.cs), r = Math.floor((g25.y0 - py) / g25.cs);
			return c < 0 || r < 0 || c >= g25.w || r >= g25.h ? -Infinity : z25[r * g25.w + c];
		};
		const r = shadowAt(x, y, zg, src, sun, { terrain: terr, cs: 25 });
		const toH = (n: number) => (n * sun.stepMin) / 60;
		const parts = r.perTurbine
			.map((n, i) => ({ id: i < ts.length ? ts[i].id : '', v: toH(n) }))
			.filter((p, i) => i < ts.length && p.v > 0);
		parts.sort((a, b) => b.v - a.v);
		const exN = src.filter((so) => so.ex && Math.hypot(so.x - x, so.y - y) <= SHADOW_RANGE).length;
		return { kind, value: toH(r.steps), value2: r.maxDaySteps * sun.stepMin, parts, own: exN ? toH(r.ownSteps) : undefined, ex: exN ? toH(r.exSteps) : undefined, exN };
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
