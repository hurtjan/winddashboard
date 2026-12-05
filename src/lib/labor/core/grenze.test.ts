import { describe, expect, it } from 'vitest';
import { synthArea } from './testarea';
import type { Params } from './model';

const params: Params = {
	abstand: { siedlung: null, hig: null, nichtwohn: null, seilbahn_geb: null, gebaeude: null },
	fest: {},
	view: 'analyse'
};

describe('Staatsgrenze', () => {
	it('zählt Zellen ohne Land-Code, die der Produzent bewertet hat (rest_roh), wie die Referenz', async () => {
		const area = synthArea();
		const { w, h } = area;
		const land = area.data.land;
		const ref = area.data.referenz;
		// rechte Hälfte: Ausland; eine Spalte Grenzsaum ohne Land-Code, aber rest_roh
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const i = y * w + x;
				if (x >= 100) land[i] = 0;
				if (x <= 100) ref[i] = 1;
			}
		const r = (await area.compute(params, [], () => false, async () => {}))!;
		expect(r.restKm2).toBeCloseTo(r.refKm2, 9);
		expect(r.lostKm2).toBe(0);
	});
});
