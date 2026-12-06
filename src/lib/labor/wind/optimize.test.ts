import { describe, expect, it } from 'vitest';
import type { AreaModel } from '../core/model';
import { synthArea } from '../core/testarea';
import { bigArea, shapes, ROSE, BASE } from './testshapes';
import { WindModel, ECONOMY_PRESETS } from './windmodel';
import { TURBINE } from './turbine';
import { processRose, roseSpacingWeights, requiredDistance } from './spacing';
import type { OptimizeProgress, WindSettings } from './types';

/** Unregelmäßige Fläche: Schräge Kante, Einbuchtung und Loch. */
function synthSel(area: AreaModel): Uint8Array {
	const { w, h } = area;
	const m = new Uint8Array(w * h);
	for (let y = 40; y < 160; y++)
		for (let x = 40; x < 170; x++) {
			if (x + y > 290) continue; // schräge Kante
			if (x > 100 && x < 120 && y < 90) continue; // Einbuchtung
			if ((x - 70) ** 2 + (y - 120) ** 2 < 64) continue; // Loch
			m[y * w + x] = 1;
		}
	return m;
}

const settings = (over: Partial<WindSettings> = {}): WindSettings => ({
	wake: 'gauss',
	ti: 0.1,
	spacingAlong: 5,
	spacingAcross: 3,
	freeSpacing: false,
	minSpacingD: 2,
	windThreshold: 0,
	rotorInside: false,
	roseRotate: 0,
	roseSharpen: 1,
	terrainStrength: 0,
	blocked: [],
	search: [],
	objective: 'kostendeckung',
	economy: { minFlh: 2050, fixShare: 1.5, parkDistM: 1500 },
	seed: 7,
	...over
});

async function run(wm: WindModel, s: WindSettings, budget = 400): Promise<OptimizeProgress> {
	let last: OptimizeProgress | null = null;
	await wm.optimize([], s, budget, { aborted: () => false, tick: async () => {}, progress: (p) => (last = p) });
	return last!;
}

describe('Optimierer bleibt in der Fläche', () => {
	const rose = { freq: Array.from({ length: 36 }, (_, k) => (k >= 26 && k <= 30 ? 3 : 1) / 46), ratio: new Array(36).fill(1) };
	for (const rotorInside of [false, true]) {
		for (const freeSpacing of [false, true]) {
			it(`rotorInside=${rotorInside}, freeSpacing=${freeSpacing}`, async () => {
				const area = synthArea();
				const sel = synthSel(area);
				const wm = WindModel.forTest(area, sel, 7.8, 2.0, 200, rose);
				const s = settings({ rotorInside, freeSpacing });
				const p = await run(wm, s);
				expect(p.done).toBe(true);
				expect(p.turbines.length).toBeGreaterThan(2);
				const r = TURBINE.rotorM / 2 / area.meta.pixel_m;
				for (const t of p.turbines) {
					expect(wm.testSiteReason(t.x, t.y, s)).toBeNull();
					const [cx, cy] = area.toWin(t.x, t.y);
					expect(sel[Math.floor(cy) * area.w + Math.floor(cx)]).toBe(1);
					if (rotorInside) {
						// Rotorkreis überdeckt keine Zelle außerhalb (Zelle = Quadrat)
						for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++)
							for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
								const dx = Math.max(x - cx, 0, cx - (x + 1));
								const dy = Math.max(y - cy, 0, cy - (y + 1));
								if (dx * dx + dy * dy < r * r) expect(sel[y * area.w + x]).toBe(1);
							}
					}
				}
				for (const t of p.evaluation.turbines) expect(t.valid).toBe(true);
			});
		}
	}
	it('alle Varianten, „weiter suchen", Zwischenstände', async () => {
		const area = synthArea();
		const sel = synthSel(area);
		const [ox, oy] = area.toXY(100, 30);
		const wm = WindModel.forTest(area, sel, 7.8, 2.0, 200, rose, [[ox, oy]]);
		const P = (a: number, b: number) => area.toXY(a, b);
		let turbines: OptimizeProgress['turbines'] = [];
		for (let v = 0; v < 8; v++) {
			const s = settings({
				wake: v % 2 ? 'jensen' : 'gauss',
				freeSpacing: v > 3,
				rotorInside: v % 4 >= 2,
				windThreshold: 0.5,
				roseRotate: v * 30,
				blocked: v === 2 ? [[[P(60, 60), P(90, 60), P(90, 90), P(60, 90), P(60, 60)]]] : [],
				search: v === 3 ? [[[P(20, 20), P(120, 20), P(120, 120), P(20, 120), P(20, 20)]]] : [],
				objective: 'kostendeckung',
				economy: [ECONOMY_PRESETS.niedrig, ECONOMY_PRESETS.mittel, ECONOMY_PRESETS.hoch][v % 3],
				seed: v + 1
			});
			const all: OptimizeProgress[] = [];
			await wm.optimize(turbines, s, 300, { aborted: () => false, tick: async () => {}, progress: (p) => all.push(p) });
			for (const p of all)
				for (const t of p.turbines) {
					const [cx, cy] = area.toWin(t.x, t.y);
					expect(sel[Math.floor(cy) * area.w + Math.floor(cx)]).toBe(1);
					// Suchfläche gilt nur für den Optimierer, die Bewertung kennt sie nicht
					expect(wm.testSiteReason(t.x, t.y, s)).toBeNull();
				}
			turbines = all[all.length - 1].turbines;
		}
	}, 30000);
	it('Bewertung markiert Anlagen außerhalb als ungültig', () => {
		const area = synthArea();
		const sel = synthSel(area);
		const wm = WindModel.forTest(area, sel, 7.8, 2.0, 200, rose);
		const s = settings();
		const [x, y] = area.toXY(10.5, 10.5);
		const [xi, yi] = area.toXY(60.5, 60.5);
		const ev = wm.evaluate(
			[
				{ id: 'a', x, y, locked: false },
				{ id: 'b', x: xi, y: yi, locked: false }
			],
			s
		);
		expect(ev.turbines.find((t) => t.id === 'a')!.valid).toBe(false);
		expect(ev.turbines.find((t) => t.id === 'a')!.reason).toBe('außerhalb der gewählten Flächen');
		expect(ev.turbines.find((t) => t.id === 'b')!.valid).toBe(true);
	});
});

