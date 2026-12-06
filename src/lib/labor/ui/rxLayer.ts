/**
 * Umrisse von Siedlung (Wohnbauland) und Häusern im Grünen über dem Lärm-
 * bzw. Schattenfeld (abschaltbar im Reiter). Neutral grau, Siedlung als
 * Fläche mit Rand, HiG dunkel gefüllt.
 */
import type { Map as MlMap } from 'maplibre-gl';
import { toLonLat } from '../core/grid';
import * as L from './mapLayers';

const SRC = 'labor-rx';
const IDS = [`${SRC}-fill`, `${SRC}-line`];

export type RxOutlines = { siedlung: [number, number][][][]; hig: [number, number][][][] };

export function showRx(map: MlMap, o: RxOutlines) {
	const feat = (kind: string, p: [number, number][][]): GeoJSON.Feature => ({
		type: 'Feature',
		properties: { kind },
		geometry: { type: 'Polygon', coordinates: p.map((r) => r.map(([x, y]) => toLonLat(x, y))) }
	});
	L.setGeojson(map, SRC, L.fcOf([...o.siedlung.map((p) => feat('siedlung', p)), ...o.hig.map((p) => feat('hig', p))]));
	const before = map.getLayer('labor-impl-halo') ? 'labor-impl-halo' : map.getLayer('labor-turb-sel') ? 'labor-turb-sel' : undefined;
	const hig = ['==', ['get', 'kind'], 'hig'];
	if (!map.getLayer(IDS[0]))
		map.addLayer(
			{ id: IDS[0], type: 'fill', source: SRC, paint: { 'fill-color': ['case', hig, '#111827', '#374151'] as never, 'fill-opacity': ['case', hig, 0.4, 0.15] as never } },
			before
		);
	if (!map.getLayer(IDS[1]))
		map.addLayer(
			{ id: IDS[1], type: 'line', source: SRC, paint: { 'line-color': ['case', hig, '#111827', '#1f2937'] as never, 'line-width': ['case', hig, 0.9, 1.6] as never } },
			before
		);
}

const LAB = 'labor-rx-lab';
/** große Flächen immer, kleinere erst beim Hineinzoomen */
const LAB_IDS: [string, unknown, number][] = [
	[`${LAB}-gross`, ['>=', ['get', 'ha'], 20], 0],
	[`${LAB}-mittel`, ['all', ['<', ['get', 'ha'], 20], ['>=', ['get', 'ha'], 3]], 12.5],
	[`${LAB}-klein`, ['<', ['get', 'ha'], 3], 14]
];

export type RxLabel = { kind: 'siedlung' | 'hig'; text: string; ha: number; max: number; at: [number, number] };

/** Beschriftung der Umrisse mit der Klasse des höchsten Werts („Siedlung · 40–42 dB(A)“) */
export function showRxLabels(map: MlMap, labels: RxLabel[]) {
	L.setGeojson(
		map,
		LAB,
		L.fcOf(labels.map((l) => ({ type: 'Feature', properties: { text: l.text, ha: l.ha, max: l.max }, geometry: { type: 'Point', coordinates: l.at } })))
	);
	for (const [id, filter, minzoom] of LAB_IDS)
		if (!map.getLayer(id))
			map.addLayer({
				id,
				type: 'symbol',
				source: LAB,
				minzoom,
				filter: filter as never,
				layout: {
					'text-field': ['get', 'text'],
					'text-font': ['Noto Sans Bold'],
					'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 15, 12.5],
					'text-max-width': 12,
					'text-padding': 3,
					// höhere Werte zuerst platzieren
					'symbol-sort-key': ['-', 0, ['get', 'max']]
				} as never,
				paint: { 'text-color': '#1f2937', 'text-halo-color': '#ffffff', 'text-halo-width': 2, 'text-halo-blur': 0.3 }
			});
}

export function hideRxLabels(map: MlMap) {
	L.removeLayers(
		map,
		LAB_IDS.map((l) => l[0])
	);
	if (map.getSource(LAB)) map.removeSource(LAB);
}

export function hideRx(map: MlMap) {
	L.removeLayers(map, IDS);
	if (map.getSource(SRC)) map.removeSource(SRC);
}
