import { describe, expect, it } from 'vitest';
import { simplify } from './draw';

describe('simplify', () => {
	it('behält einen geschlossenen Lasso-Zug (Anfang = Ende)', () => {
		const pts: [number, number][] = [];
		for (let i = 0; i <= 24; i++) {
			const a = (i / 24) * 2 * Math.PI;
			pts.push([60 * Math.cos(a), 45 * Math.sin(a)]);
		}
		expect(simplify(pts, 1.5).length).toBeGreaterThan(6);
	});
	it('vereinfacht eine Gerade auf zwei Punkte', () => {
		expect(simplify([[0, 0], [1, 0.1], [2, 0], [3, 0.05], [4, 0]], 1.5)).toEqual([[0, 0], [4, 0]]);
	});
});
