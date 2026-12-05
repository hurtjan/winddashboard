import type { Map as MlMap } from 'maplibre-gl';
import { STATIC_BUILD, OSM_TURBINES_PATH, DATA_BASE } from '$lib/config/staticBuild';
import {
	POSSIBLE_ZONES_TILES,
	POSSIBLE_ZONES_LAYER,
	POSSIBLE_ZONES_MIN_ZOOM,
	POSSIBLE_ZONES_MAX_ZOOM,
	TURBINE_TILES,
	TURBINE_LAYER,
	TURBINE_MIN_ZOOM,
	TURBINE_MAX_ZOOM
} from '$lib/config/tiles';

/**
 * Die Standardebenen der Dashboard-Karte (Map.svelte, einfache Ansicht):
 * Potenzialflächen, amtliche Windkraftzonen, bestehende Windparks und
 * Anlagen. Im Labor nur während der Gebietswahl sichtbar.
 * Stil 1:1 aus Map.svelte übernommen (ohne Hover/Story-Logik).
 */
const LAYERS = [
	'dash-possible-fill',
	'dash-possible-border',
	'dash-hulls-fill',
	'dash-hulls-outline',
	'dash-zones-fill',
	'dash-zones-outline',
	'dash-turbines'
];
const BEFORE = 'labor-anchor';

export function addDashboardLayers(map: MlMap, visible: boolean) {
	const B = map.getLayer(BEFORE) ? BEFORE : undefined;
	if (!map.getSource('dash-possible'))
		map.addSource('dash-possible', {
			type: 'vector',
			tiles: [POSSIBLE_ZONES_TILES],
			minzoom: POSSIBLE_ZONES_MIN_ZOOM,
			maxzoom: POSSIBLE_ZONES_MAX_ZOOM,
			attribution: '© Klimadashboard'
		});
	if (!map.getSource('dash-zones')) map.addSource('dash-zones', { type: 'geojson', data: `${DATA_BASE}/data/official_zoning.json` });
	if (!map.getSource('dash-hulls')) map.addSource('dash-hulls', { type: 'geojson', data: `${DATA_BASE}/data/wka_bestand_ausserhalb_zonen.json` });
	if (!map.getSource('dash-turbines'))
		map.addSource(
			'dash-turbines',
			// Statische Testversion: OSM-Anlagen statt des lizenzierten Datensatzes.
			STATIC_BUILD
				? { type: 'geojson', data: `${DATA_BASE}${OSM_TURBINES_PATH}`, attribution: '© OpenStreetMap-Mitwirkende (ODbL)' }
				: {
						type: 'vector',
						tiles: [TURBINE_TILES],
						minzoom: TURBINE_MIN_ZOOM,
						maxzoom: TURBINE_MAX_ZOOM,
						attribution: '© Klimadashboard'
					}
		);
	if (map.getLayer(LAYERS[0])) return setDashboardVisible(map, visible);
	const vis = { visibility: visible ? 'visible' : 'none' } as const;
	map.addLayer({ id: 'dash-possible-fill', type: 'fill', source: 'dash-possible', 'source-layer': POSSIBLE_ZONES_LAYER, layout: vis, paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.48 } }, B);
	map.addLayer({ id: 'dash-possible-border', type: 'line', source: 'dash-possible', 'source-layer': POSSIBLE_ZONES_LAYER, layout: vis, paint: { 'line-color': '#1d4ed8', 'line-width': 1.5, 'line-opacity': 0.55 } }, B);
	map.addLayer({ id: 'dash-hulls-fill', type: 'fill', source: 'dash-hulls', layout: vis, paint: { 'fill-color': '#0891b2', 'fill-opacity': 0.4 } }, B);
	map.addLayer({ id: 'dash-hulls-outline', type: 'line', source: 'dash-hulls', layout: vis, paint: { 'line-color': '#0e7490', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 9, 2], 'line-opacity': 0.9 } }, B);
	map.addLayer({ id: 'dash-zones-fill', type: 'fill', source: 'dash-zones', layout: vis, paint: { 'fill-color': '#7c3aed', 'fill-opacity': 0.75 } }, B);
	map.addLayer({ id: 'dash-zones-outline', type: 'line', source: 'dash-zones', layout: vis, paint: { 'line-color': '#6d28d9', 'line-width': 1.5, 'line-dasharray': [4, 2], 'line-opacity': 0.8 } }, B);
	map.addLayer(
		{
			id: 'dash-turbines',
			type: 'circle',
			source: 'dash-turbines',
			...(STATIC_BUILD ? {} : { 'source-layer': TURBINE_LAYER }),
			minzoom: 4.5,
			layout: vis,
			paint: {
				'circle-radius': ['interpolate', ['linear'], ['zoom'], 4.5, 1.2, 7, 2, 10, 3.5, 13, 5],
				'circle-color': '#1e3a8a',
				'circle-stroke-color': '#ffffff',
				'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 4.5, 0.3, 8, 1],
				'circle-opacity': 0.85
			}
		},
		B
	);
}

export function setDashboardVisible(map: MlMap, visible: boolean) {
	for (const id of LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}
