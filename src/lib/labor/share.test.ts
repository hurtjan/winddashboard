import { describe, expect, it } from 'vitest';
import { decodeShare, encodeShare, expand, compact, ShareError, type Shared } from './share';
import { defaultParams, defaultWindSettings } from './state.svelte';

const ring = (cx: number, cy: number, r: number, n = 40): [number, number][] => {
	const out: [number, number][] = [];
	for (let i = 0; i < n; i++) {
		const a = (i / n) * 2 * Math.PI;
		out.push([cx + r * Math.cos(a) + 0.37, cy + r * Math.sin(a) - 0.21]);
	}
	out.push(out[0]);
	return out;
};

function sample(): Shared {
	const params = defaultParams();
	params.abstand.siedlung = 800;
	params.abstand.hig = 600;
	params.fest['natura2000'] = false;
	params.hangMaxGrad = 20;
	params.off = { seilbahn_geb: true };
	const wind = defaultWindSettings();
	wind.spacingAlong = 6.5;
	wind.windThreshold = 0.8;
	wind.blocked = [[ring(630000, 467000, 300)]];
	wind.ignoredExisting = ['629100|466500'];
	return {
		format: 'winddashboard-labor',
		version: 1,
		saved: '',
		area: { c0: 20800, r0: 5000, c1: 21400, r1: 5600 },
		edits: [
			{ id: 'a', kind: 'exclude', buffer_m: 100, rings: [ring(629000, 466000, 500)] },
			{ id: 'b', kind: 'add', family: 'hig', rings: [ring(631000, 468000, 200)] },
			{ id: 'c', kind: 'release', fest: 'natura2000', rings: [ring(632000, 469000, 250)] }
		],
		params,
		selected: [5],
		selectedPoints: [[629525.4, 467100.6]],
		turbines: [
			{ id: 'x', x: 629525.4, y: 467099.6, locked: true },
			{ id: 'y', x: 630100.2, y: 466640.9, locked: false }
		],
		wind,
		quelle_sha256: 'abcdef0123456789abcdef0123456789',
		stage: 'wind'
	};
}

