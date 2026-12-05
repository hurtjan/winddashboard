import { describe, expect, it } from 'vitest';
import { bandSkala, factor, toPhysical, windSkala } from './scaled';

describe('skalierte Bänder', () => {
	it('uint16 mit Skala, 0 = keine Daten', () => {
		const out = toPhysical(new Uint16Array([0, 650, 2000]), 0.01);
		expect(Number.isNaN(out[0])).toBe(true);
		expect(out[1]).toBeCloseTo(6.5);
		expect(out[2]).toBeCloseTo(20);
	});
	it('float32 bleibt unverändert (alte Dateien)', () => {
		const out = toPhysical(new Float32Array([6.5, 2.1]), 0.01);
		expect(Array.from(out)).toEqual([6.5, Math.fround(2.1)]);
	});
	it('Skala als Faktor oder als Multiplikator', () => {
		expect(factor(0.01, 1)).toBe(0.01);
		expect(factor(100, 1)).toBe(0.01);
		expect(windSkala({ weibull_k: 1000 }, 'weibull_k')).toBe(0.001);
		expect(windSkala(undefined, 'hoehe')).toBe(0.1);
	});
	it('Skalen aus flaechenlabor.json: Rohwert × Skala', () => {
		expect(bandSkala({ hang: 0.01, pd: 5, hoehe_klasse25: 25 }, 'pd')).toBe(5);
		expect(bandSkala({ hoehe_klasse25: 25 }, 'hoehe_klasse25')).toBe(25);
		expect(bandSkala(undefined, 'hang')).toBe(0.01);
		expect(bandSkala({ pd: 0 }, 'pd')).toBe(5);
	});
});
