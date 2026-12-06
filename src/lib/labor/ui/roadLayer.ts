/**
 * Straßen über dem Lärm-/Schattenfeld (abschaltbar im Reiter), unter Isolinien
 * und Windrädern. Nur zusätzliche Ebenen auf der Vektorquelle der Grundkarte
 * (OpenMapTiles: `transportation`, `transportation_name`), keine eigenen Daten.
 * Autobahn/Schnellstraße kräftig, Haupt-/Landesstraßen deutlich, tertiary dezent.
 */
import type { Map as MlMap } from 'maplibre-gl';
import * as L from './mapLayers';

const P = 'labor-road';
const IDS = [`${P}-t-halo`, `${P}-t`, `${P}-s-halo`, `${P}-s`, `${P}-p-halo`, `${P}-p`, `${P}-m-halo`, `${P}-m`, `${P}-lab`];

/** Vektorquelle der Grundkarte (Positron und Luftbildstil nennen sie `openmaptiles`) */
function source(map: MlMap): string | undefined {
	const src = map.getStyle()?.sources ?? {};
	if (src.openmaptiles?.type === 'vector') return 'openmaptiles';
	return Object.keys(src).find((k) => src[k].type === 'vector');
}

const cls = (...c: string[]) => ['match', ['get', 'class'], c, true, false] as never;
const open = ['!=', ['get', 'brunnel'], 'tunnel'];
const w = (z1: number, a: number, z2: number, b: number) => ['interpolate', ['exponential', 1.4], ['zoom'], z1, a, z2, b] as never;

export function showRoads(map: MlMap) {
	const s = source(map);
	if (!s) return;
	// über Farbfeld und Siedlungsumrissen, unter Isolinien, Windrädern
	const anchor = ['labor-impl-halo', 'labor-turb-sel', 'labor-turb-rotor'].find((id) => map.getLayer(id));
	const add = (id: string, spec: Record<string, unknown>, layer = 'transportation') => {
		if (map.getLayer(id)) map.moveLayer(id, anchor);
		else
			map.addLayer(
				{ id, source: s, 'source-layer': layer, ...spec, layout: { ...(spec.type === 'line' ? { 'line-cap': 'round', 'line-join': 'round' } : {}), ...((spec.layout as object) ?? {}) } } as never,
				anchor
			);
	};
	const line = (key: string, classes: string[], color: string, widths: [number, number, number, number], opacity: number, minzoom = 0) => {
		const filter = ['all', cls(...classes), open] as never;
		add(`${P}-${key}-halo`, { type: 'line', minzoom, filter, paint: { 'line-color': '#ffffff', 'line-opacity': opacity * 0.9, 'line-width': w(8, widths[0] + 2, 16, widths[1] + 4) } });
		add(`${P}-${key}`, { type: 'line', minzoom, filter, paint: { 'line-color': color, 'line-opacity': opacity, 'line-width': w(8, widths[0], 16, widths[1]) } });
	};
	// unten die kleinen, oben die großen
	line('t', ['tertiary'], '#6b7280', [0.5, 3, 0, 0], 0.8, 10);
	line('s', ['secondary'], '#b45309', [1, 6, 0, 0], 0.95, 8);
	line('p', ['primary'], '#c2410c', [1.4, 8, 0, 0], 1, 6);
	line('m', ['motorway', 'trunk'], '#b91c1c', [2, 10, 0, 0], 1, 5);
	add(
		`${P}-lab`,
		{
			type: 'symbol',
			minzoom: 8,
			filter: cls('motorway', 'trunk', 'primary', 'secondary', 'tertiary'),
			layout: {
				'symbol-placement': 'line',
				'symbol-spacing': 320,
				'text-field': ['coalesce', ['get', 'ref'], ['get', 'name:de'], ['get', 'name']],
				'text-font': ['Noto Sans Bold'],
				'text-size': 11,
				'text-max-angle': 35,
				'text-pitch-alignment': 'viewport'
			},
			paint: { 'text-color': '#1f2937', 'text-halo-color': '#ffffff', 'text-halo-width': 2 }
		},
		'transportation_name'
	);
}

export function hideRoads(map: MlMap) {
	L.removeLayers(map, IDS);
}
