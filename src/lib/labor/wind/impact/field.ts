/**
 * Lärm- und Schattenfeld des Windradlabors (läuft im Worker): Gitter über
 * Arbeitsgebiet + Rand, Rechnung, Farbbild und Isolinien. Reine Anzeige,
 * wirkt nicht auf Platzierung und Optimierung.
 */
import { toLonLat, toLambert } from '../../core/grid';
import { existingKey, type Turbine, type NoiseSettings, type ShadowSettings, type ImpactField, type ImpactAt, type ExistingSel, type ImpactRx } from '../types';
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
import { compMax, exceed, onlyReceptors, receptorGrid, topAffected, RX_SIEDLUNG, type Receptors, type RxSource } from './receptors';

/** Rand um das Arbeitsgebiet (m), für Lärm und Schatten */
export const IMPACT_MARGIN_M = 2000;
export const NOISE_CELL = 25;
/** Schatten: immer 25-m-Raster wie Lärm (Rechnung läuft in Teilen, abbrechbar) */
export const SHADOW_MAX_25 = Infinity;
export const NOISE_LEVELS = [35, 40, 45];
/** Hintergrund L95: Isolinien an den Klassengrenzen ab 32 dB(A) */
export const BG_LEVELS = [32, 35, 40, 45];
/** Zuwachs durch die eigenen Windräder (dB): Isolinien */
export const GAIN_LEVELS = [1, 3];
/** Zuwachs nur, wo der Gesamtpegel mindestens so hoch ist (unterste Lärmklasse) */
export const GAIN_MIN_TOTAL = 28;
/** Zuwachs bei fehlendem Bestand im Umkreis (Anzeige gekappt) */
const GAIN_CAP = 60;
/**
 * Reichweite des Bestands beim Lärm (m): Eine Bestandsanlage (104 dB(A))
 * liefert in 5 km noch ≈ 13 dB(A), weit unter der untersten Farbklasse
 * (28 dB(A)); auch 10 solche Anlagen zusammen nur ≈ 23 dB(A).
 */
export const EX_NOISE_DMAX = 5000;
/**
 * Bestand beim Schatten: nur auf Zellen gerechnet, die eine eigene Anlage
 * beschatten kann (shadow.ts ownFootprint, liegt innerhalb SHADOW_RANGE um
 * die eigenen Anlagen); vorab zählen nur Bestandsanlagen bis
 * EX_SHADOW_NEAR + SHADOW_RANGE (4 km) um eine eigene Anlage.
 */
export const EX_SHADOW_NEAR = SHADOW_RANGE;
export const SHADOW_LEVELS_H = [10, 30, 60];
export const SHADOW_LEVELS_MIN = [30];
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
 * Farbklassen, neutral und ohne Wertung (keine Ampel- oder Rottöne):
 * Lärm einfarbig hell → dunkel (blaugrau → türkis → tiefblau, wie cividis/
 * viridis), Schatten eigener Farbton (hell- → dunkelviolett). Fein abgestuft
 * um 35–45 dB(A) bzw. 30 h/Jahr und 30 min/Tag. Nahe an den Anlagen nur noch
 * blass grau. Unter der ersten Klasse durchsichtig.
 */
type Cls = { lo: number; rgba: RGBA; label: string };
const NEAR: RGBA = [120, 120, 120, 70];
export const NOISE_CLASSES: Cls[] = [
	{ lo: 28, rgba: [208, 222, 230, 120], label: '28–32 hörbar bei Stille' },
	{ lo: 32, rgba: [168, 214, 214, 145], label: '32–35' },
	{ lo: 35, rgba: [96, 191, 190, 165], label: '35–38 Bereich typischer Richtwerte' },
	{ lo: 38, rgba: [48, 151, 173, 175], label: '38–40' },
	{ lo: 40, rgba: [33, 102, 160, 180], label: '40–42' },
	{ lo: 42, rgba: [30, 52, 128, 185], label: '42–45' },
	{ lo: 45, rgba: NEAR, label: '≥ 45 dB(A) nahe Anlage' }
];

