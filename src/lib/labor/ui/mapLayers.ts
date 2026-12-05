import type { GeoJSONSource, ImageSource, Map as MlMap } from 'maplibre-gl';
import { toLonLat } from '../core/grid';
import type { Piece } from '../core/model';
import type { Edit } from '../core/model';

/**
 * Ebenen des Labors auf der MapLibre-Karte. Alle unter der Ankerebene
 * `labor-anchor` des Stils, also unter den Ortsnamen.
 */

const ANCHOR = 'labor-anchor';
const before = (map: MlMap) => (map.getLayer(ANCHOR) ? ANCHOR : undefined);

function geojson(map: MlMap, id: string, data: GeoJSON.FeatureCollection) {
	const src = map.getSource(id) as GeoJSONSource | undefined;
	if (src) src.setData(data);
	else map.addSource(id, { type: 'geojson', data });
}

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });

/** Rechteck in EPSG:31287 als Lon/Lat-Ring, Kanten verdichtet (die Lambert-Kanten sind im Web-Mercator leicht gekrümmt). */
export function lambertRing(x0: number, y0: number, x1: number, y1: number, steps = 16): [number, number][] {
	const ring: [number, number][] = [];
	const edge = (ax: number, ay: number, bx: number, by: number) => {
		for (let i = 0; i < steps; i++) ring.push(toLonLat(ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps));
	};
	edge(x0, y1, x1, y1);
	edge(x1, y1, x1, y0);
	edge(x1, y0, x0, y0);
	edge(x0, y0, x0, y1);
	ring.push(ring[0]);
	return ring;
}

/** Grau außerhalb des Arbeitsgebiets, Umriss des Gebiets. */
export function setAreaMask(map: MlMap, ring: [number, number][] | null) {
	const world: [number, number][] = [
		[-179, -85],
		[179, -85],
		[179, 85],
		[-179, 85],
		[-179, -85]
	];
	const feats: GeoJSON.Feature[] = ring
		? [
				{ type: 'Feature', properties: { k: 'mask' }, geometry: { type: 'Polygon', coordinates: [world, [...ring].reverse()] } },
				{ type: 'Feature', properties: { k: 'edge' }, geometry: { type: 'LineString', coordinates: ring } }
			]
		: [];
	geojson(map, 'labor-area', fc(feats));
	if (!map.getLayer('labor-area-mask')) {
		map.addLayer(
			{
				id: 'labor-area-mask',
				type: 'fill',
				source: 'labor-area',
				filter: ['==', ['get', 'k'], 'mask'],
				paint: { 'fill-color': '#5a5a5a', 'fill-opacity': 0.45 }
			},
			before(map)
		);
		map.addLayer({
			id: 'labor-area-edge',
			type: 'line',
			source: 'labor-area',
			filter: ['==', ['get', 'k'], 'edge'],
			paint: { 'line-color': '#111111', 'line-width': 2 }
		});
	}
}

const pieceUrls = new Map<string, string>();

/** Bild-Teilstücke einer Rechnung als Bildquellen (nächster Nachbar, keine Glättung). */
export async function setPieces(map: MlMap, prefix: string, pieces: Piece[], opacity = 1) {
	const canvas = document.createElement('canvas');
	const ctx = canvas.getContext('2d')!;
	const seen = new Set<string>();
	for (let i = 0; i < pieces.length; i++) {
		const p = pieces[i];
		const id = `${prefix}-${i}`;
		seen.add(id);
		canvas.width = p.width;
		canvas.height = p.height;
		ctx.putImageData(new ImageData(new Uint8ClampedArray(p.rgba), p.width, p.height), 0, 0);
		const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), 'image/png'));
		const url = URL.createObjectURL(blob);
		const coordinates = p.corners.map(([x, y]) => toLonLat(x, y)) as [[number, number], [number, number], [number, number], [number, number]];
		const src = map.getSource(id) as ImageSource | undefined;
		if (src) src.updateImage({ url, coordinates });
		else {
			map.addSource(id, { type: 'image', url, coordinates });
			map.addLayer(
				{ id, type: 'raster', source: id, paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0, 'raster-opacity': opacity } },
				map.getLayer('labor-edits-fill') ? 'labor-edits-fill' : before(map)
			);
		}
		const old = pieceUrls.get(id);
		if (old) setTimeout(() => URL.revokeObjectURL(old), 2000);
		pieceUrls.set(id, url);
	}
	// übrig gebliebene Teilstücke entfernen
	for (const l of map.getStyle().layers) {
		if (l.id.startsWith(prefix + '-') && !seen.has(l.id)) {
			map.removeLayer(l.id);
			map.removeSource(l.id);
		}
	}
}

