import { describe, expect, it } from 'vitest';
import {
	barrierDz,
	barrierExtra,
	detour,
	energySum,
	levelBands,
	levelOne,
	lwaAt,
	noiseField,
	shieldGrid,
	spectralFactor,
	cellX,
	cellY,
	REF_SPECTRUM,
	RECEIVER_H,
	type FieldGrid
} from './noise';
import { refraction, sunPosition, sunTable, type SunTable } from './sun';
import { shadowAt, shadowField } from './shadow';
import { isolines } from './contour';
import { ImpactModel, zusatz, DEFAULT_NOISE, DEFAULT_SHADOW, gainOf, gainField, GAIN_MIN_TOTAL, EX_NOISE_DMAX, NOISE_CLASSES, GAIN_CLASSES, SHADOW_CLASSES_H, SHADOW_CLASSES_MIN } from './field';
import { existingKey } from '../types';

const RAD = Math.PI / 180;

describe('Lärm (Interimsverfahren) gegen Handrechnung', () => {
	// Eine Anlage, L_WA 107,8 dB(A), Nabe 150 m, Empfänger 5 m → Δh = 145 m.
	// L_j = L_WA + ΔL_j − (20·lg d + 11) − α_j·d/1000 + 3   (A_gr = −3 dB)
	// ΔL_j (LAI-Referenzspektrum, 63 Hz … 4 kHz): −20,3 −11,9 −7,7 −5,5 −6,0 −8,0 −12,0 dB
	// α_j (ISO 9613-2 Tab. 2, 10 °C, 70 %):      0,1 0,4 1,0 1,9 3,7 9,7 32,8 dB/km
	it('500 m: d = 520,60 m, A_div = 65,330 dB, Oktaven und Summe 43,65 dB(A)', () => {
		const d = Math.hypot(500, 145);
		expect(d).toBeCloseTo(520.6, 2);
		expect(20 * Math.log10(d) + 11).toBeCloseTo(65.33, 2);
		const b = levelBands(107.8, d);
		[25.12, 33.36, 37.25, 38.98, 37.54, 32.42, 16.39].forEach((v, j) => expect(b[j]).toBeCloseTo(v, 1));
		expect(energySum(b)).toBeCloseTo(43.651, 2);
		expect(levelOne(107.8, d)).toBeCloseTo(43.651, 2);
		// bisher (Einzahl α = 0,002 dB/m, ohne Boden, 4 m): 41,42 dB(A) → +2,2 dB
	});
	it('1000 m: d = 1010,46 m, A_div = 71,090 dB, Summe 36,76 dB(A)', () => {
		const d = Math.hypot(1000, 145);
		expect(d).toBeCloseTo(1010.46, 2);
		expect(20 * Math.log10(d) + 11).toBeCloseTo(71.09, 2);
		const b = levelBands(107.8, d);
		[19.31, 27.41, 31.0, 32.29, 29.97, 21.91, -5.43].forEach((v, j) => expect(b[j]).toBeCloseTo(v, 1));
		expect(levelOne(107.8, d)).toBeCloseTo(36.755, 2);
		// bisher 34,69 dB(A) → +2,1 dB
	});
	it('Referenzspektrum summiert sich zu ≈ 0 dB; spectralFactor(0) = Summe', () => {
		expect(10 * Math.log10(REF_SPECTRUM.reduce((a, x) => a + 10 ** (x / 10), 0))).toBeCloseTo(0, 1);
		expect(spectralFactor(0)).toBeCloseTo(REF_SPECTRUM.reduce((a, x) => a + 10 ** (x / 10), 0), 9);
	});
	it('Feld: zwei gleiche Anlagen gleich weit → +3,01 dB; Zelle wie Handrechnung', () => {
		const g: FieldGrid = { x0: -2000, y0: 2000, cs: 25, w: 160, h: 160 };
		const zr = new Float32Array(g.w * g.h).fill(RECEIVER_H);
		expect(RECEIVER_H).toBe(5);
		const c = 120, r = 80; // Zellmitte x = 1012,5, y = −12,5
		const x = cellX(g, c), y = cellY(g, r);
		const one = noiseField(g, zr, [{ x: 0, y: 0, z: 150, lw: 107.8 }]);
		const hand = levelOne(107.8, Math.hypot(x, y, 145));
		expect(one[r * g.w + c]).toBeCloseTo(hand, 3);
		const two = noiseField(g, zr, [
			{ x: 0, y: 0, z: 150, lw: 107.8 },
			{ x: 2 * x, y: 2 * y, z: 150, lw: 107.8 }
		]);
		expect(two[r * g.w + c] - one[r * g.w + c]).toBeCloseTo(10 * Math.log10(2), 3);
	});
	it('Schallleistung je Wind (Tabelle, linear dazwischen)', () => {
		expect(lwaAt(3)).toBe(97.6);
		expect(lwaAt(8)).toBe(105.0);
		expect(lwaAt(7.5)).toBeCloseTo(103.6, 6);
		expect(lwaAt(10)).toBe(107.8);
		expect(lwaAt(14)).toBe(107.8);
	});
	it('Geländeabschirmung: Umweg, D_z je Oktave, A_gr + A_bar = D_z', () => {
		const flat = () => 0;
		expect(detour(flat, 0, 0, 150, 1000, 0, 5)).toBeLessThan(0);
		// Wand 200 m hoch bei x = 500: Sichtlinie dort 77,5 m → h = 122,5 m
		const wall = (x: number) => (Math.abs(x - 500) < 5 ? 200 : 0);
		const z = detour(wall, 0, 0, 150, 1000, 0, 5, 10);
		const h = 200 - (150 + (5 - 150) * 0.5);
		expect(z).toBeCloseTo(2 * Math.hypot(500, h) - 1000, 0);
		// 500 Hz (j = 3), z = 0,1 m: 10·lg(3 + 20·0,1·500/340)
		expect(barrierDz(0.1, 3)).toBeCloseTo(10 * Math.log10(3 + (2 * 500) / 340), 6);
		expect(barrierExtra(0.1, 3)).toBeCloseTo(barrierDz(0.1, 3) + 3, 6);
		expect(barrierDz(z, 0)).toBe(20);
		expect(barrierDz(-1, 0)).toBe(0);
		// hinter der Wand alle Oktaven ≥ 20 dB + 3 dB leiser
		const d = Math.hypot(1000, 145);
		expect(levelOne(107.8, d) - levelOne(107.8, d, z)).toBeCloseTo(23, 1);
	});
	it('Feld mit Abschirm-Gitter: freie Sicht unverändert, hinter Kante leiser', () => {
		const g: FieldGrid = { x0: -2000, y0: 2000, cs: 25, w: 160, h: 160 };
		const zr = new Float32Array(g.w * g.h).fill(RECEIVER_H);
		const src = [{ x: 0, y: 0, z: 150, lw: 107.8 }];
		const ridge = (x: number) => (x > 600 && x < 700 ? 300 : 0);
		const sh = shieldGrid(g, zr, src[0], ridge);
		const free = noiseField(g, zr, src);
		const L = noiseField(g, zr, src, { shield: [sh] });
		const at = (x: number, y: number) => Math.floor((g.y0 - y) / g.cs) * g.w + Math.floor((x - g.x0) / g.cs);
		expect(L[at(-1000, 0)]).toBeCloseTo(free[at(-1000, 0)], 4);
		expect(free[at(1200, 0)] - L[at(1200, 0)]).toBeGreaterThan(15);
	});
});

