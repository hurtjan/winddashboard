/**
 * Siedlung und Häuser im Grünen (HiG) als Empfänger für Lärm und Schatten:
 * Quellzellen aus flaechenlabor.tif (`quellen` Bit siedlung/hig, mit den
 * Edits des Flächenlabors) auf das Feldgitter gelegt, zusammenhängende
 * Flächen (8er-Nachbarschaft) als Siedlungsfläche bzw. HiG-Cluster, und
 * Kennzahlen je Fläche. Reine Rechnung ohne DOM (Worker, Tests).
 */
import type { FieldGrid } from './noise';

/** 1 = Siedlung (Wohnbauland), 2 = Haus im Grünen; Siedlung hat Vorrang */
export type RxKind = 1 | 2;
export const RX_SIEDLUNG = 1;
export const RX_HIG = 2;

/** Quellzellen im Fenster des Flächenlabors */
export interface RxSource {
	w: number;
	h: number;
	siedlung: Uint8Array;
	hig: Uint8Array;
	/** Fensterzelle (Ecke, Zellkoordinaten) → EPSG:31287 */
	toXY: (cx: number, cy: number) => [number, number];
	/** ändert sich mit den Quellen (Edits) */
	sig: string;
}

export interface RxComp {
	id: number;
	kind: RxKind;
	cells: number;
	/** Hüllrechteck EPSG:31287: links, unten, rechts, oben */
	bbox: [number, number, number, number];
}

export interface Receptors {
	g: FieldGrid;
	/** je Feldzelle 0, 1 (Siedlung) oder 2 (HiG) */
	kind: Uint8Array;
	/** je Feldzelle Nummer der Fläche (1 …), 0 = keine */
	comp: Int32Array;
	comps: RxComp[];
}

/**
 * Quellzellen auf das Feldgitter legen: Jede Quellzelle markiert die Feldzelle,
 * in der ihr Mittelpunkt liegt (bei gleicher Zellgröße 1:1, höchstens eine halbe
 * Zelle versetzt; bei 50 m fallen bis zu vier Quellzellen in eine Feldzelle).
 */
export function receptorGrid(g: FieldGrid, src: RxSource): Receptors {
	const kind = new Uint8Array(g.w * g.h);
	const eps = 1e-6;
	for (let cy = 0; cy < src.h; cy++)
		for (let cx = 0; cx < src.w; cx++) {
			const i = cy * src.w + cx;
			const s = src.siedlung[i], h = src.hig[i];
			if (!s && !h) continue;
			const [x, y] = src.toXY(cx + 0.5, cy + 0.5);
			const c = Math.floor((x - g.x0) / g.cs + eps);
			const r = Math.floor((g.y0 - y) / g.cs + eps);
			if (c < 0 || r < 0 || c >= g.w || r >= g.h) continue;
			const j = r * g.w + c;
			kind[j] = s ? RX_SIEDLUNG : kind[j] === RX_SIEDLUNG ? RX_SIEDLUNG : RX_HIG;
		}
	const { comp, comps } = components(g, kind);
	return { g, kind, comp, comps };
}

/** Zusammenhängende Flächen gleicher Art, 8er-Nachbarschaft */
export function components(g: FieldGrid, kind: Uint8Array): { comp: Int32Array; comps: RxComp[] } {
	const { w, h, cs } = g;
	const comp = new Int32Array(w * h);
	const comps: RxComp[] = [];
	const stack = new Int32Array(w * h);
	for (let s = 0; s < kind.length; s++) {
		if (!kind[s] || comp[s]) continue;
		const k = kind[s] as RxKind;
		const id = comps.length + 1;
		let n = 0, top = 0;
		let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity;
		stack[top++] = s;
		comp[s] = id;
		while (top) {
			const i = stack[--top];
			n++;
			const c = i % w, r = (i - c) / w;
			if (c < c0) c0 = c;
			if (c > c1) c1 = c;
			if (r < r0) r0 = r;
			if (r > r1) r1 = r;
			for (let dr = -1; dr <= 1; dr++)
				for (let dc = -1; dc <= 1; dc++) {
					const nc = c + dc, nr = r + dr;
					if (nc < 0 || nr < 0 || nc >= w || nr >= h) continue;
					const j = nr * w + nc;
					if (kind[j] === k && !comp[j]) {
						comp[j] = id;
						stack[top++] = j;
					}
				}
		}
		comps.push({ id, kind: k, cells: n, bbox: [g.x0 + c0 * cs, g.y0 - (r1 + 1) * cs, g.x0 + (c1 + 1) * cs, g.y0 - r0 * cs] });
	}
	return { comp, comps };
}

/** Höchster Wert je Fläche und die Zelle dazu (−∞, wenn kein Wert) */
export function compMax(rx: Receptors, v: Float32Array): { max: Float64Array; at: Int32Array } {
	const n = rx.comps.length + 1;
	const max = new Float64Array(n).fill(-Infinity);
	const at = new Int32Array(n).fill(-1);
	for (let i = 0; i < v.length; i++) {
		const id = rx.comp[i];
		if (id && v[i] > max[id]) {
			max[id] = v[i];
			at[id] = i;
		}
	}
	return { max, at };
}

export interface RxExceed {
	/** Fläche der Siedlungszellen mit Wert ≥ Schwelle (km²) */
	siedlungKm2: number;
	/** Zahl der HiG-Cluster, deren höchster Wert ≥ Schwelle ist */
	higN: number;
}

export function exceed(rx: Receptors, v: Float32Array, level: number, cm = compMax(rx, v)): RxExceed {
	let n = 0;
	for (let i = 0; i < v.length; i++) if (rx.kind[i] === RX_SIEDLUNG && v[i] >= level) n++;
	let higN = 0;
	for (const c of rx.comps) if (c.kind === RX_HIG && cm.max[c.id] >= level) higN++;
	return { siedlungKm2: (n * rx.g.cs * rx.g.cs) / 1e6, higN };
}

export interface RxTop {
	kind: RxKind;
	/** höchster Wert der Fläche */
	max: number;
	cells: number;
	/** Fläche (ha) */
	ha: number;
	/** Hüllrechteck und Zelle des Höchstwerts, EPSG:31287 */
	bbox: [number, number, number, number];
	x: number;
	y: number;
}

/** Die am stärksten betroffenen Flächen (höchster Wert, absteigend), nur mit Wert > min */
export function topAffected(rx: Receptors, v: Float32Array, n = 10, min = 0, cm = compMax(rx, v)): RxTop[] {
	const { g } = rx;
	const out: RxTop[] = [];
	for (const c of rx.comps) {
		const m = cm.max[c.id];
		if (!(m > min)) continue;
		const i = cm.at[c.id];
		const col = i % g.w, row = (i - col) / g.w;
		out.push({ kind: c.kind, max: m, cells: c.cells, ha: (c.cells * g.cs * g.cs) / 1e4, bbox: c.bbox, x: g.x0 + (col + 0.5) * g.cs, y: g.y0 - (row + 0.5) * g.cs });
	}
	out.sort((a, b) => b.max - a.max);
	return out.slice(0, n);
}

/** Feld nur auf den Empfängerzellen (Ansicht „nur Siedlung/Häuser im Grünen“) */
export function onlyReceptors(rx: Receptors, v: Float32Array): Float32Array {
	const out = new Float32Array(v.length).fill(-Infinity);
	for (let i = 0; i < v.length; i++) if (rx.kind[i]) out[i] = v[i];
	return out;
}

export const RX_LABEL: Record<RxKind, string> = { 1: 'Siedlung', 2: 'Haus im Grünen' };
