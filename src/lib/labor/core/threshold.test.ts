import { describe, expect, it } from 'vitest';
import { thresholdBits, type Params } from './model';
import type { LaborMeta } from './grid';

// Synthetisch: Bits wie der Produzent (hang: pct > tan(15°)·100, hoehe: m > 2500)
const meta = { hoehe_klasse_m: 25 } as unknown as LaborMeta;
const fixedBit = { hang: 10, hoehe: 11, wind: 12 };
const meta2 = { hoehe_klasse_m: 25, pd_skala: 0.1 } as unknown as LaborMeta;
const n = 20000;
const hang = new Uint16Array(n);
const hoehe = new Uint16Array(n);
const fest = new Uint16Array(n);
for (let i = 0; i < n; i++) {
	hang[i] = (i * 7) % 6000; // 0–60 %
	hoehe[i] = (i * 13) % 140; // Klasse 25 m: 0–3500 m
	const pct = hang[i] * 0.01;
	if (pct > Math.tan((15 * Math.PI) / 180) * 100) fest[i] |= 1 << 10;
	if (hoehe[i] >= 2500 / 25) fest[i] |= 1 << 11; // Produzent: Klasse ≥ 100
	if (i % 3 === 0) fest[i] |= 1 << 2; // anderes Kriterium bleibt unberührt
}
const base = { abstand: {}, fest: {}, view: 'analyse' } as unknown as Params;
const apply = (p: Params) => {
	const t = thresholdBits(meta, fixedBit, p, hoehe, hang);
	if (!t) return fest;
	return fest.map(
		(v, i) => (v & t.clear) | (t.hang && t.hang[i] > t.hangLim ? t.hangBit : 0) | (t.hoehe && t.hoehe[i] > t.hoeheLim ? t.hoeheBit : 0)
	);
};

describe('Schwellen Hang/Höhe', () => {
	it('Vorgabe (null) nutzt die festen Bits', () => {
		expect(thresholdBits(meta, fixedBit, base, hoehe, hang)).toBeNull();
	});
	it('Schwellen gleich der Vorgabe ergeben dieselben Bits', () => {
		expect(Array.from(apply({ ...base, hangMaxGrad: 15, hoeheMax: 2500 }))).toEqual(Array.from(fest));
	});
	it('höhere Hanggrenze schließt weniger aus', () => {
		const out = apply({ ...base, hangMaxGrad: 20 });
		const cnt = (a: Uint16Array) => a.reduce((s, v) => s + ((v >> 10) & 1), 0);
		expect(cnt(out)).toBeLessThan(cnt(fest));
	});
	it('ohne Rohbänder: null', () => {
		expect(thresholdBits(meta, fixedBit, { ...base, hangMaxGrad: 20 })).toBeNull();
	});
});
