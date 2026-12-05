import { describe, expect, it } from 'vitest';
import { synthArea } from './testarea';
import { fillPolygon } from './raster';
import type { Edit, FamilyKey, Params } from './model';
import { srcRgbaForFamily } from '../ui/palette';

/** Quellen: HiG-Ring mit Loch, zweite HiG-Gruppe, Siedlung über einer HiG-Zelle, HiG-NÖ-Zone. */
function setup() {
	const area = synthArea();
	const { w } = area;
	const q = area.data.quellen;
	const ring: number[] = [];
	for (let y = 50; y < 60; y++)
		for (let x = 50; x < 62; x++) {
			if (x >= 54 && x < 57 && y >= 53 && y < 56) continue; // Loch
			q[y * w + x] |= 1 << 1;
			ring.push(y * w + x);
		}
	q[60 * w + 61] |= 1 << 1; // hängt unten rechts an (4er-Nachbar)
	ring.push(60 * w + 61);
	q[61 * w + 62] |= 1 << 1; // nur diagonal: eigene Gruppe
	for (let y = 80; y < 84; y++) for (let x = 80; x < 84; x++) q[y * w + x] |= 1 << 1; // zweite Gruppe
	q[50 * w + 50] |= 1 << 0; // Siedlung hat Vorrang
	for (let y = 120; y < 130; y++) for (let x = 120; x < 125; x++) area.data.fest[y * w + x] |= 1 << 0;
	return { area, ring };
}

const params: Params = {
	abstand: { siedlung: null, hig: null, nichtwohn: null, seilbahn_geb: null, gebaeude: null },
	fest: {},
	view: 'analyse'
};

describe('Quelle per Klick', () => {
	it('liefert die 4er-Gruppe der Familie, Rundweg Polygon → Zellen exakt', () => {
		const { area, ring } = setup();
		const [x, y] = area.toXY(52.5, 51.5);
		const hit = area.pickSource(x, y)!;
		expect(hit && 'family' in hit && hit.family).toBe('hig');
		expect(hit.label).toBe('Häuser im Grünen');
		expect(hit.cells).toBe(ring.length);
		expect(hit.ha).toBeCloseTo(ring.length * 0.0625, 6);
		expect(hit.polys.length).toBe(1);
		expect(hit.polys[0].length).toBe(2); // Außenring + Loch
		const back = new Uint8Array(area.w * area.h);
		for (const p of hit.polys) fillPolygon(back, area.w, area.h, p.map((r) => r.map(([px, py]) => area.toWin(px, py))), 1);
		const want = new Uint8Array(area.w * area.h);
		for (const i of ring) want[i] = 1;
		expect(Array.from(back)).toEqual(Array.from(want));
	});
	it('Vorrang Siedlung, HiG-NÖ-Zone, sonst null', () => {
		const { area } = setup();
		const s = area.pickSource(...area.toXY(50.5, 50.5))!;
		expect('family' in s && s.family).toBe('siedlung');
		expect(s.cells).toBe(1);
		const z = area.pickSource(...area.toXY(122.5, 125.5))!;
		expect('fest' in z && z.fest).toBe('hig_noe');
		expect(z.cells).toBe(50);
		expect(area.pickSource(...area.toXY(30.5, 30.5))).toBeNull();
		expect(area.pickSource(...area.toXY(5.5, 5.5))).toBeNull(); // außerhalb des Gebiets
	});
	it('Entfernen mit genau diesen Polygonen entfernt genau die Gruppe', async () => {
		const { area, ring } = setup();
		const before = Array.from(area.data.quellen, (v) => (v >> 1) & 1);
		const hit = area.pickSource(...area.toXY(55.5, 52.5))!;
		expect('family' in hit).toBe(true);
		const fam = (hit as { family: FamilyKey }).family;
		const edits: Edit[] = hit.polys.map((p, k) => ({ id: `r${k}`, kind: 'remove', family: fam, rings: p }));
		await area.compute(params, edits, () => false, async () => {});
		const want = before.slice();
		for (const i of ring) want[i] = 0;
		const after = (area as unknown as { srcCache: Map<string, { mask: Uint8Array }> }).srcCache.get('hig')!.mask;
		expect(Array.from(after)).toEqual(want);
		// Danach ist dort keine HiG-Quelle mehr, die übrigen Gruppen bleiben
		expect(area.pickSource(...area.toXY(55.5, 52.5))).toBeNull();
		expect(area.pickSource(...area.toXY(62.5, 61.5))!.cells).toBe(1);
		expect(area.pickSource(...area.toXY(81.5, 81.5))!.cells).toBe(16);
	});
});

describe('Quellen je Familie eigene Farbe', () => {
	/** RGBA der Zelle (cx, cy) im gerenderten Bild */
	function colorAt(pieces: { corners: [number, number][]; width: number; height: number; rgba: Uint8ClampedArray }[], area: ReturnType<typeof synthArea>, cx: number, cy: number) {
		for (const pc of pieces) {
			const [px, py] = area.toWin(...pc.corners[0]).map(Math.round);
			if (cx >= px && cx < px + pc.width && cy >= py && cy < py + pc.height) {
				const o = ((cy - py) * pc.width + (cx - px)) * 4;
				return Array.from(pc.rgba.slice(o, o + 4));
			}
		}
		return null;
	}
	it('Siedlung und Häuser im Grünen unterscheidbar, Siedlung hat Vorrang', async () => {
		const { area } = setup();
		const r = (await area.compute(params, [], () => false, async () => {}))!;
		expect(colorAt(r.pieces, area, 50, 50)).toEqual(srcRgbaForFamily('siedlung')); // beides: Siedlung
		expect(colorAt(r.pieces, area, 52, 51)).toEqual(srcRgbaForFamily('hig'));
		expect(srcRgbaForFamily('siedlung')).not.toEqual(srcRgbaForFamily('hig'));
	});
	it('Unterschied-Ansicht zeigt Quellen weiter in ihrer Farbe', async () => {
		const { area } = setup();
		const r = (await area.compute({ ...params, view: 'diff' }, [], () => false, async () => {}))!;
		expect(colorAt(r.pieces, area, 52, 51)).toEqual(srcRgbaForFamily('hig'));
	});
});
