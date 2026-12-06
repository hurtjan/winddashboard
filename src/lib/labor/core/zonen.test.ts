import { describe, expect, it } from 'vitest';
import { synthArea } from './testarea';
import { ZONE_LAENDER } from './model';
import { compact, expand, decodeShare, encodeShare } from '../share';
import { defaultParams, defaultWindSettings } from '../state.svelte';

/** Testgebiet mit Zonenbit 14 wie im Produkt (fest, Schlüssel „zonen“) */
function area() {
	const a = synthArea();
	a.meta.fest.push({ bit: 14, key: 'zonen', band: 'official_wind_zoning', gruppe: 'Info', label: 'Amtliche Windkraftzonen', ausschluss: false });
	a.meta.laender = { '3': 'Niederösterreich', '9': 'Wien' };
	const { w } = a;
	// Restfläche 1: 40 × 40 Zellen (1 km²), davon die linke Hälfte in einer Zone; Restfläche 2: 20 × 20 in Wien, ohne Zone
	a.labels = new Int32Array(w * a.h);
	for (let r = 20; r < 60; r++)
		for (let c = 20; c < 60; c++) {
			a.labels[r * w + c] = 1;
			if (c < 40) a.data.fest[r * w + c] |= 1 << 14;
		}
	for (let r = 100; r < 120; r++)
		for (let c = 100; c < 120; c++) {
			a.labels[r * w + c] = 2;
			a.data.land[r * w + c] = 9;
		}
	return a;
}

describe('Zuschnitt auf gewidmete Zonen', () => {
	it('Bit am Schlüssel bzw. Band, nicht fest verdrahtet', () => {
		const a = area();
		expect(a.zoneBit()).toBe(14);
		expect(synthArea().zoneBit()).toBeUndefined();
		expect(ZONE_LAENDER).toEqual(['Niederösterreich', 'Steiermark', 'Salzburg', 'Burgenland', 'Kärnten']);
	});

	it('Auswahl ∩ Zone, wegfallende Fläche, Länder ohne Zonen', () => {
		const a = area();
		const sel = a.selectionMask([1, 2]);
		const cut = a.cutToZones(sel);
		expect(cut.reduce((s, v) => s + v, 0)).toBe(800);
		const z = a.zoneStats([1, 2]);
		expect(z.selKm2).toBeCloseTo(1.25, 9);
		expect(z.zoneKm2).toBeCloseTo(0.5, 9);
		expect(z.laender).toEqual([
			{ name: 'Niederösterreich', selKm2: 1, zoneKm2: 0.5, covered: true },
			{ name: 'Wien', selKm2: 0.25, zoneKm2: 0, covered: false }
		]);
		// ohne Zonenbit im Produkt: nichts bleibt
		const b = synthArea();
		b.labels = a.labels;
		expect(b.cutToZones(sel).some((v) => v)).toBe(false);
		expect(b.zoneStats([1]).hasBit).toBe(false);
	});

	it('im Teilen-Link gespeichert, alte Links ohne Zuschnitt', async () => {
		const s = {
			format: 'winddashboard-labor' as const,
			version: 1 as const,
			saved: '',
			area: { c0: 20800, r0: 5000, c1: 21400, r1: 5600 },
			edits: [],
			params: defaultParams(),
			selected: [],
			selectedPoints: [[500000, 400000]] as [number, number][],
			turbines: [],
			wind: { ...defaultWindSettings(), zonen: true },
			quelle_sha256: '',
			stage: 'wind' as const
		};
		expect((compact(s).w as Record<string, unknown>).zonen).toBe(true);
		expect((await decodeShare(await encodeShare(s), 25)).wind.zonen).toBe(true);
		expect(compact({ ...s, wind: defaultWindSettings() }).w).toBeUndefined();
		expect(expand({ a: [20800, 5000, 21400, 5600] }, 25).wind.zonen).toBe(false);
		expect(() => expand({ a: [20800, 5000, 21400, 5600], w: { zonen: 1 } }, 25)).toThrow();
	});
});
