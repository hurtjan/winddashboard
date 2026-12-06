import { describe, expect, it } from 'vitest';
import { makeVariant, nextName, sameTurbines, settingsShort } from './variants';
import { defaultWindSettings } from '../state.svelte';
import type { Variant } from '../wind/types';

describe('Varianten', () => {
	it('Namen A, B, …, Z, AA; gelöschte Namen werden wieder frei', () => {
		const vs: Variant[] = [];
		for (let i = 0; i < 28; i++) vs.push(makeVariant(vs, [], 'hand', '', null));
		expect(vs.map((v) => v.name).slice(0, 3)).toEqual(['A', 'B', 'C']);
		expect(vs[25].name).toBe('Z');
		expect(vs[26].name).toBe('AA');
		expect(nextName(vs.filter((v) => v.name !== 'B'))).toBe('B');
	});
	it('Speichern kopiert nur eigene Anlagen; gleiche Belegung erkannt', () => {
		const ts = [
			{ id: 'a', x: 1.2, y: 2.4, locked: true },
			{ id: 'e', x: 5, y: 5, locked: true, existing: true }
		];
		const v = makeVariant([], ts, 'optimierer', 'x', null);
		expect(v.turbines).toEqual([{ id: 'a', x: 1.2, y: 2.4, locked: true }]);
		ts[0].x = 99;
		expect(v.turbines[0].x).toBe(1.2);
		expect(sameTurbines(v.turbines, [{ id: 'z', x: 1.4, y: 2.2, locked: false }])).toBe(true);
		expect(sameTurbines(v.turbines, [])).toBe(false);
	});
	it('Einstellungen in Kurzform', () => {
		const w = defaultWindSettings();
		expect(settingsShort(w, { method: 'Starts + Abkühlen', budgetMs: 8000 })).toBe('Starts + Abkühlen · Rose 5/2 D · 2050 h · 8 s');
		w.edgeMarginM = 100;
		w.laermGrenze = { siedlungAn: true, siedlung: 40, higAn: true, hig: 45 };
		w.superposition = 'linear';
		expect(settingsShort(w)).toBe('Rose 5/2 D · 2050 h · Rand 100 m · Lärm S 40/HiG 45 · linear');
	});
});