describe('Regeln: Rechteckabstand, Grenzertrag, Kostendeckung', () => {
	// Hauptwind aus Westen (270°): längs = Ost-West
	const rose = { freq: Array.from({ length: 36 }, (_, k) => (k === 27 ? 30 : 1) / 65), ratio: new Array(36).fill(1) };
	const Dm = TURBINE.rotorM;
	it('Ellipse (Option): schräg 4 D / 2,5 D reicht (Rechteck verbietet es), 3,5 D / 2 D ist zu nah', () => {
		const area = synthArea();
		const wm = WindModel.forTest(area, synthSel(area), 7.8, 2.0, 200, rose);
		const [x, y] = area.toXY(60.5, 70.5);
		const a = { id: 'a', x, y, locked: false };
		const at = (al: number, ac: number) => [a, { id: 'b', x: x + al * Dm, y: y + ac * Dm, locked: false }];
		const ok = (ts: ReturnType<typeof at>, s: WindSettings) => wm.evaluate(ts, s).turbines.every((t) => t.valid);
		const s = settings({ windThreshold: 0, spacingRule: 'ellipse' });
		expect(ok(at(4, 2.5), s)).toBe(true);
		expect(ok(at(4, 2.5), settings({ windThreshold: 0, spacingRule: 'rechteck' }))).toBe(false);
		expect(ok(at(3.5, 2), s)).toBe(false);
		// genau auf der Ellipse (45°) knapp außerhalb / innerhalb
		const c = Math.SQRT1_2;
		expect(ok(at(5.01 * c, 3.01 * c), s)).toBe(true);
		expect(ok(at(4.9 * c, 2.9 * c), s)).toBe(false);
	});
	it('Grenzertrag: Anlage mitten im Nachlauf liegt unter 90 %, frei stehend nicht', () => {
		const area = synthArea();
		const wm = WindModel.forTest(area, synthSel(area), 7.8, 2.0, 200, rose);
		const [x, y] = area.toXY(60.5, 70.5);
		const s = settings({ windThreshold: 0 });
		const a = { id: 'a', x, y, locked: false };
		const [m] = wm.marginalShares([{ id: 'b', x: x + 3 * Dm, y, locked: false }, a], s);
		expect(m).toBeLessThan(0.9);
		const [free] = wm.marginalShares([{ id: 'b', x: x + 20 * Dm, y: y + 20 * Dm, locked: false }, a], s);
		expect(free).toBeGreaterThan(0.9);
	});
	// Ertrag als Ziel gibt es nur noch intern. Erwartete Reihenfolge der Anzahl:
	// Ertrag (jede Anlage zählt) ≥ Überschuss (jede Anlage, die mehr bringt als sie
	// kostet) ≥ Kostendeckung als Quote (nur über dem Durchschnitt), und die Quote
	// selbst ist beim Quoten-Ziel am höchsten
	it('Ertrag ≥ Überschuss ≥ Quote (Anzahl), Quote am höchsten beim Quoten-Ziel', async () => {
		// mehrere kleine Flächen: dort unterscheiden sich die Ziele grundsätzlich
		const area = bigArea();
		const wm = WindModel.forTest(area, shapes(area).klein_5x20_150ha, 7.8, 2.0, 200, ROSE);
		const base = { ...BASE, windThreshold: 0 };
		const e = await run(wm, { ...base, objective: 'ertrag' }, 1500);
		const u = await run(wm, { ...base, costObjective: 'ueberschuss' }, 1500);
		const q = await run(wm, { ...base, costObjective: 'quote' }, 1500);
		const cov = (p: OptimizeProgress) => wm.evaluate(p.turbines, { ...base }).economy!;
		expect(e.turbines.length).toBeGreaterThanOrEqual(u.turbines.length);
		expect(u.turbines.length).toBeGreaterThan(q.turbines.length);
		expect(cov(q).coverage).toBeGreaterThan(cov(u).coverage - 0.02);
		expect(cov(u).surplus).toBeGreaterThan(cov(q).surplus);
	}, 30000);
	it('keine feste Regel: Wegfall keiner einzelnen Anlage erhöht den Überschuss', async () => {
		const area = synthArea();
		const wm = WindModel.forTest(area, synthSel(area), 7.8, 2.0, 200, rose);
		const s = settings({ windThreshold: 0, objective: 'kostendeckung', economy: ECONOMY_PRESETS.mittel });
		const p = await run(wm, s, 600);
		const sur = (ts: typeof p.turbines) => wm.evaluate(ts, s).economy!.surplus;
		const all = sur(p.turbines);
		for (const t of p.turbines) expect(sur(p.turbines.filter((u) => u !== t))).toBeLessThanOrEqual(all + 1e-6);
	}, 60000);
});

