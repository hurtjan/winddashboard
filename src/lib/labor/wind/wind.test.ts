import { describe, expect, it } from 'vitest';
import ref from './wake_referenz.json';
import { gaussDeficit, jensenDeficit } from './wake';
import { power, thrust, meanPowerWeibull, TURBINE } from './turbine';

const D = ref.D;
const fn = (model: string) => (x: number, r2: number, ct: number) =>
	model === 'gauss' ? gaussDeficit(x, r2, D, ct, ref.ti) : jensenDeficit(x, r2, D, ct);

describe('Nachlauf gegen PyWake', () => {
	for (const f of ref.faelle.filter((f) => !('row3' in f)) as { model: string; x_D: number; y_D: number; ws: number; ct: number; ws_eff: number }[]) {
		it(`${f.model} x=${f.x_D} D, y=${f.y_D} D`, () => {
			const d = fn(f.model)(f.x_D * D, (f.y_D * D) ** 2, thrust(f.ws));
			const mine = f.ws * (1 - d);
			// PyWake-Jensen mittelt über die Rotorfläche, wir nehmen den Überdeckungsanteil:
			// gleiche Größe, Rundung ±0,05 m/s
			expect(Math.abs(mine - f.ws_eff)).toBeLessThan(f.model === 'jensen' ? 0.12 : 0.02);
		});
	}
	for (const f of ref.faelle.filter((f) => 'row3' in f) as { model: string; sup: string; ws: number; ws_eff: number[] }[]) {
		it(`${f.model}: drei in einer Reihe (${f.sup})`, () => {
			const w = fn(f.model);
			const ct = thrust(f.ws);
			const d1 = w(5 * D, 0, ct);
			const a = w(10 * D, 0, ct), b = w(5 * D, 0, ct);
			const d3 = f.sup === 'linear' ? Math.min(1, a + b) : Math.sqrt(a * a + b * b);
			expect(Math.abs(f.ws * (1 - d1) - f.ws_eff[1])).toBeLessThan(0.05);
			// PyWake nimmt für die dritte Anlage Ct bei der ungestörten Geschwindigkeit (use_effective_ws=False): wie hier
			expect(Math.abs(f.ws * (1 - d3) - f.ws_eff[2])).toBeLessThan(0.08);
		});
	}
});

describe('Anlage', () => {
	it('Leistungskurve und Ct (Vestas-Tabelle, 1,225 kg/m³)', () => {
		expect(power(8)).toBeCloseTo(3324, 0);
		expect(power(10)).toBeCloseTo(5904, 0);
		expect(power(15)).toBe(TURBINE.ratedKw);
		expect(power(20)).toBeCloseTo(6472, 0);
		expect(power(26)).toBe(0);
		expect(power(2.5)).toBe(0);
		expect(thrust(8)).toBeCloseTo(0.788, 3);
		expect(thrust(12)).toBeCloseTo(0.392, 3);
		expect(thrust(26)).toBe(0);
	});
	// Brutto ohne Verluste (IG Windkraft: ~2.600 h netto für heutige Anlagen)
	it('Volllaststunden bei typischem Weinviertel-Wind plausibel', () => {
		const flh = (8760 * meanPowerWeibull(7.8, 2.0)) / TURBINE.ratedKw;
		console.log('FLH brutto A=7,8 k=2,0:', flh.toFixed(0));
		expect(flh).toBeGreaterThan(2400);
		expect(flh).toBeLessThan(3800);
	});
});
