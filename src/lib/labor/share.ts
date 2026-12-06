/**
 * Labor-Zustand als teilbarer Link (/flaechenlabor#s=…), nur auf ausdrücklichen
 * Wunsch („Teilen“), nie laufend in der Adresse. Der Hash geht nicht an den
 * Server.
 *
 * Format „1.“ + base64url(deflate-raw(JSON)). Das JSON ist kompakt: nur
 * Abweichungen von den Vorgaben, Koordinaten auf ganze Meter gerundet und je
 * Ring deltakodiert. Beim Öffnen gilt der Inhalt als fremde Eingabe: Typen,
 * Wertebereiche und Mengen werden geprüft, die entpackte Größe ist begrenzt.
 */
import type { CellRect } from './core/grid';
import { FAMILIES, type Edit, type EditKind, type FamilyKey, type Params } from './core/model';
import { DEFAULT_NOISE, DEFAULT_NOISE_LIMIT, DEFAULT_PATTERN, DEFAULT_SHADOW, type Turbine, type Variant, type WindSettings } from './wind/types';
import { defaultParams, defaultWindSettings, MAX_AREA_KM2, type Scenario } from './state.svelte';

export const SHARE_VERSION = '1';
/** Grenzen für fremde Links */
export const LIMITS = {
	chars: 300_000,
	bytes: 2_000_000,
	edits: 300,
	ringsPerPoly: 50,
	pointsPerRing: 5_000,
	pointsTotal: 150_000,
	turbines: 500,
	selected: 300,
	polys: 200,
	ignored: 3_000,
	festKeys: 200,
	variants: 26
};

type XY = [number, number];
type Ring = XY[];
type Poly = Ring[];

/** Szenario plus Stufe, wie es geteilt wird */
export type Shared = Scenario & { stage: 'area' | 'wind' };

// ---------------------------------------------------------------- Kodierung
const encRing = (r: Ring): number[] => {
	const out: number[] = [];
	let px = 0;
	let py = 0;
	r.forEach(([x, y], i) => {
		const ix = Math.round(x);
		const iy = Math.round(y);
		if (i === 0) out.push(ix, iy);
		else out.push(ix - px, iy - py);
		px = ix;
		py = iy;
	});
	return out;
};
const decRing = (a: number[]): Ring => {
	const r: Ring = [];
	let x = 0;
	let y = 0;
	for (let i = 0; i + 1 < a.length; i += 2) {
		x = i === 0 ? a[0] : x + a[i];
		y = i === 0 ? a[1] : y + a[i + 1];
		r.push([x, y]);
	}
	return r;
};
const encPoly = (p: Poly) => p.map(encRing);

const KINDS: EditKind[] = ['add', 'remove', 'exclude', 'release'];

/** Unterschiede zu den Vorgaben (flach, nur einfache Werte) */
function diffObj(cur: Record<string, unknown>, def: Record<string, unknown>, skip: string[] = []) {
	const o: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(cur)) {
		if (skip.includes(k) || v === undefined) continue;
		if (JSON.stringify(v) !== JSON.stringify(def[k])) o[k] = v;
	}
	return o;
}