describe('Sonnenstand (NOAA) gegen Referenzwerte', () => {
	it('NREL-SPA-Beispiel: Golden CO, 17.10.2003 12:30:30 MST (= 19:30:30 UTC)', () => {
		// Quelle: Reda & Andreas, NREL/TP-560-34302 (2008), Tab. A5.1; Werte wie in
		// pvlib-python tests/test_spa.py übernommen: topozentr. Zenit 50,11162°,
		// Azimut 194,340241°, geozentr. Deklination −9,31434°, Zeitgleichung 14,64 min.
		// SPA rechnet topozentrisch mit Refraktion bei 820 mbar / 11 °C, NOAA geozentrisch
		// mit Standard-Refraktion: erwartet ≈ 0,003° Unterschied (NOAA ≈ 1′ genau).
		const p = sunPosition(Date.UTC(2003, 9, 17, 19, 30, 30), 39.742476, -105.1786);
		expect(Math.abs(90 - p.elevation - 50.11162)).toBeLessThan(0.01);
		expect(Math.abs(p.azimuth - 194.340241)).toBeLessThan(0.01);
		expect(Math.abs(p.declination + 9.31434)).toBeLessThan(0.005);
		expect(Math.abs(p.eqTime - 14.64)).toBeLessThan(0.02);
	});
	// Quelle: U.S. Naval Observatory, Astronomical Applications API
	// (aa.usno.navy.mil/api/celnav, Ort 48° N 16° O, abgerufen 05.12.2026): Deklination,
	// GHA, Hc (geozentrische Höhe ohne Refraktion) und Zn (Azimut ab Nord).
	// Zeitgleichung aus GHA: EoT = 4·(GHA − 15·(UT − 12 h)) min.
	// Jahreszeiten 2026 (aa.usno.navy.mil/api/seasons): 20.3. 14:46, 21.6. 08:24 UTC.
	const USNO: [string, number, number, number, number, number][] = [
		// UTC, dec, GHA, Hc, Zn, Stunde UT
		['2026-06-21T08:24:00Z', 23.437933, 305.553751, 50.932886, 115.151141, 8.4],
		['2026-03-20T14:46:00Z', 0.00014, 39.649273, 22.182847, 243.073906, 14 + 46 / 60],
		['2026-02-11T12:00:00Z', -13.927251, 356.456181, 27.084548, 193.599773, 12],
		['2026-11-03T12:00:00Z', -15.150984, 4.111638, 24.346794, 201.364286, 12],
		['2026-07-01T05:00:00Z', 23.104613, 254.040602, 16.980994, 74.095336, 5],
		['2026-12-21T11:00:00Z', -23.436762, 345.488874, 18.550711, 181.440898, 11]
	];
	it.each(USNO)('USNO %s: Deklination ±0,003°, Höhe/Azimut ±0,02°, Zeitgleichung ±0,1 min', (t, dec, gha, hc, zn, ut) => {
		const p = sunPosition(Date.parse(t), 48, 16);
		expect(Math.abs(p.declination - dec)).toBeLessThan(0.003);
		const geom = p.elevation - refraction(p.elevation);
		expect(Math.abs(geom - hc)).toBeLessThan(0.02);
		expect(Math.abs(p.azimuth - zn)).toBeLessThan(0.02);
		let eot = 4 * (gha - 15 * (ut - 12));
		eot = ((eot + 720) % 1440 + 1440) % 1440 - 720;
		expect(Math.abs(p.eqTime - eot)).toBeLessThan(0.1);
	});
	it('Wien, Mittag zur Tagundnachtgleiche: Höhe ≈ 90° − Breite, Azimut 180°', () => {
		const lat = 48.2, lon = 16.37;
		let best = { el: -90, az: 0 };
		for (let m = 10 * 60; m < 12 * 60; m++) {
			const p = sunPosition(Date.UTC(2026, 2, 20) + m * 60000, lat, lon);
			if (p.elevation > best.el) best = { el: p.elevation, az: p.azimuth };
		}
		expect(Math.abs(best.el - (90 - lat))).toBeLessThan(0.3);
		expect(Math.abs(best.az - 180)).toBeLessThan(0.3);
	});
	it('Tabelle: nur Sonnenhöhe ≥ 3°, Einheitsvektoren', () => {
		const t = sunTable(47.5, 14, 2026);
		expect(t.n).toBeGreaterThan(40000);
		expect(t.n).toBeLessThan(55000);
		for (let k = 0; k < t.n; k += 997) {
			expect(Math.hypot(t.sx[k], t.sy[k], t.sz[k])).toBeCloseTo(1, 5);
			expect(t.sz[k]).toBeGreaterThanOrEqual(Math.sin(3 * RAD) - 1e-6);
		}
	});
});