export function removePieces(map: MlMap, prefix: string) {
	for (const l of map.getStyle().layers) {
		if (l.id.startsWith(prefix + '-')) {
			map.removeLayer(l.id);
			map.removeSource(l.id);
		}
	}
}

export function setPiecesVisible(map: MlMap, prefix: string, visible: boolean) {
	for (const l of map.getStyle().layers)
		if (l.id.startsWith(prefix + '-')) map.setLayoutProperty(l.id, 'visibility', visible ? 'visible' : 'none');
}

/** Schraffur als Muster für eigene Edits. */
function ensureHatch(map: MlMap) {
	if (map.hasImage('labor-hatch')) return;
	const s = 12;
	const c = document.createElement('canvas');
	c.width = c.height = s;
	const g = c.getContext('2d')!;
	g.strokeStyle = 'rgba(0,0,0,0.75)';
	g.lineWidth = 1.5;
	g.beginPath();
	g.moveTo(0, s);
	g.lineTo(s, 0);
	g.moveTo(-s / 2, s / 2);
	g.lineTo(s / 2, -s / 2);
	g.moveTo(s / 2, s + s / 2);
	g.lineTo(s + s / 2, s / 2);
	g.stroke();
	map.addImage('labor-hatch', g.getImageData(0, 0, s, s));
}

const EDIT_COLOR: Record<string, string> = { add: '#1d3fb0', remove: '#1d3fb0', exclude: '#c8102e', release: '#138a36' };

/** Eigene Edits: schraffiert mit Kontur, Hinzugefügtes durchgezogen, Entferntes gestrichelt. */
export function setEdits(map: MlMap, edits: Edit[], visible = true) {
	ensureHatch(map);
	const feats: GeoJSON.Feature[] = edits.map((e) => ({
		type: 'Feature',
		properties: { id: e.id, kind: e.kind, color: EDIT_COLOR[e.kind] ?? '#000', dashed: e.kind === 'remove' || e.kind === 'release' ? 1 : 0 },
		geometry: { type: 'Polygon', coordinates: e.rings.map((r) => r.map(([x, y]) => toLonLat(x, y))) }
	}));
	geojson(map, 'labor-edits', fc(visible ? feats : []));
	if (!map.getLayer('labor-edits-fill')) {
		map.addLayer({ id: 'labor-edits-fill', type: 'fill', source: 'labor-edits', paint: { 'fill-pattern': 'labor-hatch', 'fill-opacity': 0.55 } }, before(map));
		map.addLayer(
			{
				id: 'labor-edits-line',
				type: 'line',
				source: 'labor-edits',
				filter: ['==', ['get', 'dashed'], 0],
				paint: { 'line-color': ['get', 'color'], 'line-width': 2.2 }
			},
			before(map)
		);
		map.addLayer(
			{
				id: 'labor-edits-line-dashed',
				type: 'line',
				source: 'labor-edits',
				filter: ['==', ['get', 'dashed'], 1],
				paint: { 'line-color': ['get', 'color'], 'line-width': 2.2, 'line-dasharray': [2, 1.5] }
			},
			before(map)
		);
	}
}