export function compact(s: Shared, withTurbines = true): Record<string, unknown> {
	const dp = defaultParams();
	const p: Record<string, unknown> = {};
	const ab = Object.fromEntries(Object.entries(s.params.abstand).filter(([, v]) => v !== null));
	if (Object.keys(ab).length) p.ab = ab;
	const fest = Object.keys(s.params.fest).filter((k) => s.params.fest[k] === false);
	if (fest.length) p.ff = fest;
	if (s.params.view !== dp.view) p.v = s.params.view;
	for (const k of ['hoeheMax', 'hangMaxGrad', 'windMin'] as const) if (s.params[k] != null) p[k] = s.params[k];
	const off = Object.entries(s.params.off ?? {}).filter(([, v]) => v).map(([k]) => k);
	if (off.length) p.off = off;

	const o: Record<string, unknown> = { a: [s.area.c0, s.area.r0, s.area.c1, s.area.r1] };
	if (s.stage === 'wind') o.g = 'w';
	if (Object.keys(p).length) o.p = p;
	if (s.edits.length)
		o.e = s.edits.map((e) => {
			const k = KINDS.indexOf(e.kind);
			const extra = e.kind === 'add' || e.kind === 'remove' ? e.family : e.kind === 'exclude' ? (e.buffer_m ?? 0) : (e.fest ?? '');
			return [k, extra, encPoly(e.rings)];
		});
	if (s.selectedPoints.length) o.s = s.selectedPoints.map(([x, y]) => [Math.round(x), Math.round(y)]);
	const w = diffObj(s.wind as unknown as Record<string, unknown>, defaultWindSettings() as unknown as Record<string, unknown>, [
		'blocked',
		'search',
		'ignoredExisting',
		'seed'
	]);
	if (Object.keys(w).length) o.w = w;
	if (s.wind.blocked.length) o.wb = s.wind.blocked.map(encPoly);
	if (s.wind.search.length) o.ws = s.wind.search.map(encPoly);
	if (s.wind.ignoredExisting?.length) o.wi = s.wind.ignoredExisting;
	const own = s.turbines.filter((t) => !t.existing);
	if (withTurbines && own.length) o.t = own.map((t) => [Math.round(t.x), Math.round(t.y), t.locked ? 1 : 0]);
	if (s.quelle_sha256) o.q = s.quelle_sha256.slice(0, 16);
	// Varianten (seit 12/2026): Name, Herkunft, Anlagen; Kennzahlen rechnet das Labor neu.
	// Passen nicht alle unter die Anlagen-Grenze, nur die aktive.
	const vs = s.variants ?? [];
	if (withTurbines && vs.length) {
		const enc = (v: (typeof vs)[number]) => [v.name.slice(0, 40), v.source[0], v.turbines.filter((t) => !t.existing).map((t) => [Math.round(t.x), Math.round(t.y), t.locked ? 1 : 0]), v.settings.slice(0, 160)];
		const total = vs.reduce((a, v) => a + v.turbines.length, 0);
		const act = vs.find((v) => v.id === s.activeVariant);
		const list = total <= LIMITS.turbines && vs.length <= LIMITS.variants ? vs : act ? [act] : [];
		if (list.length) {
			o.vv = list.map(enc);
			if (act) o.va = list.indexOf(act);
		}
	}
	return o;
}

// ---------------------------------------------------------------- Bytes
async function pipe(data: Uint8Array, t: CompressionStream | DecompressionStream, cap = Infinity): Promise<Uint8Array> {
	const stream = new Blob([data as BlobPart]).stream().pipeThrough(t);
	const reader = stream.getReader();
	const parts: Uint8Array[] = [];
	let n = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		n += value.byteLength;
		if (n > cap) {
			await reader.cancel();
			throw new ShareError('Der Link ist zu groß.');
		}
		parts.push(value);
	}
	const out = new Uint8Array(n);
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.byteLength;
	}
	return out;
}
function b64url(b: Uint8Array): string {
	let s = '';
	for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s: string): Uint8Array {
	if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new ShareError('Der Link enthält ungültige Zeichen.');
	const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
	const b = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
	return b;
}

export class ShareError extends Error {}

/** Payload für #s= */
export async function encodeShare(s: Shared, withTurbines = true): Promise<string> {
	const json = new TextEncoder().encode(JSON.stringify(compact(s, withTurbines)));
	return `${SHARE_VERSION}.${b64url(await pipe(json, new CompressionStream('deflate-raw')))}`;
}

