import { describe, expect, it } from 'vitest';
import { bigArea, shapes, ROSE, BASE } from './testshapes';
import { WindModel } from './windmodel';
import type { OptimizeProgress, Turbine, WindSettings } from './types';

async function run(wm: WindModel, s: WindSettings, budget: number): Promise<OptimizeProgress> {
	let last: OptimizeProgress | null = null;
	await wm.optimize([], s, budget, { aborted: () => false, tick: async () => {}, progress: (p) => (last = p) });
	return last!;
}
const area = bigArea();
const SH = shapes(area);

describe('Startbelegung: Raster je Fläche', () => {
	it('Gitternachbarn halten die Abstandsform (Windrose und Ellipse)', () => {
		for (const rule of ['rose', 'ellipse'] as const) {
			const s = { ...BASE, spacingRule: rule, minMarginal: 0, objective: 'anzahl' as const };
			const wm = WindModel.forTest(area, SH.kompakt_10km2, 7.8, 2.0, 200, ROSE);
			const dirs = (wm as unknown as { dirs: (s: WindSettings) => never }).dirs(s);
			let k = 0;
			const L = wm.areaLattices(s, dirs, [], 1, () => `t${k++}`);
			const ts: Turbine[] = L.t.map((t) => ({ ...t }));
			expect(ts.length).toBeGreaterThan(20);
			const ev = wm.evaluate(ts, s);
			for (const t of ev.turbines) expect(t.valid, t.reason).toBe(true);
		}
	});
	// Vorher (alte Startbelegung, 3 s): Streifen 10 / 16, kleine Flächen 3, reine Packung 18 / 16 / 13
	it('schmaler Streifen und kleine Flächen: mindestens so viele Anlagen wie vorher', async () => {
		const want: [keyof typeof SH, number, number][] = [
			['streifen_OW_700m', 10, 18],
			['streifen_NS_700m', 16, 16],
			['klein_5x20_150ha', 3, 13]
		];
		for (const [k, nDefault, nPack] of want) {
			const wm = WindModel.forTest(area, SH[k], 7.8, 2.0, 200, ROSE);
			expect((await run(wm, BASE, 2500)).turbines.length, k).toBeGreaterThanOrEqual(nDefault);
			const pack = await run(wm, { ...BASE, objective: 'anzahl', minMarginal: 0, method: 'starts' }, 1500);
			expect(pack.turbines.length, `${k} Packung`).toBeGreaterThanOrEqual(nPack);
		}
	}, 60000);
	it('Überschuss als Ziel: jede Fläche, die sich allein trägt, bekommt Anlagen', async () => {
		const sel = SH.klein_5x20_150ha;
		const W = area.w;
		const wm = WindModel.forTest(area, sel, 7.8, 2.0, 200, ROSE);
		const p = await run(wm, { ...BASE, costObjective: 'ueberschuss' }, 2500);
		// 100, 150 und 80 ha tragen sich allein (Kostendeckung 1,03–1,12), 20 und 50 ha nicht
		for (const [cx, cy] of [[340, 120], [120, 300], [330, 330]]) {
			const n = p.turbines.filter((t) => {
				const [c, r] = area.toWin(t.x, t.y);
				return Math.hypot(c - cx, r - cy) < 45 && sel[Math.floor(r) * W + Math.floor(c)];
			}).length;
			expect(n, `Fläche bei ${cx},${cy}`).toBeGreaterThan(0);
		}
	}, 30000);
});