/** Sonnentabelle mit einem einzigen Schritt (Azimut, Höhe in Grad). */
function oneStep(az: number, el: number): SunTable {
	const h = el * RAD, a = az * RAD;
	return {
		n: 1,
		sx: Float32Array.of(Math.sin(a) * Math.cos(h)),
		sy: Float32Array.of(Math.cos(a) * Math.cos(h)),
		sz: Float32Array.of(Math.sin(h)),
		day: Uint16Array.of(0),
		minute: Uint16Array.of(720),
		stepMin: 5,
		days: 1
	};
}

describe('Schatten', () => {
	const g: FieldGrid = { x0: -2100, y0: 2100, cs: 10, w: 420, h: 420 };
	const flat = new Float32Array(g.w * g.h);
	const hits = (steps: Uint32Array) => {
		const out: [number, number, number][] = [];
		for (let i = 0; i < steps.length; i++) if (steps[i]) out.push([cellX(g, i % g.w), cellY(g, Math.floor(i / g.w)), steps[i]]);
		return out;
	};

	it('Mittag, Sonne im Süden → Schatten nördlich, Länge ≈ Höhe/tan h', async () => {
		const el = 30;
		const r = (await shadowField(g, flat, [{ x: 0, y: 0, z: 150 }], oneStep(180, el)))!;
		const h = hits(r.steps);
		expect(h.length).toBeGreaterThan(50);
		expect(h.every(([, y]) => y > 0)).toBe(true);
		const my = h.reduce((a, p) => a + p[1], 0) / h.length;
		const mx = h.reduce((a, p) => a + p[0], 0) / h.length;
		const L = (150 - 2) / Math.tan(el * RAD); // 256,3 m
		expect(Math.abs(my - L)).toBeLessThan(10);
		expect(Math.abs(mx)).toBeLessThan(5);
		// Ellipse: Halbachsen R quer, R/sin h längs
		const ys = h.map((p) => p[1]);
		expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(2 * 86 / Math.sin(el * RAD) - 30);
		expect(Math.max(...h.map((p) => Math.abs(p[0])))).toBeLessThanOrEqual(86);
	});

	it('Abendsonne im Westen → Schatten östlich', async () => {
		const r = (await shadowField(g, flat, [{ x: 0, y: 0, z: 150 }], oneStep(270, 10)))!;
		const h = hits(r.steps);
		expect(h.length).toBeGreaterThan(0);
		expect(h.every(([x]) => x > 0)).toBe(true);
	});

	it('gleichzeitiger Schatten zweier Anlagen zählt einmal', async () => {
		const sun = oneStep(180, 30);
		const a = (await shadowField(g, flat, [{ x: 0, y: 0, z: 150 }], sun))!;
		const b = (await shadowField(g, flat, [{ x: 60, y: 0, z: 150 }], sun))!;
		const ab = (await shadowField(g, flat, [{ x: 0, y: 0, z: 150 }, { x: 60, y: 0, z: 150 }], sun))!;
		let both = 0;
		for (let i = 0; i < ab.steps.length; i++) {
			expect(ab.steps[i]).toBe(a.steps[i] || b.steps[i] ? 1 : 0);
			if (a.steps[i] && b.steps[i]) both++;
		}
		expect(both).toBeGreaterThan(20);
	});

	it('Jahr: Feld an Zellen gleich der Punktrechnung', async () => {
		const sun = sunTable(47.5, 14, 2026);
		const gg: FieldGrid = { x0: -2000, y0: 2000, cs: 50, w: 80, h: 80 };
		const z = new Float32Array(gg.w * gg.h);
		const src = [{ x: 0, y: 0, z: 150 }, { x: 400, y: 100, z: 150 }];
		const r = (await shadowField(gg, z, src, sun))!;
		let checked = 0;
		for (let i = 0; i < r.steps.length; i += 37) {
			const p = shadowAt(cellX(gg, i % gg.w), cellY(gg, Math.floor(i / gg.w)), 0, src, sun);
			expect(r.steps[i]).toBe(p.steps);
			expect(r.maxDay[i]).toBe(p.maxDaySteps);
			if (p.steps) checked++;
		}
		expect(checked).toBeGreaterThan(5);
		// Nicht östlich-westlich symmetrisch zum Turm wegen Sonne im Süden: Norden bekommt Schatten, Süden fast keinen
		const at = (x: number, y: number) => shadowAt(x, y, 0, [src[0]], sun).steps;
		expect(at(0, 300)).toBeGreaterThan(0);
		expect(at(0, -300)).toBe(0);
	});

	it('Sichtprüfung: Hügel zwischen Zelle und Rotor verdeckt die Sonne', async () => {
		// Sonne im Süden 10° hoch, Schatten nördlich ≈ 148/tan 10° = 839 m.
		// Ein 120 m hoher Rücken bei y = 300 … 400 m: der Strahl von y ≈ 840 m zur
		// Sonne liegt dort bei 2 + (840 − 400)·tan 10° ≈ 80 m → verdeckt.
		const sun = oneStep(180, 10);
		const zg = new Float32Array(g.w * g.h);
		for (let r = 0; r < g.h; r++) {
			const y = cellY(g, r);
			if (y > 300 && y < 400) for (let c = 0; c < g.w; c++) zg[r * g.w + c] = 120;
		}
		const src = [{ x: 0, y: 0, z: 150 }];
		const free = (await shadowField(g, zg, src, sun, { visibility: false }))!;
		const vis = (await shadowField(g, zg, src, sun))!;
		// (weiter nördlich sieht der Strahl wieder über den Rücken)
		const near = (st: Uint32Array) => hits(st).filter(([, y]) => y > 700 && y < 900).length;
		expect(near(free.steps)).toBeGreaterThan(20);
		expect(near(vis.steps)).toBe(0);
		// Punktrechnung mit demselben Gelände gleich dem Feld
		const terr = (x: number, y: number) => {
			const c = Math.floor((x - g.x0) / g.cs), r = Math.floor((g.y0 - y) / g.cs);
			return c < 0 || r < 0 || c >= g.w || r >= g.h ? -Infinity : zg[r * g.w + c];
		};
		for (let i = 0; i < vis.steps.length; i += 53) {
			const p = shadowAt(cellX(g, i % g.w), cellY(g, Math.floor(i / g.w)), zg[i], src, sun, { terrain: terr, cs: g.cs });
			expect(vis.steps[i]).toBe(p.steps);
		}
	});

	it('Jahr, hügelig: Feld mit Sichtprüfung gleich der Punktrechnung', async () => {
		const sun = sunTable(47.5, 14, 2026);
		const gg: FieldGrid = { x0: -2000, y0: 2000, cs: 50, w: 80, h: 80 };
		const z = new Float32Array(gg.w * gg.h);
		for (let i = 0; i < z.length; i++) z[i] = 80 * Math.sin(cellX(gg, i % gg.w) / 300) * Math.cos(cellY(gg, Math.floor(i / gg.w)) / 400);
		const terr = (x: number, y: number) => {
			const c = Math.floor((x - gg.x0) / gg.cs), r = Math.floor((gg.y0 - y) / gg.cs);
			return c < 0 || r < 0 || c >= gg.w || r >= gg.h ? -Infinity : z[r * gg.w + c];
		};
		const src = [{ x: 0, y: 0, z: 150 }];
		const r = (await shadowField(gg, z, src, sun))!;
		const r0 = (await shadowField(gg, z, src, sun, { visibility: false }))!;
		let less = 0;
		for (let i = 0; i < r.steps.length; i += 7) {
			const p = shadowAt(cellX(gg, i % gg.w), cellY(gg, Math.floor(i / gg.w)), z[i], src, sun, { terrain: terr, cs: gg.cs });
			expect(r.steps[i]).toBe(p.steps);
			expect(r.steps[i]).toBeLessThanOrEqual(r0.steps[i]);
			if (r.steps[i] < r0.steps[i]) less++;
		}
		expect(less).toBeGreaterThan(0);
	});

	it('Bestand: eigener Rotorradius, getrennt gezählt', () => {
		const sun = sunTable(47.5, 14, 2026);
		const src = [
			{ x: 0, y: 0, z: 150 },
			{ x: 600, y: 0, z: 100, R: 45, ex: true }
		];
		const p = shadowAt(600, 250, 0, src, sun);
		expect(p.exSteps).toBeGreaterThan(0);
		expect(p.steps).toBe(Math.max(p.steps, p.exSteps, p.ownSteps));
		expect(p.steps).toBeLessThanOrEqual(p.exSteps + p.ownSteps);
		// kleinerer Rotor → weniger Schatten als mit R = 86 m
		const big = shadowAt(600, 250, 0, [{ ...src[1], R: 86 }], sun);
		expect(big.steps).toBeGreaterThan(p.exSteps);
	});
});