// ---------------------------------------------------------------- Prüfen
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number): number => {
	if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new ShareError('Ungültiger Zahlenwert im Link.');
	return v;
};
const int = (v: unknown, lo: number, hi: number) => {
	const n = num(v, lo, hi);
	if (!Number.isInteger(n)) throw new ShareError('Ungültiger Zahlenwert im Link.');
	return n;
};
const arr = (v: unknown, max: number, what: string): unknown[] => {
	if (!Array.isArray(v)) throw new ShareError(`Ungültige Angabe (${what}).`);
	if (v.length > max) throw new ShareError(`Zu viele Einträge (${what}).`);
	return v;
};
const oneOf = <T extends string>(v: unknown, opts: readonly T[]): T => {
	if (typeof v !== 'string' || !opts.includes(v as T)) throw new ShareError('Unbekannter Wert im Link.');
	return v as T;
};
const COORD = 1e7; // EPSG:31287 liegt weit darunter
const DELTA = 2e6;

function readPoly(v: unknown, budget: { pts: number }): Poly {
	return arr(v, LIMITS.ringsPerPoly, 'Ringe').map((r) => {
		const a = arr(r, LIMITS.pointsPerRing * 2, 'Punkte');
		if (a.length % 2 || a.length < 8) throw new ShareError('Ungültige Fläche im Link.');
		a.forEach((x, i) => int(x, i < 2 ? -COORD : -DELTA, i < 2 ? COORD : DELTA));
		budget.pts += a.length / 2;
		if (budget.pts > LIMITS.pointsTotal) throw new ShareError('Zu viele Punkte im Link.');
		return decRing(a as number[]);
	});
}

const WIND_NUM: Record<string, [number, number]> = {
	ti: [0.01, 0.5],
	spacingAlong: [0.5, 30],
	spacingAcross: [0.5, 30],
	minSpacingD: [0.1, 30],
	windThreshold: [0, 1],
	roseRotate: [-360, 360],
	roseSharpen: [0.05, 20],
	terrainStrength: [0, 1],
	/** Mindestabstand zum Flächenrand (seit 12/2026; fehlt = 0) */
	edgeMarginM: [0, 5000]
};
const WIND_ENUM: Record<string, readonly string[]> = {
	wake: ['gauss', 'jensen'],
	objective: ['ertrag', 'kostendeckung', 'anzahl'],
	method: ['zufall', 'gierig', 'starts', 'starts_abkuehlen'],
	existingMode: ['alle', 'keine'],
	superposition: ['linear', 'quadratisch'],
	spacingRule: ['rose', 'ellipse', 'rechteck']
};
/** zonen: Zuschnitt auf gewidmete Zonen (seit 12/2026; fehlt = aus) */
const WIND_BOOL = ['freeSpacing', 'rotorInside', 'zonen', 'enforceSpacing'];

/** Siedlung/HiG in Lärm/Schatten (seit 12/2026): Ansicht und Umrisse; fehlen = Vorgaben */
function readRx(v: Record<string, unknown>, out: { ansicht?: 'feld' | 'quellen'; umrisse?: boolean }) {
	if (v.ansicht !== undefined) out.ansicht = oneOf(v.ansicht, ['feld', 'quellen'] as const);
	if (v.umrisse !== undefined) {
		if (typeof v.umrisse !== 'boolean') throw new ShareError('Ungültiger Wert im Link.');
		out.umrisse = v.umrisse;
	}
}