describe('share', () => {
	it('Hin und zurück ergibt dasselbe Szenario (Koordinaten auf 1 m)', async () => {
		const s = sample();
		const code = await encodeShare(s);
		expect(code.startsWith('1.')).toBe(true);
		expect(code).toMatch(/^1\.[A-Za-z0-9_-]+$/);
		const d = await decodeShare(code, 25);
		expect(d.area).toEqual(s.area);
		expect(d.params).toEqual(s.params);
		expect(d.stage).toBe('wind');
		expect(d.edits.map((e) => [e.kind, e.family, e.buffer_m, e.fest])).toEqual(s.edits.map((e) => [e.kind, e.family, e.buffer_m, e.fest]));
		// Rundung höchstens 0,5 m je Koordinate (Zellen sind 25 m)
		for (let i = 0; i < s.edits.length; i++)
			s.edits[i].rings[0].forEach(([x, y], j) => {
				const [x2, y2] = d.edits[i].rings[0][j];
				expect(Math.abs(x - x2)).toBeLessThanOrEqual(0.5);
				expect(Math.abs(y - y2)).toBeLessThanOrEqual(0.5);
			});
		expect(d.wind.spacingAlong).toBe(6.5);
		expect(d.wind.windThreshold).toBe(0.8);
		expect(d.wind.blocked[0][0].length).toBe(s.wind.blocked[0][0].length);
		expect(d.wind.ignoredExisting).toEqual(['629100|466500']);
		expect(d.turbines.map((t) => [t.x, t.y, t.locked])).toEqual([
			[629525, 467100, true],
			[630100, 466641, false]
		]);
		expect(d.selectedPoints).toEqual([[629525, 467101]]);
		expect(d.quelle_sha256).toBe('abcdef0123456789');
	});

	it('Vorgaben werden weggelassen', () => {
		const s = sample();
		s.params = defaultParams();
		s.wind = defaultWindSettings();
		s.edits = [];
		s.turbines = [];
		s.selectedPoints = [];
		s.stage = 'area';
		s.quelle_sha256 = '';
		expect(compact(s)).toEqual({ a: [20800, 5000, 21400, 5600] });
	});

	it('Lärm- und Schatteneinstellungen: Rundreise, alte Links bekommen Vorgaben', async () => {
		const s = sample();
		s.wind = { ...s.wind, noise: { ws: 8, gelaende: false, anzeige: 'pegel', bestand: false }, shadow: { anzeige: 'minTag', bestand: true } };
		const d = await decodeShare(await encodeShare(s), 25);
		expect(d.wind.noise).toEqual({ ws: 8, gelaende: false, anzeige: 'pegel', bestand: false });
		expect(d.wind.shadow).toEqual({ anzeige: 'minTag', bestand: true });
		// Links von vor dem Bestand-Schalter: Vorgaben (seit 12/2026 Lärm und Schatten aus)
		const pre = expand({ a: [20800, 5000, 21400, 5600], w: { noise: { ws: 8 }, shadow: { anzeige: 'minTag' } } }, 25);
		expect(pre.wind.noise!.bestand).toBe(false);
		// Links mit ausdrücklich eingeschaltetem Bestand und mit Zuwachs bleiben gültig
		const on = expand({ a: [20800, 5000, 21400, 5600], w: { noise: { ws: 10, zuschlag: true, gelaende: false, anzeige: 'zuwachs', bestand: true } } }, 25);
		// „zuschlag“ aus alten Links wird ignoriert (seit 12/2026 kein Zuschlag mehr)
		expect(on.wind.noise).toEqual({ ws: 10, gelaende: false, anzeige: 'zuwachs', bestand: true });
		// ohne „gelaende“: Vorgabe an
		expect(pre.wind.noise!.gelaende).toBe(true);
		expect(pre.wind.shadow).toEqual({ anzeige: 'minTag', bestand: false });
		const old = expand({ a: [20800, 5000, 21400, 5600], g: 'w', s: [[1, 2]], w: { spacingAlong: 6 } }, 25);
		expect(old.wind.noise).toEqual(defaultWindSettings().noise);
		expect(old.wind.shadow).toEqual(defaultWindSettings().shadow);
		expect(() => expand({ a: [20800, 5000, 21400, 5600], w: { noise: { ws: 99 } } }, 25)).toThrow();
		// Siedlung/HiG-Ansicht und Umrisse: Rundreise, alte Links ohne die Felder
		const r = sample();
		r.wind = { ...r.wind, noise: { ...r.wind.noise!, ansicht: 'quellen', umrisse: false }, shadow: { anzeige: 'stunden', ansicht: 'quellen' } };
		const rd = await decodeShare(await encodeShare(r), 25);
		expect(rd.wind.noise!.ansicht).toBe('quellen');
		expect(rd.wind.noise!.umrisse).toBe(false);
		expect(rd.wind.shadow!.ansicht).toBe('quellen');
		expect(old.wind.noise!.ansicht).toBeUndefined();
		expect(() => expand({ a: [20800, 5000, 21400, 5600], w: { shadow: { ansicht: 'x' } } }, 25)).toThrow();
	});

	it('ohne Windräder', async () => {
		const d = await decodeShare(await encodeShare(sample(), false), 25);
		expect(d.turbines).toEqual([]);
	});

	it('Links aus dem Flächenlabor (ohne Windrad-Teil) öffnen Stufe 1', async () => {
		const s = sample();
		s.stage = 'area';
		s.turbines = [];
		s.wind = defaultWindSettings();
		const d = await decodeShare(await encodeShare(s), 25);
		expect(d.stage).toBe('area');
		expect(d.turbines).toEqual([]);
		expect(d.params).toEqual(s.params);
		// fester Link aus feat/flaechenlabor
		expect(expand({ a: [20800, 5000, 21400, 5600], p: { hangMaxGrad: 20 } }, 25).stage).toBe('area');
	});

	it('lehnt kaputte und fremde Links ab', async () => {
		await expect(decodeShare('2.abc', 25)).rejects.toThrow(ShareError);
		await expect(decodeShare('1.!!!', 25)).rejects.toThrow(ShareError);
		await expect(decodeShare('1.AAAA', 25)).rejects.toThrow(ShareError);
		expect(() => expand({ a: [0, 0, 2000, 2000] }, 25)).toThrow(/größer/);
		expect(() => expand({ a: [0, 0, 10, 10], p: { ab: { siedlung: 'x' } } }, 25)).toThrow(ShareError);
		expect(() => expand({ a: [0, 0, 10, 10], p: { ab: { evil: 5 } } }, 25)).toThrow(ShareError);
		expect(() => expand({ a: [0, 0, 10, 10], t: Array(501).fill([1, 1, 1]) }, 25)).toThrow(/Zu viele/);
		expect(() => expand({ a: [0, 0, 10, 10], e: [[0, 'hig', [[1, 2, Infinity, 1, 1, 1, 1, 1]]]] }, 25)).toThrow(ShareError);
		expect(() => expand({ a: [0, 0, 10, 10], w: { ti: 1e9 } }, 25)).toThrow(ShareError);
	});

	it('begrenzt die entpackte Größe', async () => {
		const big = new TextEncoder().encode(JSON.stringify({ a: [0, 0, 10, 10], x: 'a'.repeat(3_000_000) }));
		const cs = new Blob([big]).stream().pipeThrough(new CompressionStream('deflate-raw'));
		const b = new Uint8Array(await new Response(cs).arrayBuffer());
		let s = '';
		for (const c of b) s += String.fromCharCode(c);
		const code = '1.' + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
		await expect(decodeShare(code, 25)).rejects.toThrow(/zu groß/);
	});

	it('Varianten (seit 12/2026): Namen, Anlagen und aktive Variante kommen durch, Kennzahlen neu', async () => {
		const s = sample();
		const t = (x: number, y: number) => ({ id: `t${x}`, x, y, locked: false });
		s.variants = [
			{ id: 'va', name: 'A', source: 'optimierer', created: '', turbines: [t(629000, 467000), t(629800, 467100)], settings: 'Starts + Abkühlen · 8 s', metrics: { n: 2, netGWh: 50, lossPct: 3, surplus: 1, coverage: 1.1, noiseS: 38, noiseH: null } },
			{ id: 'vb', name: 'Mein Plan', source: 'hand', created: '', turbines: [t(630000, 466900)], settings: 'Handbelegung', metrics: null }
		];
		s.activeVariant = 'vb';
		const d = await decodeShare(await encodeShare(s), 25);
		expect(d.variants!.map((v) => [v.name, v.source, v.turbines.length, v.settings, v.metrics])).toEqual([
			['A', 'optimierer', 2, 'Starts + Abkühlen · 8 s', null],
			['Mein Plan', 'hand', 1, 'Handbelegung', null]
		]);
		expect(d.variants!.find((v) => v.id === d.activeVariant)!.name).toBe('Mein Plan');
		// ohne Anlagen im Link auch keine Varianten
		expect((await decodeShare(await encodeShare(s, false), 25)).variants).toEqual([]);
	});

	it('alte Links: minMarginal wird ignoriert, keine Varianten, neue Felder mit Vorgaben', () => {
		const o = compact(sample());
		(o.w as Record<string, unknown>).minMarginal = 0.8;
		const d = expand(o, 25);
		expect('minMarginal' in d.wind).toBe(false);
		expect(d.variants).toEqual([]);
		expect(d.wind.edgeMarginM).toBe(0);
		expect(d.wind.laermGrenze).toEqual({ siedlungAn: false, siedlung: 40, higAn: false, hig: 45 });
		expect(d.wind.superposition).toBe('quadratisch');
	});

	it('Lärmgrenzen und Randabstand im Link; fremde Werte werden abgewiesen', async () => {
		const s = sample();
		s.wind.edgeMarginM = 150;
		s.wind.laermGrenze = { siedlungAn: true, siedlung: 38, higAn: false, hig: 45 };
		const d = await decodeShare(await encodeShare(s), 25);
		expect(d.wind.edgeMarginM).toBe(150);
		expect(d.wind.laermGrenze).toEqual(s.wind.laermGrenze);
		s.wind.muster = { along: 860, across: null, angle: 45, stagger: false, unit: 'm' };
		expect((await decodeShare(await encodeShare(s), 25)).wind.muster).toEqual(s.wind.muster);
		const o = compact(s);
		(o.w as Record<string, unknown>).laermGrenze = { siedlungAn: 'ja' };
		expect(() => expand(o, 25)).toThrow(ShareError);
		const o2 = compact(s);
		o2.vv = [['A', 'x', []]];
		expect(() => expand(o2, 25)).toThrow(ShareError);
	});
});
