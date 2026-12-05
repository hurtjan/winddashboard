import { describe, expect, it } from 'vitest';
import { barrierDz, detour, levelOne, lwaAt, noiseField, cellX, cellY, type FieldGrid } from './noise';
import { sunPosition, sunTable, type SunTable } from './sun';
import { shadowAt, shadowField } from './shadow';
import { isolines } from './contour';
import { ImpactModel, DEFAULT_NOISE } from './field';

const RAD = Math.PI / 180;

describe('Lärm gegen Handrechnung', () => {
	it('eine Anlage, 1000 m, Nabe 150 m, Empfänger 4 m', () => {
		// d = √(1000² + 146²) = 1010,60 m
		// L = 107,8 − 20·lg 1010,60 − 11 − 0,002·1010,60 = 107,8 − 60,092 − 11 − 2,021 = 34,687 dB(A)
		const d = Math.hypot(1000, 146);
		expect(d).toBeCloseTo(1010.6, 1);
		expect(levelOne(107.8, d)).toBeCloseTo(34.687, 2);
	});
	it('Feld: zwei gleiche Anlagen gleich weit → +3,01 dB; Zelle wie Handrechnung', () => {
		const g: FieldGrid = { x0: -2000, y0: 2000, cs: 25, w: 160, h: 160 };
		const zr = new Float32Array(g.w * g.h).fill(4);
		const c = 120, r = 80; // Zellmitte x = 1012,5, y = −12,5
		const x = cellX(g, c), y = cellY(g, r);
		const one = noiseField(g, zr, [{ x: 0, y: 0, z: 150, lw: 107.8 }]);
		const hand = levelOne(107.8, Math.hypot(x, y, 146));
		expect(one[r * g.w + c]).toBeCloseTo(hand, 3);
		// zweite Anlage gespiegelt (gleicher Abstand zu dieser Zelle)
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
	it('Geländeabschirmung: Umweg und D_z', () => {
		const flat = () => 0;
		expect(detour(flat, 0, 0, 150, 1000, 0, 4)).toBeLessThan(0);
		// Wand 200 m hoch bei x = 500: Sichtlinie dort 77 m → h = 123 m
		const wall = (x: number) => (Math.abs(x - 500) < 5 ? 200 : 0);
		const z = detour(wall, 0, 0, 150, 1000, 0, 4, 10);
		const h = 200 - (150 + (4 - 150) * 0.5);
		expect(z).toBeCloseTo(2 * Math.hypot(500, h) - 1000, 0);
		expect(barrierDz(0.1)).toBeCloseTo(10 * Math.log10(3 + 2 / 0.68), 6);
		expect(barrierDz(z)).toBe(20);
		expect(barrierDz(-1)).toBe(0);
	});
});

describe('Sonnenstand (NOAA) gegen Referenzwerte', () => {
	it('NREL-SPA-Beispiel (Reda & Andreas 2004): Golden CO, 17.10.2003 12:30:30 MST', () => {
		// Referenz: Zenit 50,11162°, Azimut 194,34024° (topozentrisch, mit Refraktion bei 820 mbar/11 °C).
		// NOAA rechnet geozentrisch mit Standard-Refraktion: Unterschied < 0,01°, Toleranz 0,03°.
		const p = sunPosition(Date.UTC(2003, 9, 17, 19, 30, 30), 39.742476, -105.1786);
		expect(Math.abs(90 - p.elevation - 50.11162)).toBeLessThan(0.03);
		expect(Math.abs(p.azimuth - 194.34024)).toBeLessThan(0.03);
	});
	it('Deklination zu Tagundnachtgleiche und Sonnenwenden 2026', () => {
		// Zeitpunkte (UTC) aus den Jahrbüchern: 20.3. 14:46, 21.6. 08:24, 21.12. 20:50;
		// Schiefe der Ekliptik 2026 ≈ 23,436°. Deklination ändert sich um höchstens 0,4°/Tag,
		// Toleranz 0,02° deckt Rundung der Zeitpunkte und die NOAA-Genauigkeit.
		expect(Math.abs(sunPosition(Date.UTC(2026, 2, 20, 14, 46), 48, 16).declination)).toBeLessThan(0.02);
		expect(sunPosition(Date.UTC(2026, 5, 21, 8, 24), 48, 16).declination).toBeCloseTo(23.436, 1);
		expect(Math.abs(sunPosition(Date.UTC(2026, 5, 21, 8, 24), 48, 16).declination - 23.436)).toBeLessThan(0.02);
		expect(Math.abs(sunPosition(Date.UTC(2026, 11, 21, 20, 50), 48, 16).declination + 23.436)).toBeLessThan(0.02);
	});
	it('Zeitgleichung: Extremwerte +16,4 min (Anfang Nov.) und −14,2 min (Mitte Feb.)', () => {
		const eot = (m: number, d: number) => sunPosition(Date.UTC(2026, m, d, 12), 48, 16).eqTime;
		expect(Math.abs(eot(10, 3) - 16.4)).toBeLessThan(0.2);
		expect(Math.abs(eot(1, 11) + 14.2)).toBeLessThan(0.2);
	});
	it('Wien, Mittag zur Tagundnachtgleiche: Höhe ≈ 90° − Breite, Azimut 180°', () => {
		const lat = 48.2, lon = 16.37;
		// wahrer Mittag ≈ 12:00 − 4·lon − EoT(−7,5 min) → 11:02 UTC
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
		const r = (await m.noise(turbines, DEFAULT_NOISE))!;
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

	it('Schatten für 20 Anlagen ≈ 1 s (50-m-Raster; Budget im Test 4 s wegen paralleler Tests)', async () => {
		const m = new ImpactModel(area, terrain);
		const t0 = performance.now();
		m.sunTable();
		const tSun = performance.now() - t0;
		const r = (await m.shadow(turbines, { anzeige: 'stunden' }))!;
		console.log(`Sonne: ${tSun.toFixed(0)} ms; Schatten: ${r.stats.cells} Zellen à ${r.stats.cs} m, ${r.stats.ms.toFixed(0)} ms, max ${r.stats.max.toFixed(0)} h`);
		expect(r.stats.ms).toBeLessThan(4000);
		expect(r.stats.max).toBeGreaterThan(30);
		// Umschalten auf min/Tag ohne neue Rechnung
		const r2 = (await m.shadow(turbines, { anzeige: 'minTag' }))!;
		expect(r2.stats.ms).toBeLessThan(200);
	});
});