/** Kompaktes JSON → geprüftes Szenario. pixelM für die Gebietsgröße. */
export function expand(o: unknown, pixelM: number, maxKm2 = MAX_AREA_KM2): Shared {
	if (!isObj(o)) throw new ShareError('Der Link enthält kein Szenario.');
	const a = arr(o.a, 4, 'Gebiet').map((v) => int(v, 0, 1e6));
	if (a.length !== 4 || a[2] <= a[0] || a[3] <= a[1]) throw new ShareError('Ungültiges Gebiet im Link.');
	const area: CellRect = { c0: a[0], r0: a[1], c1: a[2], r1: a[3] };
	const km2 = ((a[2] - a[0]) * (a[3] - a[1]) * pixelM * pixelM) / 1e6;
	if (km2 > maxKm2 + 0.5) throw new ShareError(`Das Gebiet im Link ist größer als ${maxKm2} km².`);

	const params: Params = defaultParams();
	if (o.p !== undefined) {
		if (!isObj(o.p)) throw new ShareError('Ungültige Einstellungen im Link.');
		const p = o.p;
		if (p.ab !== undefined) {
			if (!isObj(p.ab)) throw new ShareError('Ungültige Abstände im Link.');
			for (const [k, v] of Object.entries(p.ab)) params.abstand[oneOf(k, FAMILIES)] = num(v, 0, 10000);
		}
		if (p.ff !== undefined)
			for (const k of arr(p.ff, LIMITS.festKeys, 'Kriterien')) {
				if (typeof k !== 'string' || k.length > 64) throw new ShareError('Ungültiges Kriterium im Link.');
				params.fest[k] = false;
			}
		if (p.v !== undefined) params.view = oneOf(p.v, ['analyse', 'diff'] as const);
		if (p.hoeheMax !== undefined) params.hoeheMax = num(p.hoeheMax, 0, 5000);
		if (p.hangMaxGrad !== undefined) params.hangMaxGrad = num(p.hangMaxGrad, 0, 90);
		if (p.windMin !== undefined) params.windMin = num(p.windMin, 0, 2000);
		if (p.off !== undefined) params.off = Object.fromEntries(arr(p.off, 10, 'Familien').map((k) => [oneOf(k, FAMILIES), true]));
	}

	const budget = { pts: 0 };
	const newId = () => Math.random().toString(36).slice(2, 10);
	const edits: Edit[] = (o.e === undefined ? [] : arr(o.e, LIMITS.edits, 'Änderungen')).map((ev) => {
		const e = arr(ev, 3, 'Änderung');
		const kind = KINDS[int(e[0], 0, 3)];
		const out: Edit = { id: newId(), kind, rings: readPoly(e[2], budget) };
		if (kind === 'add' || kind === 'remove') out.family = oneOf(e[1], FAMILIES) as FamilyKey;
		else if (kind === 'exclude') out.buffer_m = num(e[1], 0, 10000);
		else if (e[1] !== '') {
			if (typeof e[1] !== 'string' || e[1].length > 64) throw new ShareError('Ungültiges Kriterium im Link.');
			out.fest = e[1];
		}
		return out;
	});

	const pt = (v: unknown): XY => {
		const q = arr(v, 3, 'Punkt');
		return [int(q[0], -COORD, COORD), int(q[1], -COORD, COORD)];
	};
	const selectedPoints = (o.s === undefined ? [] : arr(o.s, LIMITS.selected, 'Flächenwahl')).map(pt);

	const wind: WindSettings = defaultWindSettings();
	if (o.w !== undefined) {
		if (!isObj(o.w)) throw new ShareError('Ungültige Windeinstellungen im Link.');
		const w = wind as unknown as Record<string, unknown>;
		for (const [k, v] of Object.entries(o.w)) {
			if (k in WIND_NUM) w[k] = num(v, ...WIND_NUM[k]);
			else if (k in WIND_ENUM) w[k] = oneOf(v, WIND_ENUM[k]);
			else if (WIND_BOOL.includes(k)) {
				if (typeof v !== 'boolean') throw new ShareError('Ungültiger Wert im Link.');
				w[k] = v;
			} else if (k === 'noise') {
				// Lärm-Reiter (seit 12/2026); fehlt in älteren Links → Vorgaben
				if (!isObj(v)) throw new ShareError('Ungültige Lärmeinstellungen im Link.');
				// „bestand“ fehlt in Links von vor dem Schalter: Vorgabe (seit 12/2026 aus)
				const n = { ...DEFAULT_NOISE };
				if (v.ws !== undefined) n.ws = num(v.ws, 3, 10);
				// „zuschlag“ (+2 dB, bis 12/2026) gibt es nicht mehr: wird ignoriert
				for (const b of ['gelaende', 'bestand'] as const)
					if (v[b] !== undefined) {
						if (typeof v[b] !== 'boolean') throw new ShareError('Ungültiger Wert im Link.');
						n[b] = v[b] as boolean;
					}
				if (v.anzeige !== undefined) n.anzeige = oneOf(v.anzeige, ['pegel', 'zusatz', 'zuwachs', 'hintergrund'] as const);
				readRx(v, n);
				wind.noise = n;
			} else if (k === 'muster') {
				// Muster setzen (seit 12/2026); fehlt = Vorgaben aus der Abstandsregel
				if (!isObj(v)) throw new ShareError('Ungültiges Muster im Link.');
				const nn = (x: unknown, lo: number, hi: number) => (x === null || x === undefined ? null : num(x, lo, hi));
				if (v.stagger !== undefined && typeof v.stagger !== 'boolean') throw new ShareError('Ungültiger Wert im Link.');
				wind.muster = {
					along: nn(v.along, 50, 10000),
					across: nn(v.across, 50, 10000),
					angle: nn(v.angle, -360, 360),
					stagger: v.stagger === undefined ? DEFAULT_PATTERN.stagger : (v.stagger as boolean),
					unit: v.unit === undefined ? 'D' : oneOf(v.unit, ['D', 'm'] as const)
				};
			} else if (k === 'laermGrenze') {
				// Lärmgrenzen für den Optimierer (seit 12/2026); fehlt = aus
				if (!isObj(v)) throw new ShareError('Ungültige Lärmgrenzen im Link.');
				const g = { ...DEFAULT_NOISE_LIMIT };
				for (const b of ['siedlungAn', 'higAn'] as const)
					if (v[b] !== undefined) {
						if (typeof v[b] !== 'boolean') throw new ShareError('Ungültiger Wert im Link.');
						g[b] = v[b] as boolean;
					}
				if (v.siedlung !== undefined) g.siedlung = num(v.siedlung, 20, 80);
				if (v.hig !== undefined) g.hig = num(v.hig, 20, 80);
				wind.laermGrenze = g;
			} else if (k === 'shadow') {
				if (!isObj(v)) throw new ShareError('Ungültige Schatteneinstellungen im Link.');
				wind.shadow = { ...DEFAULT_SHADOW, anzeige: v.anzeige === undefined ? DEFAULT_SHADOW.anzeige : oneOf(v.anzeige, ['stunden', 'minTag'] as const) };
				if (v.bestand !== undefined) {
					if (typeof v.bestand !== 'boolean') throw new ShareError('Ungültiger Wert im Link.');
					wind.shadow.bestand = v.bestand;
				}
				readRx(v, wind.shadow);
			} else if (k === 'economy') {
				if (v === null) wind.economy = null;
				else {
					if (!isObj(v)) throw new ShareError('Ungültige Ökonomie im Link.');
					wind.economy = { minFlh: num(v.minFlh, 0, 9000), fixShare: num(v.fixShare, 0, 100), parkDistM: num(v.parkDistM, 0, 100000) };
				}
			}
			// unbekannte Schlüssel: ignorieren (neuere Version); „minMarginal“
			// (Mindest-Grenzertrag, bis 12/2026) gibt es nicht mehr und fällt hierunter
		}
	}
	if (o.wb !== undefined) wind.blocked = arr(o.wb, LIMITS.polys, 'Ausschlüsse').map((p) => readPoly(p, budget));
	if (o.ws !== undefined) wind.search = arr(o.ws, LIMITS.polys, 'Suchflächen').map((p) => readPoly(p, budget));
	if (o.wi !== undefined)
		wind.ignoredExisting = arr(o.wi, LIMITS.ignored, 'Bestandsanlagen').map((k) => {
			if (typeof k !== 'string' || !/^-?\d{1,8}\|-?\d{1,8}$/.test(k)) throw new ShareError('Ungültige Bestandsanlage im Link.');
			return k;
		});

	const turbines: Turbine[] = (o.t === undefined ? [] : arr(o.t, LIMITS.turbines, 'Windräder')).map((v) => {
		const q = arr(v, 3, 'Windrad');
		return { id: 'm' + newId(), x: int(q[0], -COORD, COORD), y: int(q[1], -COORD, COORD), locked: q[2] === 1 };
	});

	// Varianten (seit 12/2026); fehlen in älteren Links
	const variants: Variant[] = [];
	let activeVariant: string | null = null;
	if (o.vv !== undefined) {
		let budgetT = 0;
		arr(o.vv, LIMITS.variants, 'Varianten').forEach((ev, i) => {
			const e = arr(ev, 4, 'Variante');
			if (typeof e[0] !== 'string' || !e[0].length || e[0].length > 40) throw new ShareError('Ungültiger Variantenname im Link.');
			const src = oneOf(e[1], ['o', 'm', 'h'] as const);
			const ts = arr(e[2], LIMITS.turbines, 'Windräder').map((v) => {
				const q = arr(v, 3, 'Windrad');
				return { id: 'm' + newId(), x: int(q[0], -COORD, COORD), y: int(q[1], -COORD, COORD), locked: q[2] === 1 };
			});
			budgetT += ts.length;
			if (budgetT > LIMITS.turbines * 2) throw new ShareError('Zu viele Windräder im Link.');
			const settings = e[3] === undefined ? '' : e[3];
			if (typeof settings !== 'string' || settings.length > 160) throw new ShareError('Ungültige Variante im Link.');
			variants.push({ id: `v${i}${newId()}`, name: e[0], source: src === 'o' ? 'optimierer' : src === 'm' ? 'muster' : 'hand', created: '', turbines: ts, settings, metrics: null });
		});
		if (o.va !== undefined) activeVariant = variants[int(o.va, 0, variants.length - 1)].id;
	}

	let q = '';
	if (o.q !== undefined) {
		if (typeof o.q !== 'string' || !/^[0-9a-f]{0,64}$/.test(o.q)) throw new ShareError('Ungültiger Datenstand im Link.');
		q = o.q;
	}
	return {
		format: 'winddashboard-labor',
		version: 1,
		saved: '',
		area,
		edits,
		params,
		selected: [],
		selectedPoints,
		turbines,
		wind,
		quelle_sha256: q,
		stage: o.g === 'w' && selectedPoints.length ? 'wind' : 'area',
		variants,
		activeVariant
	};
}

/** Payload aus #s= → geprüftes Szenario; wirft ShareError mit deutscher Meldung. */
export async function decodeShare(payload: string, pixelM: number, maxKm2 = MAX_AREA_KM2): Promise<Shared> {
	if (payload.length > LIMITS.chars) throw new ShareError('Der Link ist zu lang.');
	const dot = payload.indexOf('.');
	const ver = payload.slice(0, dot);
	if (dot < 1 || ver !== SHARE_VERSION) throw new ShareError('Dieser Link stammt aus einer unbekannten Version des Labors.');
	let json: unknown;
	try {
		const bytes = await pipe(unb64url(payload.slice(dot + 1)), new DecompressionStream('deflate-raw'), LIMITS.bytes);
		json = JSON.parse(new TextDecoder().decode(bytes));
	} catch (e) {
		if (e instanceof ShareError) throw e;
		throw new ShareError('Der Link ist beschädigt oder unvollständig.');
	}
	return expand(json, pixelM, maxKm2);
}

/** Datenstand passt? Link speichert nur den Anfang der Prüfsumme. */
export const sameSource = (linkSha: string, metaSha: string) => !linkSha || !metaSha || metaSha.startsWith(linkSha);