describe('Windkarte', () => {
	it('Bild deckt das Windfenster, Wert unter der Maus wie die Zelle', () => {
		const area = synthArea();
		const wm = WindModel.forTest(area, synthSel(area), 7.8, 2.0, 200);
		const ms = wm.windLayer('ms');
		expect(ms.pieces.length).toBe(1);
		expect(ms.pieces[0].rgba.length).toBe(ms.pieces[0].width * ms.pieces[0].height * 4);
		const at = wm.windAt(...area.toXY(100, 100))!;
		expect(at.ws).toBeCloseTo(7.8 * 0.886227, 2);
		expect(Math.round(at.flh)).toBe(3259);
		expect(wm.windAt(0, 0)).toBeNull();
	});
});

describe('Verfahren und Schritte', () => {
	const rose = { freq: Array.from({ length: 36 }, (_, k) => (k >= 25 && k <= 29 ? 3 : 1) / 46), ratio: new Array(36).fill(1) };
	const s0 = settings({ windThreshold: 0, objective: 'kostendeckung', economy: ECONOMY_PRESETS.mittel });
	async function go(wm: WindModel, s: WindSettings, step: 'alles' | 'start' | 'abkuehlen' = 'alles', start: OptimizeProgress['turbines'] = [], budget = 500) {
		const all: OptimizeProgress[] = [];
		await wm.optimize(start, s, budget, { aborted: () => false, tick: async () => {}, progress: (p) => all.push(p) }, step);
		return all;
	}
	for (const method of ['zufall', 'gierig', 'starts', 'starts_abkuehlen'] as const) {
		it(`${method}: gültige Anordnung, Protokollzeile`, async () => {
			const area = synthArea();
			const sel = synthSel(area);
			const wm = WindModel.forTest(area, sel, 7.8, 2.0, 200, rose);
			const s = { ...s0, method };
			const all = await go(wm, s);
			const last = all[all.length - 1];
			expect(last.done).toBe(true);
			expect(last.turbines.length).toBeGreaterThan(0);
			for (const t of last.evaluation.turbines) expect(t.valid).toBe(true);
			const logs = all.map((p) => p.log).filter(Boolean) as string[];
			expect(logs.length).toBe(method === 'starts_abkuehlen' ? 2 : 1);
			expect(logs[logs.length - 1]).toMatch(/Anlagen? · Kostendeckung \d,\d\d · Überschuss −?-?\d+,\d Anlagen · \d+,\d MW\/km²/);
		});
	}
	it('Abkühlen ist mindestens so gut wie die Starts allein (gleicher Startwert)', async () => {
		const area = synthArea();
		const wm = WindModel.forTest(area, synthSel(area), 7.8, 2.0, 200, rose);
		const cov = (p: OptimizeProgress) => p.evaluation.economy!.coverage;
		// Startbelegung, dann von dort aus abkühlen: Ergebnis ≥ Startbelegung
		const a = await go(wm, { ...s0, method: 'starts' }, 'start');
		const sa = a[a.length - 1];
		const b = await go(wm, { ...s0, method: 'starts_abkuehlen' }, 'abkuehlen', sa.turbines);
		const sb = b[b.length - 1];
		expect(cov(sb)).toBeGreaterThanOrEqual(cov(sa) - 1e-6);
		expect(b.some((p) => p.log?.startsWith('Abkühlen'))).toBe(true);
	});
});