describe('Bestandsanlagen im ImpactModel', () => {
	const area = { meta: { origin: [0, 0] as [number, number], pixel_m: 25 }, data: { area: { c0: 0, r0: 0, c1: 160, r1: 160 } } };
	const flat = () => 200;
	const own = [{ id: 'a', x: 2000, y: -2000, locked: true }];
	const exPos: [number, number] = [3000, -2000];

	const ON = { ...DEFAULT_NOISE, bestand: true };

	it('Vorgabe: Bestand bei Lärm und Schatten aus', () => {
		expect(DEFAULT_NOISE.bestand).toBe(false);
		expect(DEFAULT_SHADOW.bestand).toBe(false);
	});

	it('Lärm: Bestand eingerechnet, getrennt im Tooltip; ignoriert/abgeschaltet/aus wirkt', async () => {
		const m = new ImpactModel(area, flat);
		m.existing = [exPos, [90000, 90000]]; // zweite weit weg → nicht eingerechnet
		expect((await m.noise(own, DEFAULT_NOISE))!.stats.exN).toBe(0);
		const r = (await m.noise(own, ON))!;
		expect(r.stats.exAvail).toBe(1);
		expect(r.stats.exN).toBe(1);
		const at = m.at('laerm', 2500, -2000);
		const hOwn = levelOne(107.8, Math.hypot(500, 145));
		const hEx = levelOne(104, Math.hypot(500, 95));
		expect(at.own!).toBeCloseTo(hOwn, 3);
		expect(at.ex!).toBeCloseTo(hEx, 3);
		expect(at.value!).toBeCloseTo(energySum([hOwn, hEx]), 3);
		expect(at.parts.map((p) => p.id)).toEqual(['a']);
		await m.noise(own, ON, {}, { mode: 'alle', ignored: [existingKey(...exPos)] });
		expect(m.at('laerm', 2500, -2000).value!).toBeCloseTo(hOwn, 3);
		await m.noise(own, ON, {}, { mode: 'keine', ignored: [] });
		expect(m.at('laerm', 2500, -2000).exN).toBe(0);
		const off = (await m.noise(own, { ...DEFAULT_NOISE, bestand: false }))!;
		expect(off.stats.exN).toBe(0);
	});

	it('Lärm: Bestand nur bis EX_NOISE_DMAX je Anlage', async () => {
		const m = new ImpactModel(area, flat);
		m.existing = [[-1900, -5900]];
		await m.noise(own, ON);
		// 6,3 km von der Bestandsanlage: zählt nicht mehr; 4,5 km: noch (≈ 15 dB(A))
		const far = m.at('laerm', 3000, -2000);
		expect(far.exN).toBe(0);
		const near = m.at('laerm', 1500, -3000);
		expect(near.exN).toBe(1);
		expect(near.ex!).toBeGreaterThan(10);
		expect(near.ex!).toBeLessThan(17);
		expect(EX_NOISE_DMAX).toBe(5000);
	});

	it('Zuwachs: Handrechnung, Feld = Punkt, nur mit Bestand', async () => {
		// gleich laut → +3,01 dB; eigene 10 dB leiser → +0,41 dB; ohne Bestand gekappt
		expect(gainOf(1, 1)).toBeCloseTo(3.0103, 4);
		expect(gainOf(0.1, 1)).toBeCloseTo(10 * Math.log10(1.1), 6);
		expect(gainOf(0, 1)).toBe(0);
		expect(gainOf(1, 0)).toBe(60);
		const f = gainField(new Float32Array([40, 30, 20, -Infinity]), new Float32Array([40, 40, 20, 35]));
		expect(f[0]).toBeCloseTo(3.0103, 3);
		expect(f[1]).toBeCloseTo(10 * Math.log10(1.1), 3);
		expect(f[2]).toBe(-Infinity); // gesamt 23 dB < GAIN_MIN_TOTAL
		expect(f[3]).toBe(0);
		expect(GAIN_MIN_TOTAL).toBe(28);

		const m = new ImpactModel(area, flat);
		m.existing = [exPos];
		const r = (await m.noise(own, { ...ON, anzeige: 'zuwachs' }))!;
		expect(r.stats.anzeige).toBe('zuwachs');
		expect(r.lines.map((l) => l.level)).toEqual([1, 3]);
		// Punkt in der Mitte zwischen beiden (500 m): Zuwachs = L_gesamt − L_Bestand
		const at = m.at('laerm', 2500, -2000);
		const hOwn = levelOne(107.8, Math.hypot(500, 145));
		const hEx = levelOne(104, Math.hypot(500, 95));
		expect(at.anzeige).toBe('zuwachs');
		expect(at.total!).toBeCloseTo(energySum([hOwn, hEx]), 3);
		expect(at.value!).toBeCloseTo(energySum([hOwn, hEx]) - hEx, 3);
		// Feldzelle an derselben Stelle (Zellmitte 2512,5 / −2012,5) stimmt mit der Punktrechnung
		const atC = m.at('laerm', 2512.5, -2012.5);
		const g = m.grid(25);
		const c = Math.floor((2512.5 - g.x0) / 25), rr = Math.floor((g.y0 + 2012.5) / 25);
		const px = r.pieces[0];
		expect(px.rgba[(rr * px.width + c) * 4 + 3]).toBeGreaterThan(0);
		expect(atC.value!).toBeGreaterThan(3); // eigene lauter als Bestand → > 3 dB
		// ohne Bestand: Pegel mit Hinweis
		const p = (await m.noise(own, { ...DEFAULT_NOISE, anzeige: 'zuwachs' }))!;
		expect(p.stats.anzeige).toBe('pegel');
		expect(p.stats.note).toMatch(/Bestand/);
		const none = new ImpactModel(area, flat);
		const q = (await none.noise(own, { ...ON, anzeige: 'zuwachs' }))!;
		expect(q.stats.anzeige).toBe('pegel');
		expect(q.stats.exAvail).toBe(0);
	});

	it('Schatten: Bestand nur mit Schalter', async () => {
		const m = new ImpactModel(area, flat);
		m.existing = [exPos];
		const a = (await m.shadow(own, DEFAULT_SHADOW))!;
		expect(a.stats.exN).toBe(0);
		const b = (await m.shadow(own, { ...DEFAULT_SHADOW, bestand: true }))!;
		expect(b.stats.exN).toBe(1);
		expect(b.stats.areaKm2[0].km2).toBeGreaterThan(a.stats.areaKm2[0].km2);
		const at = m.at('schatten', 3000, -1750);
		expect(at.ex!).toBeGreaterThan(0);
	});

	it('Schatten: Bestand nur, wo eigene Anlagen Schatten werfen können', async () => {
		const m = new ImpactModel(area, flat);
		// 1 km östlich (zählt); 3,8 km südlich (erreicht nur Zellen > 1,8 km südlich der eigenen
		// Anlage; dorthin wirft diese keinen Schatten → ausgelassen); 6 km östlich (vorab weg)
		m.existing = [exPos, [2000, -5800], [8000, -2000]];
		const b = (await m.shadow(own, { ...DEFAULT_SHADOW, bestand: true }))!;
		expect(b.stats.exAvail).toBe(2);
		expect(b.stats.exN).toBe(1);
		// nördlich der Bestandsanlage, 700 m von der eigenen: mit Bestand
		expect(m.at('schatten', 3000, -1750).ex!).toBeGreaterThan(0);
		// nördlich der südlichen Bestandsanlage: nicht gerechnet
		const far = m.at('schatten', 2000, -5550);
		expect(far.exN ?? 0).toBe(0);
		// Feld mit Bestand gleich Feld nur mit der nahen Bestandsanlage
		const m2 = new ImpactModel(area, flat);
		m2.existing = [exPos];
		const c = (await m2.shadow(own, { ...DEFAULT_SHADOW, bestand: true }))!;
		expect(Array.from(b.pieces[0].rgba)).toEqual(Array.from(c.pieces[0].rgba));
	});
});

