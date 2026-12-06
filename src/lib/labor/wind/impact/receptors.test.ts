import { describe, expect, it } from 'vitest';
import { compMax, exceed, onlyReceptors, receptorGrid, topAffected, RX_HIG, RX_SIEDLUNG, type RxSource } from './receptors';
import type { FieldGrid } from './noise';
import { synthArea } from '../../core/testarea';

/** Labor-Fenster 20 × 20 Zellen à 25 m, Ecke (1000, 2000); Feldgitter gleich ausgerichtet wie im Labor (Mitte auf Kante) */
function source(): RxSource {
	const w = 20, h = 20;
	const siedlung = new Uint8Array(w * h);
	const hig = new Uint8Array(w * h);
	for (let r = 2; r < 6; r++) for (let c = 2; c < 6; c++) siedlung[r * w + c] = 1; // 16 Zellen = 1 ha
	hig[10 * w + 10] = 1;
	hig[11 * w + 11] = 1; // diagonal → ein Cluster (8er-Nachbarschaft)
	hig[15 * w + 3] = 1; // zweiter Cluster
	hig[3 * w + 3] = 1; // liegt in der Siedlung → zählt als Siedlung
	return { w, h, siedlung, hig, toXY: (cx, cy) => [1000 + cx * 25, 2000 - cy * 25], sig: '' };
}
// Feldzellen auf Vielfachen von 25 m, Quellzellen-Mitten auf den Kanten (wie Labor: Ursprung 99 987,5)
const g: FieldGrid = { x0: 987.5, y0: 2012.5, cs: 25, w: 22, h: 22 };

describe('Siedlung und Häuser im Grünen als Empfänger', () => {
	it('Quellzellen auf dem Feldgitter, Flächen mit 8er-Nachbarschaft', () => {
		const rx = receptorGrid(g, source());
		let s = 0, hg = 0;
		for (const k of rx.kind) {
			if (k === RX_SIEDLUNG) s++;
			if (k === RX_HIG) hg++;
		}
		expect(s).toBe(16);
		expect(hg).toBe(3);
		expect(rx.comps.filter((c) => c.kind === RX_SIEDLUNG).map((c) => c.cells)).toEqual([16]);
		expect(rx.comps.filter((c) => c.kind === RX_HIG).map((c) => c.cells).sort()).toEqual([1, 2]);
		// Hüllrechteck der Siedlung: 4 × 4 Zellen = 100 m
		const sb = rx.comps.find((c) => c.kind === RX_SIEDLUNG)!.bbox;
		expect(sb[2] - sb[0]).toBe(100);
		expect(sb[3] - sb[1]).toBe(100);
	});

	it('Kennzahlen: Fläche über der Schwelle, HiG-Cluster nach Höchstwert, Liste absteigend', () => {
		const rx = receptorGrid(g, source());
		// Wert fällt nach Osten: v = 50 − Spalte
		const v = new Float32Array(g.w * g.h);
		for (let r = 0; r < g.h; r++) for (let c = 0; c < g.w; c++) v[r * g.w + c] = 50 - c;
		const cm = compMax(rx, v);
		// Siedlung liegt in Feldspalten 3–6 (Quellspalten 2–5, um eine halbe Zelle versetzt) → Werte 47 … 44
		const e45 = exceed(rx, v, 45, cm);
		expect(e45.siedlungKm2).toBeCloseTo((12 * 625) / 1e6, 9); // Spalten 3–5 → 3 × 4 Zellen
		expect(e45.higN).toBe(1); // Cluster bei Spalte 4 (46); Cluster bei Spalte 11/12 → 39
		expect(exceed(rx, v, 38, cm).higN).toBe(2);
		expect(exceed(rx, v, 48, cm)).toEqual({ siedlungKm2: 0, higN: 0 });
		const top = topAffected(rx, v, 10, 0, cm);
		expect(top.map((t) => [t.kind, t.max])).toEqual([
			[RX_SIEDLUNG, 47],
			[RX_HIG, 46],
			[RX_HIG, 39]
		]);
		expect(top[0].ha).toBeCloseTo(1, 9);
		expect(topAffected(rx, v, 1).length).toBe(1);
		// nur Empfängerzellen behalten ihren Wert
		const only = onlyReceptors(rx, v);
		expect(only.filter((x) => x > -Infinity).length).toBe(19);
	});

	it('50-m-Feld: mehrere Quellzellen in einer Feldzelle', () => {
		const g50: FieldGrid = { x0: 975, y0: 2025, cs: 50, w: 12, h: 12 };
		const rx = receptorGrid(g50, source());
		let s = 0;
		for (const k of rx.kind) if (k === RX_SIEDLUNG) s++;
		expect(s).toBeGreaterThanOrEqual(4);
		expect(s).toBeLessThanOrEqual(9);
	});

	it('AreaModel liefert die wirksamen Quellen (mit Edits) und Umrisse', async () => {
		const a = synthArea();
		const w = a.w;
		a.data.quellen[50 * w + 50] = 1; // Siedlung
		a.data.quellen[80 * w + 80] = 2; // HiG
		const src = a.rxSource();
		expect(src.siedlung[50 * w + 50]).toBe(1);
		expect(src.hig[80 * w + 80]).toBe(1);
		const o = a.sourceOutlines();
		expect(o.siedlung.length).toBe(1);
		expect(o.hig.length).toBe(1);
		// Umriss einer Zelle = 25 m Kante
		const ring = o.hig[0][0];
		const xs = ring.map((p) => p[0]);
		expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(25, 6);
	});
});

