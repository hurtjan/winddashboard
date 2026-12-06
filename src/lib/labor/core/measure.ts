/**
 * Lineal des Windradlabors: Längen in EPSG:31287 (Meter im Lambert-Gitter;
 * die Längenverzerrung liegt in Österreich unter 0,1 %) und Fang an Punkten
 * und Kanten. Ohne DOM, mit Tests.
 */
export type XY = [number, number];

export interface Lengths {
	/** Länge je Abschnitt (m) */
	segs: number[];
	/** gesamt (m) */
	total: number;
}

export function lengths(pts: XY[]): Lengths {
	const segs: number[] = [];
	let total = 0;
	for (let i = 1; i < pts.length; i++) {
		const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
		segs.push(d);
		total += d;
	}
	return { segs, total };
}

/** 850 m, 1,25 km, 12,4 km */
export function fmtLen(m: number): string {
	if (m < 1000) return `${Math.round(m).toLocaleString('de-AT')} m`;
	const km = m / 1000;
	const d = km < 10 ? 2 : 1;
	return `${km.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d })} km`;
}

/** Nächster Punkt auf der Strecke a–b */
export function nearestOnSegment(p: XY, a: XY, b: XY): XY {
	const dx = b[0] - a[0], dy = b[1] - a[1];
	const l2 = dx * dx + dy * dy;
	if (l2 === 0) return [a[0], a[1]];
	const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
	return [a[0] + t * dx, a[1] + t * dy];
}

export interface SnapTargets {
	/** Punkte (Windräder, Bestand) */
	points: XY[];
	/** Linienzüge bzw. Ringe (Flächen- und Quellkanten), geschlossen oder offen */
	lines: XY[][];
}

export interface Snapped {
	p: XY;
	/** 'punkt' = an einem Windrad/Eckpunkt, 'kante' = auf einer Kante, null = frei */
	kind: 'punkt' | 'kante' | null;
}

/**
 * Fang: Punkte haben Vorrang (innerhalb tol), dann Eckpunkte der Linien,
 * dann die nächste Stelle auf einer Kante. Linien mit Hüllrechteck weiter als
 * tol werden übersprungen.
 */
export function snap(p: XY, t: SnapTargets, tol: number): Snapped {
	let best: XY | null = null;
	let bd = tol;
	for (const q of t.points) {
		const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
		if (d <= bd) {
			bd = d;
			best = q;
		}
	}
	if (best) return { p: [best[0], best[1]], kind: 'punkt' };
	// Eckpunkte etwas bevorzugt (halbe Toleranz Vorsprung wäre zu viel: gleiche Toleranz)
	let edge: XY | null = null;
	let ed = tol;
	for (const line of t.lines) {
		if (line.length < 2 || !nearBox(line, p, tol)) continue;
		for (const q of line) {
			const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
			if (d <= bd) {
				bd = d;
				best = q;
			}
		}
		for (let i = 1; i < line.length; i++) {
			const q = nearestOnSegment(p, line[i - 1], line[i]);
			const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
			if (d < ed) {
				ed = d;
				edge = q;
			}
		}
	}
	// Eckpunkt gewinnt, wenn er höchstens ein Drittel der Toleranz weiter weg ist als die Kante
	if (best && (!edge || bd <= ed + tol / 3)) return { p: [best[0], best[1]], kind: 'punkt' };
	if (edge) return { p: edge, kind: 'kante' };
	return { p, kind: null };
}

function nearBox(line: XY[], p: XY, tol: number) {
	let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
	for (const [x, y] of line) {
		if (x < x0) x0 = x;
		if (x > x1) x1 = x;
		if (y < y0) y0 = y;
		if (y > y1) y1 = y;
	}
	return p[0] >= x0 - tol && p[0] <= x1 + tol && p[1] >= y0 - tol && p[1] <= y1 + tol;
}