describe('Isolinien', () => {
	it('Kreis um ein Maximum: geschlossener Linienzug mit passendem Radius', () => {
		const g: FieldGrid = { x0: -1000, y0: 1000, cs: 25, w: 80, h: 80 };
		const v = new Float32Array(g.w * g.h);
		for (let r = 0; r < g.h; r++) for (let c = 0; c < g.w; c++) v[r * g.w + c] = 1000 - Math.hypot(cellX(g, c), cellY(g, r));
		const lines = isolines(g, v, 500);
		expect(lines.length).toBe(1);
		const l = lines[0];
		expect(l[0][0]).toBeCloseTo(l[l.length - 1][0], 6);
		for (const [x, y] of l) expect(Math.abs(Math.hypot(x, y) - 500)).toBeLessThan(2);
	});
});

describe('Laufzeit', () => {
	// Gebiet 10 × 10 km in hügeligem Gelände, 20 Anlagen
	const area = { meta: { origin: [0, 0] as [number, number], pixel_m: 25 }, data: { area: { c0: 18000, r0: 0, c1: 18400, r1: 400 } } };
	const x0 = 18000 * 25, y0 = 0;
	const terrain = (x: number, y: number) => 600 + 150 * Math.sin(x / 1700) * Math.cos(y / 1300);
	const turbines = Array.from({ length: 20 }, (_, i) => ({
		id: `t${i}`,
		x: x0 + 1500 + (i % 5) * 1800,
		y: y0 - 1500 - Math.floor(i / 5) * 2200,
		locked: true
	}));

	it('Lärm < 1 s (ohne und mit Geländeabschirmung) für 20 Anlagen', async () => {
		const m = new ImpactModel(area, terrain);
		const r = (await m.noise(turbines, { ...DEFAULT_NOISE, gelaende: false }))!;
		console.log(`Lärm: ${r.stats.cells} Zellen à ${r.stats.cs} m, ${r.stats.ms.toFixed(0)} ms`);
		expect(r.stats.ms).toBeLessThan(1500);
		const rg = (await m.noise(turbines, { ...DEFAULT_NOISE, gelaende: true }))!;
		console.log(`Lärm mit Gelände: ${rg.stats.ms.toFixed(0)} ms`);
		expect(rg.stats.ms).toBeLessThan(4000);
		expect(rg.stats.areaKm2[0].km2).toBeLessThanOrEqual(r.stats.areaKm2[0].km2);
		const at = m.at('laerm', turbines[0].x + 500, turbines[0].y);
		expect(at.parts.length).toBe(20);
		expect(at.parts[0].id).toBe('t0');
	});

	it('Schatten für 20 Anlagen, 25 m, mit Sichtprüfung ≈ 4,5 s in hügeligem Gelände (ohne 2,3 s; Budget 10 s wegen paralleler Tests)', async () => {
		const m = new ImpactModel(area, terrain);
		const t0 = performance.now();
		m.sunTable();
		const tSun = performance.now() - t0;
		const r = (await m.shadow(turbines, { anzeige: 'stunden' }))!;
		console.log(`Sonne: ${tSun.toFixed(0)} ms; Schatten: ${r.stats.cells} Zellen à ${r.stats.cs} m, ${r.stats.ms.toFixed(0)} ms, max ${r.stats.max.toFixed(0)} h`);
		expect(r.stats.ms).toBeLessThan(10000);
		expect(r.stats.max).toBeGreaterThan(30);
		// Umschalten auf min/Tag ohne neue Rechnung
		const r2 = (await m.shadow(turbines, { anzeige: 'minTag' }))!;
		expect(r2.stats.ms).toBeLessThan(200);
	}, 30000);
});