describe('Lärm/Schatten auf Siedlung und HiG (ImpactModel)', () => {
	it('Kennzahlen, Ansicht „nur Siedlung/HiG“, Quellart unter der Maus', async () => {
		const { ImpactModel, DEFAULT_NOISE } = await import('./field');
		// Labor-Gitter wie im Produkt (Ursprung 0, Zellmitten auf Vielfachen von 25 m + 12,5)
		const w = 160, h = 160;
		const siedlung = new Uint8Array(w * h), hig = new Uint8Array(w * h);
		for (let r = 70; r < 80; r++) for (let c = 100; c < 110; c++) siedlung[r * w + c] = 1; // 500 m östlich der Anlage
		hig[80 * w + 60] = 1; // 500 m westlich, 0 m Nord-Süd-Versatz zur Anlage
		const src = { w, h, siedlung, hig, toXY: (cx: number, cy: number) => [cx * 25, -cy * 25] as [number, number], sig: 's' };
		const area = { meta: { origin: [0, 0] as [number, number], pixel_m: 25 }, data: { area: { c0: 0, r0: 0, c1: w, r1: h } }, rxSource: () => src };
		const m = new ImpactModel(area, () => 200);
		const own = [{ id: 'a', x: 2000, y: -2000, locked: true }];
		const f = (await m.noise(own, { ...DEFAULT_NOISE, gelaende: false }))!;
		const rx = f.stats.rx!;
		expect(rx.siedlungKm2).toBeCloseTo(100 * 625 / 1e6, 9);
		expect(rx.higN).toBe(1);
		expect(rx.rows.map((r) => r.label)).toEqual(['ab 35 dB(A)', 'ab 40 dB(A)', 'ab 45 dB(A)']);
		// in 500–750 m: ≈ 38–43 dB(A) → Siedlung teils über 40, HiG (≈ 500 m, 43,6 dB(A)) über 40, unter 45
		expect(rx.rows[0].siedlungKm2).toBeCloseTo(rx.siedlungKm2, 9);
		expect(rx.rows[1].higN).toBe(1);
		expect(rx.rows[2].higN).toBe(0);
		expect(rx.top[0].kind).toBe('hig');
		expect(rx.top[0].max).toBeGreaterThan(rx.top[1].max);
		// Ansicht nur Siedlung/HiG: genau 101 Zellen gefärbt
		const q = (await m.noise(own, { ...DEFAULT_NOISE, gelaende: false, ansicht: 'quellen' }))!;
		let n = 0;
		for (let i = 3; i < q.pieces[0].rgba.length; i += 4) if (q.pieces[0].rgba[i]) n++;
		expect(n).toBe(101);
		// Umrisse ändern nichts an der Rechnung (Cache)
		const u = (await m.noise(own, { ...DEFAULT_NOISE, gelaende: false, umrisse: false }))!;
		expect(u.stats.rx!.rows).toEqual(rx.rows);
		expect(m.at('laerm', 60 * 25 + 12.5, -80 * 25 - 12.5).quelle).toBe('hig');
		expect(m.at('laerm', 105 * 25, -75 * 25).quelle).toBe('siedlung');
		expect(m.at('laerm', 1000, -1000).quelle).toBeUndefined();
		// Schatten: beide Schwellen
		const s = (await m.shadow(own, { anzeige: 'stunden' }))!;
		expect(s.stats.rx!.rows.map((r) => r.label)).toEqual(['ab 30 h/Jahr', 'ab 30 min/Tag']);
	}, 30000);
});
