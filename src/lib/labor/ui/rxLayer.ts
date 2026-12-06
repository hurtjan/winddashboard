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

export function hideRx(map: MlMap) {
	L.removeLayers(map, IDS);
	if (map.getSource(SRC)) map.removeSource(SRC);
}