/** Beschriftung der Restflächen mit ihrer Größe. */
export function setAreaLabels(map: MlMap, areas: { id: number; x: number; y: number; ha: number; atEdge: boolean }[], minHa: number, selected: number[]) {
	const sel = new Set(selected);
	const feats: GeoJSON.Feature[] = areas
		.filter((a) => a.ha >= minHa)
		.map((a) => ({
			type: 'Feature',
			properties: {
				id: a.id,
				label: `${a.atEdge ? '≥ ' : ''}${a.ha >= 10 ? Math.round(a.ha) : a.ha.toFixed(1)} ha`,
				ha: a.ha,
				sel: sel.has(a.id) ? 1 : 0
			},
			geometry: { type: 'Point', coordinates: toLonLat(a.x, a.y) }
		}));
	geojson(map, 'labor-labels', fc(feats));
	if (!map.getLayer('labor-labels')) {
		map.addLayer({
			id: 'labor-labels',
			type: 'symbol',
			source: 'labor-labels',
			layout: {
				'text-field': ['get', 'label'],
				'text-font': ['Noto Sans Bold'],
				'text-size': ['interpolate', ['linear'], ['get', 'ha'], 1, 10, 100, 12, 1000, 15],
				'symbol-sort-key': ['-', 0, ['get', 'ha']],
				'text-allow-overlap': false
			},
			paint: {
				'text-color': ['case', ['==', ['get', 'sel'], 1], '#b00060', '#0b5d1e'],
				'text-halo-color': '#ffffff',
				'text-halo-width': 1.8
			}
		});
	}
}

/** Umriss hervorgehobener oder gewählter Restflächen. */
export function setOutline(map: MlMap, id: string, polys: [number, number][][][][], color: string, width = 2.5) {
	const feats: GeoJSON.Feature[] = polys.map((mp) => ({
		type: 'Feature',
		properties: {},
		geometry: { type: 'MultiPolygon', coordinates: mp.map((p) => p.map((r) => r.map(([x, y]) => toLonLat(x, y)))) }
	}));
	geojson(map, id, fc(feats));
	if (!map.getLayer(id)) {
		map.addLayer({ id, type: 'line', source: id, paint: { 'line-color': color, 'line-width': width } });
	}
}

export function removeLayers(map: MlMap, ids: string[]) {
	for (const id of ids) {
		if (map.getLayer(id)) map.removeLayer(id);
	}
	for (const id of ids) {
		if (map.getSource(id)) map.removeSource(id);
	}
}

export function fcOf(features: GeoJSON.Feature[]) {
	return fc(features);
}
export { geojson as setGeojson };

/**
 * Restflächen als Vektor, gezeichnet wie „possible-zones" im Dashboard
 * (Map.svelte): Füllung #2563eb 0,48 (Hover 0,72), Kante #1d4ed8 1,5 px 0,55.
 * Liegt unter den Rasterteilstücken (Ausschlussklassen, Unterschied).
 */
export function setRestPolys(map: MlMap, polys: { id: number; polys: [number, number][][][] }[], visible = true) {
	const feats: GeoJSON.Feature[] = polys.map((p) => ({
		type: 'Feature',
		id: p.id,
		properties: { id: p.id },
		geometry: { type: 'MultiPolygon', coordinates: p.polys.map((poly) => poly.map((r) => r.map(([x, y]) => toLonLat(x, y)))) }
	}));
	const src = map.getSource('labor-rest') as GeoJSONSource | undefined;
	if (src) src.setData(fc(feats));
	else map.addSource('labor-rest', { type: 'geojson', data: fc(feats) });
	if (!map.getLayer('labor-rest-fill')) {
		const b = map.getLayer('labor-res-0') ? 'labor-res-0' : map.getLayer('labor-edits-fill') ? 'labor-edits-fill' : before(map);
		map.addLayer(
			{
				id: 'labor-rest-fill',
				type: 'fill',
				source: 'labor-rest',
				paint: { 'fill-color': '#2563eb', 'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.72, 0.48] }
			},
			b
		);
		map.addLayer(
			{ id: 'labor-rest-line', type: 'line', source: 'labor-rest', paint: { 'line-color': '#1d4ed8', 'line-width': 1.5, 'line-opacity': 0.55 } },
			b
		);
	}
	setRestVisible(map, visible);
}

export function setRestVisible(map: MlMap, visible: boolean) {
	for (const id of ['labor-rest-fill', 'labor-rest-line'])
		if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

let hoverRest: number | null = null;
export function setRestHover(map: MlMap, id: number | null) {
	if (!map.getSource('labor-rest')) return;
	if (hoverRest !== null) map.setFeatureState({ source: 'labor-rest', id: hoverRest }, { hover: false });
	hoverRest = id;
	if (id !== null) map.setFeatureState({ source: 'labor-rest', id }, { hover: true });
}
