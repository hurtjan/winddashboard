import { describe, expect, it } from 'vitest';
import { fmtLen, lengths, nearestOnSegment, snap } from './measure';

describe('Lineal', () => {
	it('Längen je Abschnitt und gesamt', () => {
		const r = lengths([
			[0, 0],
			[300, 400],
			[300, 1400]
		]);
		expect(r.segs).toEqual([500, 1000]);
		expect(r.total).toBe(1500);
		expect(lengths([[1, 1]])).toEqual({ segs: [], total: 0 });
	});

	it('Anzeige m / km', () => {
		expect(fmtLen(849.6)).toBe('850 m');
		expect(fmtLen(1250)).toBe('1,25 km');
		expect(fmtLen(12_400)).toBe('12,4 km');
	});

	it('nächster Punkt auf einer Strecke', () => {
		expect(nearestOnSegment([5, 5], [0, 0], [10, 0])).toEqual([5, 0]);
		expect(nearestOnSegment([-5, 5], [0, 0], [10, 0])).toEqual([0, 0]);
		expect(nearestOnSegment([3, 3], [1, 1], [1, 1])).toEqual([1, 1]);
	});

	it('Fang: Windrad vor Eckpunkt vor Kante, sonst frei', () => {
		const square = [
			[0, 0],
			[100, 0],
			[100, 100],
			[0, 100],
			[0, 0]
		] as [number, number][];
		const t = { points: [[50, 3] as [number, number]], lines: [square] };
		// Windrad in Reichweite
		expect(snap([52, 6], t, 10)).toEqual({ p: [50, 3], kind: 'punkt' });
		// Kante
		expect(snap([30, 104], t, 10)).toEqual({ p: [30, 100], kind: 'kante' });
		// Eckpunkt
		expect(snap([97, 104], t, 10)).toEqual({ p: [100, 100], kind: 'punkt' });
		// weit weg
		expect(snap([500, 500], t, 10)).toEqual({ p: [500, 500], kind: null });
		// Strecke zwischen zwei gefangenen Punkten
		const a = snap([2, -3], t, 10).p, b = snap([98, 97], t, 10).p;
		expect(lengths([a, b]).total).toBeCloseTo(Math.hypot(100, 100), 9);
	});
});