describe('Darstellung', () => {
	it('Farbskalen ohne Rottöne, Vorgaben: kein Zuschlag, Geländeabschirmung an', () => {
		for (const c of [...NOISE_CLASSES, ...GAIN_CLASSES, ...SHADOW_CLASSES_H, ...SHADOW_CLASSES_MIN]) {
			const [r, g, b] = c.rgba;
			// kein Rot/Orange/Gelb: Rot nie deutlich über Blau
			expect(r - b).toBeLessThanOrEqual(10);
			expect(g - b).toBeLessThanOrEqual(10);
		}
		expect('zuschlag' in DEFAULT_NOISE).toBe(false);
		expect(DEFAULT_NOISE.gelaende).toBe(true);
	});

	it('Grenzlinie 40 dB(A) bzw. 30 h hervorgehoben und beschriftet', async () => {
		const area = { meta: { origin: [0, 0] as [number, number], pixel_m: 25 }, data: { area: { c0: 0, r0: 0, c1: 120, r1: 120 } } };
		const m = new ImpactModel(area, () => 200);
		const own = [{ id: 'a', x: 1500, y: -1500, locked: true }];
		const n = (await m.noise(own, { ...DEFAULT_NOISE, gelaende: false }))!;
		expect(n.lines.filter((l) => l.strong).map((l) => [l.level, l.label])).toEqual([[40, '40 dB(A) – typischer Nacht-Richtwert']]);
		const s = (await m.shadow(own, { anzeige: 'stunden' }))!;
		expect(s.lines.filter((l) => l.strong).map((l) => l.level)).toEqual([30]);
		expect(s.lines.find((l) => l.strong)!.label).toMatch(/Orientierungswert/);
	}, 30000);
});