describe('Abstandsform Windrose', () => {
	const Dmin = 2, Dmax = 5;
	it('Dmax in der stärksten Achse, überall ≥ Dmin, achsensymmetrisch', () => {
		const freq = Array.from({ length: 36 }, (_, k) => (k === 27 ? 10 : k === 9 ? 2 : 1));
		const ratio = new Array(36).fill(1);
		const r = processRose(freq, ratio, 0, 1);
		const w = roseSpacingWeights(r.freq, r.ratio);
		expect(requiredDistance(w, 270, Dmin, Dmax)).toBeCloseTo(Dmax, 9);
		expect(requiredDistance(w, 90, Dmin, Dmax)).toBeCloseTo(Dmax, 9);
		for (let d = 0; d < 360; d += 7) {
			const x = requiredDistance(w, d, Dmin, Dmax);
			expect(x).toBeGreaterThanOrEqual(Dmin - 1e-12);
			expect(x).toBeLessThanOrEqual(Dmax + 1e-12);
			expect(x).toBeCloseTo(requiredDistance(w, d + 180, Dmin, Dmax), 9);
		}
		// quer zum Hauptwind deutlich kürzer
		expect(requiredDistance(w, 0, Dmin, Dmax)).toBeLessThan(3.5);
	});
	it('gleichmäßige Rose: Kreis mit Radius Dmax', () => {
		const w = roseSpacingWeights(new Array(36).fill(1 / 36), new Array(36).fill(1));
		for (let d = 0; d < 360; d += 13) expect(requiredDistance(w, d, Dmin, Dmax)).toBeCloseTo(Dmax, 9);
	});
	it('Bewertung: Paar in Hauptwindrichtung braucht Dmax, quer nur wenig mehr als Dmin', () => {
		const rose = { freq: Array.from({ length: 36 }, (_, k) => (k === 27 ? 30 : 1) / 65), ratio: new Array(36).fill(1) };
		const area = synthArea();
		const wm = WindModel.forTest(area, synthSel(area), 7.8, 2.0, 200, rose);
		const Dm = TURBINE.rotorM;
		const [x, y] = area.toXY(60.5, 70.5);
		const s = settings({ windThreshold: 0, spacingAlong: Dmax, spacingAcross: Dmin });
		const ok = (dx: number, dy: number) =>
			wm.evaluate([{ id: 'a', x, y, locked: false }, { id: 'b', x: x + dx * Dm, y: y + dy * Dm, locked: false }], s).turbines.every((t) => t.valid);
		expect(ok(4.9, 0)).toBe(false);
		expect(ok(5.01, 0)).toBe(true);
		expect(ok(0, 2.6)).toBe(true);
		expect(ok(0, 1.9)).toBe(false);
	});
});

describe('Bestandsanlagen ignorieren', () => {
	it('ganz oder einzeln: weder Abstand noch Nachlauf', async () => {
		const { existingKey } = await import('./types');
		const rose = { freq: Array.from({ length: 36 }, (_, k) => (k === 27 ? 30 : 1) / 65), ratio: new Array(36).fill(1) };
		const area = synthArea();
		const Dm = TURBINE.rotorM;
		const [x, y] = area.toXY(60.5, 70.5);
		const ex: [number, number] = [x - 3 * Dm, y]; // 3 D stromauf (Westen)
		const wm = WindModel.forTest(area, synthSel(area), 7.8, 2.0, 200, rose, [ex]);
		const t = [{ id: 'a', x, y, locked: false }];
		const base = settings({ windThreshold: 0 });
		const on = wm.evaluate(t, base).turbines[0];
		expect(on.valid).toBe(false);
		expect(on.reason).toBe('zu nah an einer Bestandsanlage');
		expect(on.lossPct).toBeGreaterThan(5);
		for (const s of [settings({ windThreshold: 0, existingMode: 'keine' }), settings({ windThreshold: 0, ignoredExisting: [existingKey(ex[0], ex[1])] })]) {
			const r = wm.evaluate(t, s).turbines[0];
			expect(r.valid).toBe(true);
			expect(r.lossPct).toBeLessThan(0.01);
		}
	});
});
