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
			const s = { ...BASE, spacingRule: rule, objective: 'anzahl' as const };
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
			const pack = await run(wm, { ...BASE, objective: 'anzahl', method: 'starts' }, 1500);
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

describe('Keine feste Grenzertrag-Regel (rein wirtschaftlich)', () => {
	// Vorher (Mindest-Grenzertrag 80 %, lineare Überlagerung, 3 s, Startwerte 1/2):
	// kompakt 17/18 Anlagen, Überschuss 6,53/6,87, nur 22–24 % mehr als 1 D vom Rand
	it('kompakte Fläche: mehr Innenanlagen und mindestens so viel Überschuss wie vorher', async () => {
		const sel = SH.kompakt_10km2;
		const wm = WindModel.forTest(area, sel, 7.8, 2.0, 200, ROSE);
		const s = { ...BASE, superposition: 'linear' as const };
		const p = await run(wm, s, 3000);
		const ev = wm.evaluate(p.turbines, s);
		const { edtSquared } = await import('../core/edt');
		const not = sel.map((v) => (v ? 0 : 1));
		const d2 = edtSquared(not, area.w, area.h);
		const inner = p.turbines.filter((t) => {
			const [c, r] = area.toWin(t.x, t.y);
			return Math.sqrt(d2[Math.floor(r) * area.w + Math.floor(c)]) * 25 >= 175;
		}).length;
		expect(p.turbines.length).toBeGreaterThan(18);
		expect(inner).toBeGreaterThan(5);
		expect(ev.economy!.surplus).toBeGreaterThanOrEqual(6.87);
	}, 30000);
});

describe('Mindestabstand zum Flächenrand', () => {
	it('Optimierer hält ihn ein, Bewertung meldet Verstöße', async () => {
		const sel = SH.kompakt_10km2;
		const wm = WindModel.forTest(area, sel, 7.8, 2.0, 200, ROSE);
		const s = { ...BASE, edgeMarginM: 300 };
		const p = await run(wm, s, 1500);
		expect(p.turbines.length).toBeGreaterThan(5);
		const { edtSquared } = await import('../core/edt');
		const d2 = edtSquared(sel.map((v) => (v ? 0 : 1)), area.w, area.h);
		for (const t of p.turbines) {
			const [c, r] = area.toWin(t.x, t.y);
			// Zellmitte bis Kante; der Punkt liegt irgendwo in der Zelle (± √½ Zelle)
			expect((Math.sqrt(d2[Math.floor(r) * area.w + Math.floor(c)]) - 0.5) * 25).toBeGreaterThanOrEqual(300);
		}
		for (const t of p.evaluation.turbines) expect(t.valid).toBe(true);
		// Anlage 100 m innerhalb der Kante: unzulässig
		const [x, y] = area.toXY(150 + 4.5, 200.5);
		const r = wm.evaluate([{ id: 'a', x, y, locked: true }], s).turbines[0];
		expect(r.reason).toBe('zu nah am Flächenrand');
		expect(wm.evaluate([{ id: 'a', x, y, locked: true }], { ...s, edgeMarginM: 0 }).turbines[0].valid).toBe(true);
	}, 30000);
});

describe('Mehrere Lösungen in einem Lauf', () => {
	it('liefert bis zu zwei deutlich andere Alternativen, schlechter oder gleich der besten', async () => {
		const wm = WindModel.forTest(area, SH.klein_5x20_150ha, 7.8, 2.0, 200, ROSE);
		let last: OptimizeProgress | null = null;
		await wm.optimize([], BASE, 2500, { aborted: () => false, tick: async () => {}, progress: (p) => (last = p) }, 'alles', 3);
		const p = last!;
		expect(p.done).toBe(true);
		const alts = p.alternatives!;
		expect(alts.length).toBeGreaterThanOrEqual(1);
		const sur = (e: OptimizeProgress['evaluation']) => e.economy!.surplus;
		for (const a of alts) {
			expect(sur(a.evaluation)).toBeLessThanOrEqual(sur(p.evaluation) + 1e-6);
			for (const t of a.evaluation.turbines) expect(t.valid).toBe(true);
			// deutlich anders: höchstens 60 % der Anlagen mit Gegenstück näher als 1 D
			const same = a.turbines.filter((t) => p.turbines.some((u) => Math.hypot(t.x - u.x, t.y - u.y) < 175)).length;
			expect(same / Math.max(a.turbines.length, p.turbines.length)).toBeLessThanOrEqual(0.6);
		}
	}, 30000);
});

