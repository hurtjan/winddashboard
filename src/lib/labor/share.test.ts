import { describe, expect, it } from 'vitest';
import { decodeShare, encodeShare, expand, compact, ShareError, type Shared } from './share';
import { defaultParams } from './state.svelte';

const ring = (cx: number, cy: number, r: number, n = 40): [number, number][] => {
	const out: [number, number][] = [];
	for (let i = 0; i < n; i++) {
		const a = (i / n) * 2 * Math.PI;
		out.push([cx + r * Math.cos(a) + 0.37, cy + r * Math.sin(a) - 0.21]);
	}
	out.push(out[0]);
	return out;
};

function sample(): Shared {
	const params = defaultParams();
	params.abstand.siedlung = 800;
	params.abstand.hig = 600;
	params.fest['natura2000'] = false;
	params.hangMaxGrad = 20;
	params.off = { seilbahn_geb: true };
	return {
		format: 'winddashboard-labor',
		version: 1,
		saved: '',
		area: { c0: 20800, r0: 5000, c1: 21400, r1: 5600 },
		edits: [
			{ id: 'a', kind: 'exclude', buffer_m: 100, rings: [ring(629000, 466000, 500)] },
			{ id: 'b', kind: 'add', family: 'hig', rings: [ring(631000, 468000, 200)] },
			{ id: 'c', kind: 'release', fest: 'natura2000', rings: [ring(632000, 469000, 250)] }
		],
		params,
		selected: [5],
		selectedPoints: [[629525.4, 467100.6]],
		quelle_sha256: 'abcdef0123456789abcdef0123456789'
	};
}

describe('share', () => {
	it('Hin und zurück ergibt dasselbe Szenario (Koordinaten auf 1 m)', async () => {
		const s = sample();
		const code = await encodeShare(s);
		expect(code.startsWith('1.')).toBe(true);
		expect(code).toMatch(/^1\.[A-Za-z0-9_-]+$/);
		const d = await decodeShare(code, 25);
		expect(d.area).toEqual(s.area);
		expect(d.params).toEqual(s.params);
		expect(d.edits.map((e) => [e.kind, e.family, e.buffer_m, e.fest])).toEqual(s.edits.map((e) => [e.kind, e.family, e.buffer_m, e.fest]));
		// Rundung höchstens 0,5 m je Koordinate (Zellen sind 25 m)
		for (let i = 0; i < s.edits.length; i++)
			s.edits[i].rings[0].forEach(([x, y], j) => {
				const [x2, y2] = d.edits[i].rings[0][j];
				expect(Math.abs(x - x2)).toBeLessThanOrEqual(0.5);
				expect(Math.abs(y - y2)).toBeLessThanOrEqual(0.5);
			});
		expect(d.selectedPoints).toEqual([[629525, 467101]]);
		expect(d.quelle_sha256).toBe('abcdef0123456789');
	});

	it('Vorgaben werden weggelassen', () => {
		const s = sample();
		s.params = defaultParams();
		s.edits = [];
		s.selectedPoints = [];
		s.quelle_sha256 = '';
		expect(compact(s)).toEqual({ a: [20800, 5000, 21400, 5600] });
	});

	it('alte Links mit Windrad-Teil öffnen den Flächenteil', () => {
		const d = expand(
			{ a: [20800, 5000, 21400, 5600], g: 'w', p: { hangMaxGrad: 20 }, s: [[629525, 467101]], w: { ti: 0.2 }, wb: [], t: [[629525, 467100, 1]] },
			25
		);
		expect(d.area).toEqual({ c0: 20800, r0: 5000, c1: 21400, r1: 5600 });
		expect(d.params.hangMaxGrad).toBe(20);
		expect(d.selectedPoints).toEqual([[629525, 467101]]);
		expect('turbines' in d).toBe(false);
		expect('stage' in d).toBe(false);
	});

	it('lehnt kaputte und fremde Links ab', async () => {
		await expect(decodeShare('2.abc', 25)).rejects.toThrow(ShareError);
		await expect(decodeShare('1.!!!', 25)).rejects.toThrow(ShareError);
		await expect(decodeShare('1.AAAA', 25)).rejects.toThrow(ShareError);
		expect(() => expand({ a: [0, 0, 2000, 2000] }, 25)).toThrow(/größer/);
		expect(() => expand({ a: [0, 0, 10, 10], p: { ab: { siedlung: 'x' } } }, 25)).toThrow(ShareError);
		expect(() => expand({ a: [0, 0, 10, 10], p: { ab: { evil: 5 } } }, 25)).toThrow(ShareError);
		expect(() => expand({ a: [0, 0, 10, 10], s: Array(301).fill([1, 1]) }, 25)).toThrow(/Zu viele/);
		expect(() => expand({ a: [0, 0, 10, 10], e: [[0, 'hig', [[1, 2, Infinity, 1, 1, 1, 1, 1]]]] }, 25)).toThrow(ShareError);
	});

	it('begrenzt die entpackte Größe', async () => {
		const big = new TextEncoder().encode(JSON.stringify({ a: [0, 0, 10, 10], x: 'a'.repeat(3_000_000) }));
		const cs = new Blob([big]).stream().pipeThrough(new CompressionStream('deflate-raw'));
		const b = new Uint8Array(await new Response(cs).arrayBuffer());
		let s = '';
		for (const c of b) s += String.fromCharCode(c);
		const code = '1.' + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
		await expect(decodeShare(code, 25)).rejects.toThrow(/zu groß/);
	});
});
