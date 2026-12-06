import { describe, expect, it } from 'vitest';
import { tapAction } from './tapAction';

const base = { measuring: false, impactTab: false, tmode: 'auswahl' as const, placing: false, own: false };

describe('Tippen auf der Karte (Handy)', () => {
	it('„Selbst setzen“ (placing) setzt auch ohne Modus „Setzen“', () => {
		expect(tapAction({ ...base, placing: true })).toBe('setzen');
	});
	it('Modus „Setzen“ setzt, auf einer Anlage wird sie ausgewählt', () => {
		expect(tapAction({ ...base, tmode: 'setzen', placing: true })).toBe('setzen');
		expect(tapAction({ ...base, tmode: 'setzen', placing: true, own: true })).toBe('auswaehlen');
	});
	it('Lärm/Schatten: Tippen zeigt den Wert, auch wenn Setzen an ist', () => {
		expect(tapAction({ ...base, impactTab: true, tmode: 'setzen', placing: true })).toBe('wert');
		expect(tapAction({ ...base, impactTab: true, own: true })).toBe('auswaehlen');
	});
	it('Auswählen ohne Anlage: nichts setzen', () => {
		expect(tapAction(base)).toBe('leer');
		expect(tapAction({ ...base, tmode: 'flaechen' })).toBe('flaeche');
		expect(tapAction({ ...base, tmode: 'bestand' })).toBe('bestand');
		expect(tapAction({ ...base, measuring: true, placing: true })).toBe('messen');
	});
});
