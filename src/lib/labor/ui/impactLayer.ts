/**
 * Karte für die Reiter „Lärm“ und „Schatten“: Farbfeld (Bild wie die
 * Windkarte) und Isolinien mit Beschriftung. Nur solange der Reiter offen ist.
 */
import type { Map as MlMap } from 'maplibre-gl';
import type { ImpactField } from '../wind/types';
import * as L from './mapLayers';

const PIECES = 'labor-impf';
const LINES = 'labor-impl';
const LABELS = 'labor-impl-txt';
const LINE_IDS = [`${LINES}-lab`, `${LINES}-lab-s`, `${LINES}-line`, `${LINES}-line-s`, `${LINES}-halo`];

type Pt = [number, number];

/** Douglas-Peucker in lokalen Metern (lon mit cos(lat) gestreckt), Toleranz tol (m) */
function simplify(pts: Pt[], tol: number): Pt[] {
	if (pts.length < 3) return pts;
	const k = Math.cos((pts[0][1] * Math.PI) / 180) * 111320, m = 111320;
	const keep = new Uint8Array(pts.length);
	keep[0] = keep[pts.length - 1] = 1;
	const stack: [number, number][] = [[0, pts.length - 1]];
	while (stack.length) {
		const [a, b] = stack.pop()!;
		const ax = pts[a][0] * k, ay = pts[a][1] * m, bx = pts[b][0] * k, by = pts[b][1] * m;
		const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
		let best = -1, bd = tol;
		for (let i = a + 1; i < b; i++) {
			const d = Math.abs((pts[i][0] * k - ax) * dy - (pts[i][1] * m - ay) * dx) / len;
			if (d > bd) {
				bd = d;
				best = i;
			}
		}
		if (best > 0) {
			keep[best] = 1;
			stack.push([a, best], [best, b]);
		}
	}
	return pts.filter((_, i) => keep[i]);
}

/** Chaikin-Glättung (2 Durchgänge), Enden bleiben */
function smooth(pts: Pt[]): Pt[] {
	let p = pts;
	for (let it = 0; it < 2 && p.length > 2; it++) {
		const q: Pt[] = [p[0]];
		for (let i = 0; i < p.length - 1; i++) {
			const [x0, y0] = p[i], [x1, y1] = p[i + 1];
			q.push([0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1], [0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1]);
		}
		q.push(p[p.length - 1]);
		p = q;
	}
	return p;
}

/**
 * Linien nur für die Beschriftung: Isolinien aus dem 25-m-Raster sind treppig
 * (besonders beim Hintergrund, der in Rasterstufen vorliegt); entlang solcher
 * Linien setzt MapLibre keine Schrift (Knick > text-max-angle). Vereinfacht
 * und geglättet steht die Schrift ruhig auf der Linie.
 */
function labelLine(line: Pt[]): Pt[] {
	const n = line.length;
	const closed = line[0][0] === line[n - 1][0] && line[0][1] === line[n - 1][1];
	if (!closed) return smooth(simplify(line, 40));
	// geschlossener Ring: am vom Anfang entferntesten Punkt teilen (sonst fällt alles weg)
	let f = 1, fd = -1;
	for (let i = 1; i < n - 1; i++) {
		const d = (line[i][0] - line[0][0]) ** 2 + (line[i][1] - line[0][1]) ** 2;
		if (d > fd) {
			fd = d;
			f = i;
		}
	}
	return smooth([...simplify(line.slice(0, f + 1), 40), ...simplify(line.slice(f), 40).slice(1)]);
}

export async function showImpact(map: MlMap, f: ImpactField) {
	await L.setPieces(map, PIECES, f.pieces, 1);
	const feats: GeoJSON.Feature[] = f.lines.map((l) => ({
		type: 'Feature',
		properties: { level: l.level, label: l.label, strong: !!l.strong },
		geometry: { type: 'MultiLineString', coordinates: l.coords }
	}));
	L.setGeojson(map, LINES, L.fcOf(feats));
	L.setGeojson(
		map,
		LABELS,
		L.fcOf(
			f.lines.map((l) => ({
				type: 'Feature',
				properties: { level: l.level, label: l.label, strong: !!l.strong },
				geometry: { type: 'MultiLineString', coordinates: l.coords.filter((c) => c.length > 4).map((c) => labelLine(c as Pt[])) }
			}))
		)
	);
	const before = map.getLayer('labor-turb-sel') ? 'labor-turb-sel' : map.getLayer('labor-turb-rotor') ? 'labor-turb-rotor' : undefined;
	const strong = ['==', ['get', 'strong'], true];
	const weak = ['!=', ['get', 'strong'], true];
	const add = (spec: Record<string, unknown>) => {
		if (!map.getLayer(spec.id as string)) map.addLayer({ source: LINES, ...spec } as never, before);
	};
	// Alle Isolinien mit weißem Halo; die Grenzlinie (40 dB(A) bzw. 30 h / 30 min) am kräftigsten und gestrichelt
	add({ id: `${LINES}-halo`, type: 'line', paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': ['case', strong, 5.5, 4] } });
	add({ id: `${LINES}-line`, type: 'line', filter: weak, paint: { 'line-color': '#1f2937', 'line-width': 1.6 } });
	add({ id: `${LINES}-line-s`, type: 'line', filter: strong, paint: { 'line-color': '#111827', 'line-width': 3, 'line-dasharray': [3, 1.6] } });
	const text = (id: string, filter: unknown, size: number, spacing: number) =>
		add({
			id,
			type: 'symbol',
			source: LABELS,
			filter,
			layout: {
				'symbol-placement': 'line',
				'symbol-spacing': spacing,
				'text-field': ['get', 'label'],
				'text-font': ['Noto Sans Bold'],
				'text-size': ['interpolate', ['linear'], ['zoom'], 10, size, 15, size + 2],
				'text-max-angle': 40,
				'text-padding': 2,
				'text-keep-upright': true
			},
			paint: { 'text-color': '#111827', 'text-halo-color': '#ffffff', 'text-halo-width': 2.2, 'text-halo-blur': 0.3 }
		});
	text(`${LINES}-lab`, weak, 11.5, 220);
	text(`${LINES}-lab-s`, strong, 12, 340);
}

export function hideImpact(map: MlMap) {
	L.removePieces(map, PIECES);
	L.removeLayers(map, LINE_IDS);
	if (map.getSource(LINES)) map.removeSource(LINES);
	if (map.getSource(LABELS)) map.removeSource(LABELS);
}
