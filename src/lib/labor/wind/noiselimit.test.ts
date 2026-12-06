import { describe, expect, it } from 'vitest';
import { bigArea, shapes, ROSE, BASE } from './testshapes';
import { WindModel } from './windmodel';
import { ImpactModel } from './impact/field';
import type { OptimizeProgress, WindSettings } from './types';

/** Kompakte Fläche mit einem Dorf (Siedlung, 400 × 400 m) 500 m östlich davon */
function setup(ridge = false) {
	const area = bigArea();
	const W = area.w;
	for (let y = 200; y < 216; y++) for (let x = 296; x < 312; x++) area.data.quellen[y * W + x] |= 1;
	const wm = WindModel.forTest(area, shapes(area).kompakt_10km2, 7.8, 2.0, 200, ROSE);
	if (ridge) {
		// Geländerücken (25 m hoch) zwischen Fläche und Dorf, Nord-Süd
		const m = wm as unknown as { H: Float32Array; ww: number; wh: number; wc0: number };
		const c = Math.floor((area.toXY(286, 0)[0] - area.meta.origin[0]) / 100) - m.wc0;
		for (let r = 0; r < m.wh; r++) for (const cc of [c, c + 1]) m.H[r * m.ww + cc] = 225;
	}
	const field = new ImpactModel(area, (x, y) => wm.heightAt(x, y));
	return { area, wm, field };
}
async function run(wm: WindModel, s: WindSettings, budget: number): Promise<OptimizeProgress> {
	let last: OptimizeProgress | null = null;
	await wm.optimize([], s, budget, { aborted: () => false, tick: async () => {}, progress: (p) => (last = p) });
	return last!;
}
const lim = (on: boolean, db = 40) => ({ siedlungAn: on, siedlung: db, higAn: false, hig: 45 });

describe('Lärmgrenze als Nebenbedingung', () => {
	for (const gelaende of [false, true]) {
		it(`Siedlung ≤ 40 dB(A) wie im Lärm-Reiter (Gelände ${gelaende ? 'an' : 'aus'})`, async () => {
			const { wm, field } = setup(gelaende);
			const noise = { ws: 10, gelaende, anzeige: 'pegel' as const, bestand: false };
			const s0 = { ...BASE, noise };
			const free = await run(wm, s0, 1500);
			const fFree = (await field.noise(free.turbines, noise))!;
			// ohne Grenze wird das Dorf lauter als 40 dB(A)
			expect(fFree.stats.rx!.top[0].max).toBeGreaterThan(41);
			expect(free.evaluation.noise!.siedlung!).toBeCloseTo(fFree.stats.rx!.top[0].max, gelaende ? 0 : 3);
			const t0 = performance.now();
			const p = await run(wm, { ...s0, laermGrenze: lim(true) }, 1500);
			const ms = performance.now() - t0;
			const f = (await field.noise(p.turbines, noise))!;
			const max = f.stats.rx!.top[0].max;
			if (process.env.BENCH) console.log(`Gelände ${gelaende}: frei ${free.turbines.length} Anl. ${fFree.stats.rx!.top[0].max.toFixed(2)} dB, mit Grenze ${p.turbines.length} Anl. Feld ${max.toFixed(2)} / Optimierer ${p.evaluation.noise!.siedlung!.toFixed(2)} dB, Ablehnungen ${p.evaluation.noise!.rejectS}, ${Math.round(ms)} ms (Budget 1500)`);
			// eingehalten, auch mit Gelände (Schlussprüfung von der genauen Position)
			expect(max).toBeLessThanOrEqual(40 + 1e-3);
			expect(p.evaluation.noise!.siedlung!).toBeLessThanOrEqual(40 + 1e-6);
			// bindet; mit Gelände kann die Schlussprüfung eine Anlage mehr entfernen (dann knapp darunter)
			if (!gelaende) expect(p.evaluation.noise!.bindS).toBe(true);
			else expect(max).toBeGreaterThan(37);
			expect(p.evaluation.noise!.rejectS!).toBeGreaterThan(0);
			expect(p.turbines.length).toBeGreaterThan(3);
			expect(p.turbines.length).toBeLessThan(free.turbines.length);
			expect(ms).toBeLessThan(6000);
		}, 60000);
	}
	it('fixierte Anlage über der Grenze bleibt, der Rest hält sie ein', async () => {
		const { area, wm } = setup();
		const [x, y] = area.toXY(270, 208); // nahe am Dorf, fixiert
		let last: OptimizeProgress | null = null;
		const s = { ...BASE, laermGrenze: lim(true) };
		await wm.optimize([{ id: 'fix', x, y, locked: true }], s, 1000, { aborted: () => false, tick: async () => {}, progress: (p) => (last = p) });
		const p = last!;
		expect(p.turbines.some((t) => t.id === 'fix')).toBe(true);
		expect(p.evaluation.noise!.fixedOver).toBe(true);
		const only = wm.evaluate([{ id: 'fix', x, y, locked: true }], s).noise!.siedlung!;
		// höchstens 0,1 dB über dem Pegel der fixierten Anlage allein
		expect(p.evaluation.noise!.siedlung!).toBeLessThanOrEqual(only + 0.1 + 1e-6);
	}, 30000);
});

describe('Muster mit Lärmgrenze', () => {
	it('hält die Grenze ein (laut Lärmfeld)', async () => {
		const { wm, field } = setup();
		const noise = { ws: 10, gelaende: true, anzeige: 'pegel' as const, bestand: false };
		const free = wm.pattern([], { ...BASE, noise });
		const p = wm.pattern([], { ...BASE, noise, laermGrenze: lim(true) });
		expect(p.turbines.length).toBeLessThan(free.turbines.length);
		const f = (await field.noise(p.turbines, noise))!;
		expect(f.stats.rx!.top[0].max).toBeLessThanOrEqual(40 + 1e-3);
	}, 30000);
});