/** Zuwachs durch die eigenen Windräder gegenüber dem Bestand allein (dB) */
export const GAIN_CLASSES: Cls[] = [
	{ lo: 0.5, rgba: [208, 222, 230, 120], label: '0,5–1' },
	{ lo: 1, rgba: [140, 204, 204, 155], label: '1–3' },
	{ lo: 3, rgba: [48, 151, 173, 175], label: '3–6' },
	{ lo: 6, rgba: [33, 102, 160, 180], label: '6–10' },
	{ lo: 10, rgba: [30, 52, 128, 185], label: '≥ 10 dB (Bestand kaum hörbar)' }
];

const shadowClasses = (unit: string, ref: string): Cls[] => [
	{ lo: 1, rgba: [234, 228, 242, 110], label: '1–10' },
	{ lo: 10, rgba: [205, 196, 228, 140], label: '10–20' },
	{ lo: 20, rgba: [166, 150, 205, 160], label: '20–30' },
	{ lo: 30, rgba: [120, 92, 178, 175], label: `30–45 ${ref}` },
	{ lo: 45, rgba: [80, 40, 135, 180], label: '45–60' },
	{ lo: 60, rgba: NEAR, label: `≥ 60 ${unit} nahe Anlage` }
];
export const SHADOW_CLASSES_H = shadowClasses('h/Jahr', 'ab Orientierungswert 30 h');
export const SHADOW_CLASSES_MIN = shadowClasses('min/Tag', 'ab Orientierungswert 30 min');

/** Hervorgehobene Grenzlinie (kräftig, gestrichelt) mit sachlicher Beschriftung */
export const NOISE_LIMIT = { level: 40, label: '40 dB(A) – typischer Nacht-Richtwert' };
export const SHADOW_LIMIT_H = { level: 30, label: '30 h/Jahr – Orientierungswert (astronomisch)' };
export const SHADOW_LIMIT_MIN = { level: 30, label: '30 min/Tag – Orientierungswert (astronomisch)' };

/** Legende für die Panels (gleiche Farben wie die Karte) */
export const legend = (cl: Cls[]) =>
	cl.map((c) => ({ color: `rgba(${c.rgba[0]},${c.rgba[1]},${c.rgba[2]},${(c.rgba[3] / 255).toFixed(2)})`, label: c.label }));

/**
 * Hintergrund L95 nachts (ohne Windräder), gleiche Farben wie der Pegel der
 * Windräder; ab 45 dB(A) kein „nahe Anlage“-Grau, sondern das dunkelste Blau.
 */
export const BG_CLASSES: Cls[] = [
	...NOISE_CLASSES.slice(0, -1).map((c, i) => (i === 0 ? { ...c, label: '28–32' } : i === 2 ? { ...c, label: '35–38' } : c)),
	{ lo: 45, rgba: [20, 30, 100, 190], label: '≥ 45 dB(A)' }
];
/** „Wie viel lauter“: ΔL (dB), eigene neutrale Skala (sand → braun), keine Ampelfarben */
export const LOUD_CLASSES: Cls[] = [
	{ lo: 0.25, rgba: [240, 233, 214, 120], label: '0,25–1' },
	{ lo: 1, rgba: [226, 206, 160, 150], label: '1–3' },
	{ lo: 3, rgba: [200, 166, 108, 170], label: '3–6' },
	{ lo: 6, rgba: [160, 118, 74, 180], label: '6–10' },
	{ lo: 10, rgba: [104, 72, 52, 190], label: '≥ 10 dB' }
];
export const LOUD_LEVELS = [1, 3, 10];

/** ΔL: Erhöhung des Hintergrunds L95 durch den Anlagenpegel L (dB). */
export const zusatz = (L: number, L95: number) => 10 * Math.log10(1 + 10 ** ((L - L95) / 10));

interface AreaLike {
	meta: { origin: [number, number]; pixel_m: number };
	data: { area: { c0: number; r0: number; c1: number; r1: number } };
	/** Siedlung und Häuser im Grünen (AreaModel.rxSource), fehlt in Tests ohne Quellen */
	rxSource?: () => RxSource;
}

