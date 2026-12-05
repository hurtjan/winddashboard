import { describe, expect, it } from 'vitest';
import { edtSquared, edtSquaredBrute } from './edt';
import { fillPolygon, labelComponents, traceComponents, ringsToPolygons, ringArea } from './raster';

function rnd(seed: number) {
	return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

describe('Distanztransformation', () => {
	it('stimmt exakt mit Brute Force überein', () => {
		const r = rnd(7);
		for (const [w, h, p] of [[37, 23, 0.02], [64, 64, 0.001], [5, 90, 0.1], [50, 40, 0]] as const) {
			const src = new Uint8Array(w * h).map(() => (r() < p ? 1 : 0));
			const a = edtSquared(src, w, h);
			const b = edtSquaredBrute(src, w, h);
			expect(Array.from(a)).toEqual(Array.from(b));
		}
	});
});

describe('Polygon rastern', () => {
	it('füllt Zellen mit Mittelpunkt im Polygon', () => {
		const m = new Uint8Array(10 * 10);
		const n = fillPolygon(m, 10, 10, [[[2, 2], [6, 2], [6, 5], [2, 5], [2, 2]]]);
		expect(n).toBe(12);
		expect(m[2 * 10 + 2]).toBe(1);
		expect(m[5 * 10 + 2]).toBe(0);
	});
});

describe('Komponenten und Umrisse', () => {
	it('trennt diagonal berührende Zellen (4er-Nachbarschaft)', () => {
		const m = new Uint8Array([1, 0, 0, 1]);
		const c = labelComponents(m, 2, 2);
		expect(c.count).toBe(2);
	});
	it('Fläche der Umrisse = Zellzahl, Loch wird erkannt', () => {
		const w = 7;
		const h = 7;
		const m = new Uint8Array(w * h);
		for (let y = 1; y < 6; y++) for (let x = 1; x < 6; x++) m[y * w + x] = 1;
		m[3 * w + 3] = 0; // Loch
		const c = labelComponents(m, w, h);
		const rings = traceComponents(c.labels, w, h).get(1)!;
		const polys = ringsToPolygons(rings);
		expect(polys.length).toBe(1);
		expect(polys[0].length).toBe(2);
		const area = polys[0].reduce((s, r) => s + ringArea(r), 0);
		expect(area).toBe(24);
	});
});
