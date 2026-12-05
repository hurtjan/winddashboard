/**
 * Isolinien per Marching Squares über die Zellmitten eines Felds, Teilstücke
 * zu Linienzügen verbunden. Koordinaten in EPSG:31287.
 */
import type { FieldGrid } from './noise';
import { cellX, cellY } from './noise';

export function isolines(g: FieldGrid, v: ArrayLike<number>, level: number): [number, number][][] {
	const segs: [number, number, number, number][] = [];
	const val = (c: number, r: number) => {
		const x = v[r * g.w + c];
		return Number.isFinite(x) ? x : -1e9;
	};
	// Punkt auf der Kante zwischen zwei Ecken (Zellmitten), linear
	const lerp = (c0: number, r0: number, a: number, c1: number, r1: number, b: number): [number, number] => {
		const t = Math.abs(b - a) < 1e-12 ? 0.5 : (level - a) / (b - a);
		return [cellX(g, c0 + (c1 - c0) * t), cellY(g, r0 + (r1 - r0) * t)];
	};
	for (let r = 0; r < g.h - 1; r++)
		for (let c = 0; c < g.w - 1; c++) {
			const a = val(c, r), b = val(c + 1, r), d = val(c + 1, r + 1), e = val(c, r + 1);
			const idx = (a >= level ? 8 : 0) | (b >= level ? 4 : 0) | (d >= level ? 2 : 0) | (e >= level ? 1 : 0);
			if (idx === 0 || idx === 15) continue;
			const top = () => lerp(c, r, a, c + 1, r, b);
			const right = () => lerp(c + 1, r, b, c + 1, r + 1, d);
			const bottom = () => lerp(c, r + 1, e, c + 1, r + 1, d);
			const left = () => lerp(c, r, a, c, r + 1, e);
			const add = (p: [number, number], q: [number, number]) => segs.push([p[0], p[1], q[0], q[1]]);
			switch (idx) {
				case 1: case 14: add(left(), bottom()); break;
				case 2: case 13: add(bottom(), right()); break;
				case 3: case 12: add(left(), right()); break;
				case 4: case 11: add(top(), right()); break;
				case 6: case 9: add(top(), bottom()); break;
				case 7: case 8: add(left(), top()); break;
				case 5: add(left(), top()); add(bottom(), right()); break;
				case 10: add(top(), right()); add(left(), bottom()); break;
			}
		}
	return join(segs);
}

/** Teilstücke mit gemeinsamen Endpunkten zu Linienzügen verbinden. */
function join(segs: [number, number, number, number][]): [number, number][][] {
	const key = (x: number, y: number) => `${Math.round(x * 100)},${Math.round(y * 100)}`;
	const ends = new Map<string, number[]>();
	segs.forEach((s, i) => {
		for (const k of [key(s[0], s[1]), key(s[2], s[3])]) {
			const l = ends.get(k);
			if (l) l.push(i);
			else ends.set(k, [i]);
		}
	});
	const used = new Uint8Array(segs.length);
	const lines: [number, number][][] = [];
	const extend = (line: [number, number][], forward: boolean) => {
		for (;;) {
			const p = forward ? line[line.length - 1] : line[0];
			const cand = ends.get(key(p[0], p[1])) ?? [];
			const next = cand.find((i) => !used[i]);
			if (next === undefined) return;
			used[next] = 1;
			const s = segs[next];
			const q: [number, number] = key(s[0], s[1]) === key(p[0], p[1]) ? [s[2], s[3]] : [s[0], s[1]];
			if (forward) line.push(q);
			else line.unshift(q);
		}
	};
	for (let i = 0; i < segs.length; i++) {
		if (used[i]) continue;
		used[i] = 1;
		const s = segs[i];
		const line: [number, number][] = [
			[s[0], s[1]],
			[s[2], s[3]]
		];
		extend(line, true);
		extend(line, false);
		lines.push(line);
	}
	return lines;
}