/** Kennzahlen auf Siedlung/HiG aus einem Feld (Werte v) */
function rxStats(
	rx: Receptors,
	v: Float32Array,
	rows: { label: string; v: Float32Array; level: number }[],
	unit: string,
	min: number,
	classes?: Cls[],
	plus = false
): ImpactRx {
	const cm = compMax(rx, v);
	let sc = 0;
	for (const k of rx.kind) if (k === RX_SIEDLUNG) sc++;
	return {
		rows: rows.map((r) => ({ label: r.label, ...exceed(rx, r.v, r.level, r.v === v ? cm : undefined) })),
		top: topAffected(rx, v, 10, min, cm).map((t) => ({
			kind: t.kind === RX_SIEDLUNG ? 'siedlung' : 'hig',
			max: t.max,
			ha: t.ha,
			bbox: [toLonLat(t.bbox[0], t.bbox[1]), toLonLat(t.bbox[2], t.bbox[3])],
			at: toLonLat(t.x, t.y)
		})),
		siedlungKm2: (sc * rx.g.cs * rx.g.cs) / 1e6,
		higN: rx.comps.filter((c) => c.kind !== RX_SIEDLUNG).length,
		unit,
		labels: classes ? rxLabels(rx, cm, classes, unit, min, plus) : undefined
	};
}

const fmtLo = (v: number) => v.toLocaleString('de-AT', { maximumFractionDigits: 2 });

/**
 * Beschriftung je Siedlungsfläche bzw. HiG-Cluster: Farbklasse des höchsten Werts
 * („Siedlung · 40–42 dB“), am Zellmittelpunkt der Fläche, der der Mitte ihres
 * Hüllrechtecks am nächsten liegt (liegt sicher in der Fläche).
 */