describe('Frei setzen (Abstände nicht erzwungen)', () => {
	it('Bewertung nennt, welcher Abstand um wie viel unterschritten ist', () => {
		const a = bigArea();
		const W = a.w;
		a.data.quellen[208 * W + 120] |= 1; // Siedlungszelle 20 Zellen (500 m) westlich der Turbine
		const sel = SH.kompakt_10km2;
		const wm = WindModel.forTest(a, sel, 7.8, 2.0, 200, ROSE);
		const [x, y] = a.toXY(140.5, 208.5); // außerhalb (Fläche beginnt bei 150)
		const [x2, y2] = a.toXY(200.5, 208.5);
		const s = { ...BASE, enforceSpacing: false };
		const ev = wm.evaluate(
			[
				{ id: 'a', x, y, locked: true },
				{ id: 'b', x: x2, y: y2, locked: true },
				{ id: 'c', x: x2 + 200, y: y2, locked: true }
			],
			s
		);
		const da = ev.turbines[0].details!;
		// Tausender mit geschütztem Leerzeichen (de-AT)
		expect(da.map((d) => d.replace(/\s/g, ' '))).toContain('S: 500 m statt 1 200 m (700 m zu nah)');
		const dc = ev.turbines[2].details!;
		expect(dc.some((d) => /^Anlage 2: 200 m statt [\d\s]+ m \([\d\s]+ m zu nah\)$/.test(d))).toBe(true);
	});
	it('Optimierer lässt fixierte unzulässige Anlagen stehen und hält zu ihnen Abstand', async () => {
		const wm = WindModel.forTest(area, SH.kompakt_10km2, 7.8, 2.0, 200, ROSE);
		const [x, y] = area.toXY(140.5, 208.5); // außerhalb der Fläche
		const fixed = [{ id: 'f', x, y, locked: true }];
		let last: OptimizeProgress | null = null;
		await wm.optimize(fixed, BASE, 1000, { aborted: () => false, tick: async () => {}, progress: (p) => (last = p) });
		const p = last!;
		expect(p.turbines.find((t) => t.id === 'f')).toBeTruthy();
		const ev = p.evaluation.turbines;
		expect(ev.find((t) => t.id === 'f')!.valid).toBe(false);
		for (const t of ev) if (t.id !== 'f') expect(t.valid, t.details?.join('; ')).toBe(true);
	}, 30000);
});

describe('Muster setzen (Raster ohne Optimierung)', () => {
	it('Vorgabe aus der Abstandsregel: regelmäßig, alle zulässig, Ursprung so, dass viele passen', () => {
		const wm = WindModel.forTest(area, SH.kompakt_10km2, 7.8, 2.0, 200, ROSE);
		const r = wm.pattern([], BASE);
		expect(r.turbines.length).toBeGreaterThan(15);
		for (const t of r.evaluation.turbines) expect(t.valid, t.details?.join('; ')).toBe(true);
		const def = wm.patternDefaults(BASE);
		expect(r.along).toBeCloseTo(def.along, 6);
		expect(r.angle).toBeCloseTo(def.angle, 6);
		expect(r.offsets).toBe(100);
		// weiteres Raster: weniger Anlagen; Winkel frei wählbar
		const wide = wm.pattern([], { ...BASE, muster: { along: 8 * 172, across: 4 * 172, angle: 45, stagger: false } });
		expect(wide.turbines.length).toBeLessThan(r.turbines.length);
		expect(wide.angle).toBe(45);
		for (const t of wide.evaluation.turbines) expect(t.valid).toBe(true);
	});
	it('Randabstand und fixierte Anlagen gelten', () => {
		const wm = WindModel.forTest(area, SH.kompakt_10km2, 7.8, 2.0, 200, ROSE);
		const [x, y] = area.toXY(213, 213);
		const r = wm.pattern([{ id: 'f', x, y, locked: true }], { ...BASE, edgeMarginM: 300 });
		expect(r.turbines.some((t) => t.id === 'f')).toBe(true);
		for (const t of r.evaluation.turbines) expect(t.valid, t.details?.join('; ')).toBe(true);
	});
});