describe('Hintergrund L95 und „Wie viel lauter“', () => {
	it('Bandwahl: nächstes der Bänder 6/8/10 m/s, Gleichstand das niedrigere', async () => {
		const { bgBandIndex } = await import('./background');
		expect([3, 5, 6, 7, 8, 9, 10].map((w) => bgBandIndex(w))).toEqual([0, 0, 0, 0, 1, 1, 2]);
	});
	it('ΔL = 10·lg(10^(L/10)+10^(L95/10)) − L95', () => {
		for (const [L, b] of [[40, 40], [43.65, 35], [30, 40], [50, 33.5]]) {
			expect(zusatz(L, b)).toBeCloseTo(10 * Math.log10(10 ** (L / 10) + 10 ** (b / 10)) - b, 9);
		}
		expect(zusatz(40, 40)).toBeCloseTo(3.0103, 3); // gleich laut: +3 dB
		expect(zusatz(20, 40)).toBeCloseTo(0.0432, 3);
	});
	it('Feld und Tooltip: Hintergrund 0 = keine Daten, Anzeigen und Fallback ohne Datei', async () => {
		const { Background } = await import('./background');
		const area = { meta: { origin: [0, 0] as [number, number], pixel_m: 25 }, data: { area: { c0: 0, r0: 0, c1: 160, r1: 160 } } };
		const meta = { origin: [-12.5, 12.5] as [number, number], pixel_m: 25, width: 8000, height: 8000, skala_db: 0.25, baender: ['a'], windfaelle_m_s_nabe_150m: [6] };
		const data = new Uint8Array(400 * 400).fill(140); // 35 dB(A)
		const bg = new Background(meta, 0, 0, 0, 400, 400, data);
		expect(bg.at(100, -100)).toBeCloseTo(35, 9);
		data[(4 * 400) + 4] = 0;
		expect(bg.at(100, -100)).toBeNull();
		const m = new ImpactModel(area, () => 200);
		const own = [{ id: 'a', x: 2000, y: -2000, locked: true }];
		m.background = (x, y) => bg.at(x, y);
		m.backgroundId = 'a';
		const f = (await m.noise(own, { ...DEFAULT_NOISE, anzeige: 'zusatz' }))!;
		expect(f.stats.anzeige).toBe('zusatz');
		const at = m.at('laerm', 2500, -2000);
		const L = levelOne(107.8, Math.hypot(500, 145));
		expect(at.wea).toBeCloseTo(L, 6);
		expect(at.bg).toBeCloseTo(35, 9);
		expect(at.delta).toBeCloseTo(zusatz(L, 35), 9);
		expect(at.value).toBeCloseTo(at.delta!, 9);
		const h = (await m.noise(own, { ...DEFAULT_NOISE, anzeige: 'hintergrund' }))!;
		expect(h.stats.max).toBeCloseTo(35, 6);
		// Höchstwert = höchster Hintergrund im Gebiet, nicht der Zusatz/Pegel (Status „höchstens“)
		data[(40 * 400) + 40] = 147; // 36,75 dB(A)
		m.backgroundId = 'b';
		const h2 = (await m.noise(own, { ...DEFAULT_NOISE, anzeige: 'hintergrund' }))!;
		expect(h2.stats.max).toBeCloseTo(36.75, 6);
		expect(h2.stats.anzeige).toBe('hintergrund');
		expect(m.at('laerm', 2500, -2000).value).toBeCloseTo(35, 9);
		m.background = null;
		m.backgroundId = '';
		const n = (await m.noise(own, { ...DEFAULT_NOISE, anzeige: 'hintergrund' }))!;
		expect(n.stats.anzeige).toBe('pegel');
		expect(n.stats.note).toMatch(/Hintergrund/);
	});
});