function rxLabels(rx: Receptors, cm: { max: Float64Array }, classes: Cls[], unit: string, min: number, plus: boolean): NonNullable<ImpactRx['labels']> {
	const { g } = rx;
	const n = rx.comps.length + 1;
	const best = new Float64Array(n).fill(Infinity);
	const at = new Int32Array(n).fill(-1);
	const cx = new Float64Array(n), cy = new Float64Array(n);
	for (const c of rx.comps) {
		cx[c.id] = (c.bbox[0] + c.bbox[2]) / 2;
		cy[c.id] = (c.bbox[1] + c.bbox[3]) / 2;
	}
	for (let i = 0; i < rx.comp.length; i++) {
		const id = rx.comp[i];
		if (!id) continue;
		const col = i % g.w, row = (i - col) / g.w;
		const d = (g.x0 + (col + 0.5) * g.cs - cx[id]) ** 2 + (g.y0 - (row + 0.5) * g.cs - cy[id]) ** 2;
		if (d < best[id]) {
			best[id] = d;
			at[id] = i;
		}
	}
	const sign = plus ? '+' : '';
	const out: NonNullable<ImpactRx['labels']> = [];
	for (const c of rx.comps) {
		const m = cm.max[c.id];
		if (!(m > min) || !(m >= classes[0].lo) || at[c.id] < 0) continue;
		let k = 0;
		while (k + 1 < classes.length && m >= classes[k + 1].lo) k++;
		const range = k + 1 < classes.length ? `${sign}${fmtLo(classes[k].lo)}–${fmtLo(classes[k + 1].lo)}` : `≥ ${sign}${fmtLo(classes[k].lo)}`;
		const i = at[c.id];
		const col = i % g.w, row = (i - col) / g.w;
		out.push({
			kind: c.kind === RX_SIEDLUNG ? 'siedlung' : 'hig',
			text: `${c.kind === RX_SIEDLUNG ? 'Siedlung' : 'Haus im Grünen'} · ${range} ${unit}`,
			ha: (c.cells * g.cs * g.cs) / 1e4,
			max: m,
			at: toLonLat(g.x0 + (col + 0.5) * g.cs, g.y0 - (row + 0.5) * g.cs)
		});
	}
	return out;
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
	private rawShadow: { key: string; cs: number; r: ShadowResult } | null = null;
	/** letzte Rechnung im 25-m-Raster (bleibt, wenn zwischendurch grob gerechnet wird) */
	private rawFine: { key: string; cs: number; r: ShadowResult } | null = null;
	/** Hintergrund L95 (dB) je Punkt (Band zum Wind der Lärm-Einstellung), null = keine Datei */
	background: ((x: number, y: number) => number | null) | null = null;
	/** Kennung des geladenen Bands (gehört zum Cache-Schlüssel) */
	backgroundId = '';
	/** Grund, wenn der Hintergrund nicht geladen werden konnte */
	backgroundError = '';

	private rxCache = new Map<string, Receptors>();

	/** Siedlung/HiG auf dem Feldgitter der Zellgröße cs (gecacht je Quellstand) */
	receptors(cs: number): Receptors | null {
		const src = this.area.rxSource?.();
		if (!src) return null;
		const k = `${cs}|${src.sig}`;
		let rx = this.rxCache.get(k);
		if (!rx) {
			rx = receptorGrid(this.grid(cs), src);
			if (!rx.comps.length) return null;
			this.rxCache.set(k, rx);
			trimCache(this.rxCache);
		}
		return rx;
	}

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
	 * einzeln ignorierten, oder keine), soweit näher als reach am Feldgitter
	 * und – mit near – höchstens near.d von einer der Anlagen near.pts.
	 */
	existingIn(sel: ExistingSel, reach: number, near?: { pts: { x: number; y: number }[]; d: number }): [number, number][] {
		if (sel.mode === 'keine') return [];
		const ign = new Set(sel.ignored);
		const g = this.grid(NOISE_CELL);
		const x1 = g.x0 + g.w * g.cs, y1 = g.y0 - g.h * g.cs;
		return this.existing.filter(([x, y]) => {
			if (ign.has(existingKey(x, y))) return false;
			const dx = Math.max(g.x0 - x, 0, x - x1), dy = Math.max(y1 - y, 0, y - g.y0);
			if (Math.hypot(dx, dy) > reach) return false;
			return !near || near.pts.some((p) => Math.hypot(p.x - x, p.y - y) <= near.d);
		});
	}

	noiseSources(turbines: Turbine[], s: NoiseSettings, sel: ExistingSel = ALL_EXISTING): NoiseSource[] {
		const lw = lwaAt(s.ws);
		const own = this.own(turbines).map((t) => ({ x: t.x, y: t.y, z: this.terrain(t.x, t.y) + TURBINE.hubM, lw }));
		if (!s.bestand) return own;
		const ex = this.existingIn(sel, EX_NOISE_DMAX).map(([x, y]) => ({
			x,
			y,
			z: this.terrain(x, y) + EXISTING.hubM,
			lw: EXISTING.lwa,
			ex: true,
			dmax: EX_NOISE_DMAX
		}));
		return [...own, ...ex];
	}

	shadowSources(turbines: Turbine[], s: ShadowSettings = { anzeige: 'stunden' }, sel: ExistingSel = ALL_EXISTING): ShadowSource[] {
		const mine = this.own(turbines);
		const own = mine.map((t) => ({ x: t.x, y: t.y, z: this.terrain(t.x, t.y) + TURBINE.hubM }));
		if (!s.bestand) return own;
		const ex = this.existingIn(sel, SHADOW_RANGE, { pts: mine, d: EX_SHADOW_NEAR + SHADOW_RANGE }).map(([x, y]) => ({
			x,
			y,
			z: this.terrain(x, y) + EXISTING.hubM,
			R: EXISTING.rotorM / 2,
			ex: true
		}));
		return [...own, ...ex];
	}

	/** Bestandsanlagen in Reichweite des Lärmfelds (unabhängig vom Schalter) */
	existingAvail(sel: ExistingSel): number {
		return this.existingIn(sel, EX_NOISE_DMAX).length;
	}

	private key(kind: string, turbines: Turbine[], s: unknown, sel?: ExistingSel) {
		// Umrisse sind nur Kartenebene; Quellstand (Edits) gehört zum Ergebnis
		const sv = s && typeof s === 'object' && !Array.isArray(s) ? { ...(s as object), umrisse: undefined } : s;
		return `${kind}|${JSON.stringify(sv)}|${this.area.rxSource?.().sig ?? ''}|${sel ? `${sel.mode}:${[...sel.ignored].sort().join(',')}` : ''}|${this.own(turbines)
			.map((t) => `${Math.round(t.x)},${Math.round(t.y)}`)
			.join(';')}`;
	}

	async noise(turbines: Turbine[], s: NoiseSettings, ctl: Ctl = {}, sel: ExistingSel = ALL_EXISTING): Promise<ImpactField | null> {
		const key = this.key('laerm', turbines, s, sel) + '|bg' + this.backgroundId;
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
				shield.push(shieldGrid(g, zr, so, this.terrain, { dmax: Math.min(SHIELD_DMAX, so.dmax ?? Infinity) }));
				if (ctl.tick) {
					await ctl.tick();
					if (ctl.aborted?.()) return null;
				}
			}
		}
		let note: string | undefined;
		let shown: NoiseSettings['anzeige'] = s.anzeige;
		let L: Float32Array;
		if (s.anzeige === 'zuwachs' && exN) {
			// Zuwachs = L(eigene + Bestand) − L(Bestand) = 10·lg(1 + 10^((L_eigene − L_Bestand)/10))
			const io = src.map((so, i) => (so.ex ? -1 : i)).filter((i) => i >= 0);
			const ie = src.map((so, i) => (so.ex ? i : -1)).filter((i) => i >= 0);
			const Lo = noiseField(g, zr, io.map((i) => src[i]), { shield: shield && io.map((i) => shield![i]) });
			const Le = noiseField(g, zr, ie.map((i) => src[i]), { shield: shield && ie.map((i) => shield![i]) });
			L = gainField(Lo, Le);
		} else {
			if (s.anzeige === 'zuwachs') {
				shown = 'pegel';
				note = s.bestand ? 'Kein Bestand in Reichweite – angezeigt wird der Pegel der eigenen Windräder.' : 'Zuwachs nur mit „Bestand einrechnen“ – angezeigt wird der Pegel.';
			}
			L = noiseField(g, zr, src, { shield });
		}
		if (s.anzeige === 'zusatz' || s.anzeige === 'hintergrund') {
			if (!this.background) {
				note = `Hintergrundkarte nicht verfügbar${this.backgroundError ? ` (${this.backgroundError})` : ''} – angezeigt wird der Pegel der Windräder.`;
				shown = 'pegel';
			} else {
				const bg = this.background;
				const out = new Float32Array(L.length);
				for (let r = 0; r < g.h; r++)
					for (let c = 0; c < g.w; c++) {
						const j = r * g.w + c;
						const b = bg(cellX(g, c), cellY(g, r));
						out[j] = b == null ? -Infinity : s.anzeige === 'hintergrund' ? b : Number.isFinite(L[j]) ? zusatz(L[j], b) : -Infinity;
					}
				L = out;
			}
		}
		let max = -Infinity;
		for (let i = 0; i < L.length; i++) if (L[i] > max) max = L[i];
		const gain = shown === 'zuwachs' || shown === 'zusatz';
		const classes = shown === 'zuwachs' ? GAIN_CLASSES : shown === 'zusatz' ? LOUD_CLASSES : shown === 'hintergrund' ? BG_CLASSES : NOISE_CLASSES;
		const levels = shown === 'zuwachs' ? GAIN_LEVELS : shown === 'zusatz' ? LOUD_LEVELS : shown === 'hintergrund' ? BG_LEVELS : NOISE_LEVELS;
		const rx = this.receptors(g.cs);
		const res: ImpactField = {
			kind: 'laerm',
			pieces: [render(g, rx && s.ansicht === 'quellen' ? onlyReceptors(rx, L) : L, classes, classes[0].lo)],
			lines: levels.map((lv) => {
				const strong = shown === 'pegel' && lv === NOISE_LIMIT.level;
				return { level: lv, label: gain ? `+${lv} dB` : strong ? NOISE_LIMIT.label : `${lv} dB(A)`, strong, coords: toWgs(isolines(g, L, lv)) };
			}),
			stats: {
				ms: performance.now() - t0,
				cs: g.cs,
				cells: g.w * g.h,
				max: Number.isFinite(max) ? max : 0,
				areaKm2: levels.map((lv) => ({ level: lv, km2: countAbove(L, lv) * (g.cs * g.cs) / 1e6 })),
				note,
				exN,
				exAvail: this.existingAvail(sel),
				anzeige: shown,
				rx: rx
					? rxStats(
							rx,
							L,
							levels.map((lv) => ({ label: gain ? `ab +${lv} dB` : `ab ${lv} dB(A)`, v: L, level: lv })),
							gain ? 'dB' : 'dB(A)',
							gain ? 0 : 20,
							classes,
							gain
						)
					: undefined
			}
		};
		this.fieldCache.set(key, res);
		trimCache(this.fieldCache);
		return clone(res);
	}

	/**
	 * `coarse`: erst grob (50 m, ≈ 4× schneller) – nur wenn das 25-m-Ergebnis nicht
	 * schon vorliegt; `stats.cs` sagt, was geliefert wurde.
	 */
	async shadow(turbines: Turbine[], s: ShadowSettings, ctl: Ctl = {}, sel: ExistingSel = ALL_EXISTING, coarse = false): Promise<ImpactField | null> {
		const key = this.key('schatten', turbines, s, sel);
		this.lastShadow = { turbines, s, sel };
		const hit = this.fieldCache.get(key);
		if (hit) return clone(hit);
		const t0 = performance.now();
		const sun = this.sunTable();
		const rawKeyOf = (c: number) => this.key('schatten-roh', turbines, [c, !!s.bestand], s.bestand ? sel : undefined);
		let cs = this.own(turbines).length <= SHADOW_MAX_25 ? 25 : 50;
		if (coarse && cs === 25 && this.rawFine?.key !== rawKeyOf(25)) cs = 50;
		const rawKey = rawKeyOf(cs);
		const { g, z } = this.ground(cs);
		const src = this.shadowSources(turbines, s, sel);
		let r = this.rawShadow?.key === rawKey ? this.rawShadow.r : cs === 25 && this.rawFine?.key === rawKey ? this.rawFine.r : null;
		if (!r) {
			r = await shadowField(g, z, src, sun, { aborted: ctl.aborted, tick: ctl.tick, exNearOwn: true });
			if (!r) return null;
		}
		this.rawShadow = { key: rawKey, cs, r };
		if (cs === 25) this.rawFine = this.rawShadow;
		const exN = r.exUsed;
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
		const rx = this.receptors(cs);
		let rxOut: ImpactRx | undefined;
		if (rx) {
			// beide Kennzahlen (30 h/Jahr und 30 min/Tag), unabhängig von der Anzeige
			const vh = new Float32Array(v.length), vm = new Float32Array(v.length);
			for (let i = 0; i < v.length; i++) {
				vh[i] = (r.steps[i] * r.stepMin) / 60;
				vm[i] = r.maxDay[i] * r.stepMin;
			}
			rxOut = rxStats(
				rx,
				v,
				[
					{ label: 'ab 30 h/Jahr', v: vh, level: 30 },
					{ label: 'ab 30 min/Tag', v: vm, level: 30 }
				],
				hours ? 'h/Jahr' : 'min/Tag',
				0,
				hours ? SHADOW_CLASSES_H : SHADOW_CLASSES_MIN
			);
		}
		const res: ImpactField = {
			kind: 'schatten',
			pieces: [render(g, rx && s.ansicht === 'quellen' ? onlyReceptors(rx, v) : v, hours ? SHADOW_CLASSES_H : SHADOW_CLASSES_MIN, 0)],
			lines: levels.map((lv) => {
				const lim = hours ? SHADOW_LIMIT_H : SHADOW_LIMIT_MIN;
				const strong = lv === lim.level;
				return { level: lv, label: strong ? lim.label : hours ? `${lv} h/Jahr` : `${lv} min/Tag`, strong, coords: toWgs(isolines(g, v, lv)) };
			}),
			stats: {
				ms: performance.now() - t0,
				cs,
				cells: g.w * g.h,
				max,
				areaKm2: levels.map((lv) => ({ level: lv, km2: countAbove(v, lv) * (cs * cs) / 1e6 })),
				exN,
				exAvail: sel.mode === 'keine' ? 0 : this.existingIn(sel, SHADOW_RANGE, { pts: this.own(turbines), d: EX_SHADOW_NEAR + SHADOW_RANGE }).length,
				rx: rxOut
			}
		};
		// grobes Ergebnis nicht merken: sonst käme es statt der feinen Rechnung aus dem Cache
		if (cs === 25 || !coarse) this.fieldCache.set(key, res);
		trimCache(this.fieldCache);
		return clone(res);
	}

	/** Wert am Punkt, Beitrag je eigener Anlage und Bestand zusammen (exakt am Punkt gerechnet) */
	at(kind: 'laerm' | 'schatten', x: number, y: number): ImpactAt {
		const r = this.atRaw(kind, x, y);
		const q = this.quelleAt(x, y);
		return q ? { ...r, quelle: q } : r;
	}

	/** Quellart (Siedlung/Haus im Grünen) an einem Punkt, im 25-m-Gitter */
	quelleAt(x: number, y: number): 'siedlung' | 'hig' | undefined {
		const rx = this.receptors(NOISE_CELL);
		if (!rx) return undefined;
		const g = rx.g;
		const c = Math.floor((x - g.x0) / g.cs), r = Math.floor((g.y0 - y) / g.cs);
		if (c < 0 || r < 0 || c >= g.w || r >= g.h) return undefined;
		const k = rx.kind[r * g.w + c];
		return k === RX_SIEDLUNG ? 'siedlung' : k ? 'hig' : undefined;
	}

	private atRaw(kind: 'laerm' | 'schatten', x: number, y: number): ImpactAt {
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
				if (h > (so.dmax ?? NOISE_DMAX)) return;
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
			const value = db(eOwn + eEx);
			parts.sort((a, b) => b.v - a.v);
			const base = { kind, parts, own: exN ? db(eOwn) : undefined, ex: exN ? db(eEx) : undefined, exN };
			if (s.anzeige === 'zuwachs' && s.bestand && exN) {
				const total = value;
				const gv = total == null || total < GAIN_MIN_TOTAL ? null : gainOf(eOwn, eEx);
				return { ...base, value: gv, total, anzeige: 'zuwachs' };
			}
			if ((s.anzeige === 'zusatz' || s.anzeige === 'hintergrund') && this.background) {
				const bg = this.background(x, y);
				// Windräder-Pegel ohne Wert (außer Reichweite): 0 dB Zuwachs
				const delta = bg == null ? null : value == null ? 0 : zusatz(value, bg);
				return { ...base, value: s.anzeige === 'hintergrund' ? bg : delta, wea: value, bg, delta, anzeige: s.anzeige };
			}
			return { ...base, value, anzeige: 'pegel' };
		}
		if (!this.lastShadow) return { kind, value: null, parts: [] };
		const { turbines, s, sel } = this.lastShadow;
		const ts = this.own(turbines);
		const sun = this.sunTable();
		// Bestand wie im Feld nur, wo eigene Anlagen Schatten werfen können (Maske der letzten Rechnung)
		const raw = this.rawShadow?.r;
		const rg = this.grid(this.rawShadow?.cs ?? NOISE_CELL);
		const mc = Math.floor((x - rg.x0) / rg.cs), mr = Math.floor((rg.y0 - y) / rg.cs);
		const inReach = !!raw?.exMask && raw.exMask[mr * rg.w + mc] === 1;
		const src = this.shadowSources(turbines, s, sel).filter((so) => !so.ex || inReach);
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

/** Zuwachs (dB) aus den Energien der eigenen Anlagen und des Bestands. */
export function gainOf(eOwn: number, eEx: number): number {
	if (!(eOwn > 0)) return 0;
	if (!(eEx > 0)) return GAIN_CAP;
	return Math.min(GAIN_CAP, 10 * Math.log10(1 + eOwn / eEx));
}

/**
 * Zuwachsfeld aus den Pegeln der eigenen Anlagen (Lo) und des Bestands (Le):
 * L_gesamt − L_Bestand. Nur wo der Gesamtpegel ≥ GAIN_MIN_TOTAL, sonst −∞.
 */
export function gainField(Lo: Float32Array, Le: Float32Array): Float32Array {
	const out = new Float32Array(Lo.length);
	for (let i = 0; i < Lo.length; i++) {
		const eo = Lo[i] > -Infinity ? 10 ** (Lo[i] / 10) : 0;
		const ee = Le[i] > -Infinity ? 10 ** (Le[i] / 10) : 0;
		const tot = eo + ee;
		out[i] = tot > 0 && 10 * Math.log10(tot) >= GAIN_MIN_TOTAL ? gainOf(eo, ee) : -Infinity;
	}
	return out;
}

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
