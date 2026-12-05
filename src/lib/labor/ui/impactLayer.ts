/**
 * Karte für die Reiter „Lärm“ und „Schatten“: Farbfeld (Bild wie die
 * Windkarte) und Isolinien mit Beschriftung. Nur solange der Reiter offen ist.
 */
import type { Map as MlMap } from 'maplibre-gl';
import type { ImpactField } from '../wind/types';
import * as L from './mapLayers';

const PIECES = 'labor-impf';
const LINES = 'labor-impl';
const LINE_IDS = [`${LINES}-lab`, `${LINES}-line`, `${LINES}-halo`];

export async function showImpact(map: MlMap, f: ImpactField) {
	await L.setPieces(map, PIECES, f.pieces, 1);
	const feats: GeoJSON.Feature[] = f.lines.map((l) => ({
		type: 'Feature',
		properties: { level: l.level, label: l.label },
		geometry: { type: 'MultiLineString', coordinates: l.coords }
	}));
	L.setGeojson(map, LINES, L.fcOf(feats));
	const before = map.getLayer('labor-turb-sel') ? 'labor-turb-sel' : map.getLayer('labor-turb-rotor') ? 'labor-turb-rotor' : undefined;
	const levels = f.lines.map((l) => l.level);
	// mittlere Linie kräftiger (40 dB bzw. 30 h; Zuwachs: 3 dB)
	const strong = levels.length === 3 ? levels[1] : levels[levels.length - 1];
	if (!map.getLayer(`${LINES}-halo`))
		map.addLayer(
			{ id: `${LINES}-halo`, type: 'line', source: LINES, paint: { 'line-color': '#ffffff', 'line-width': 3.2, 'line-opacity': 0.8 } },
			before
		);
	if (!map.getLayer(`${LINES}-line`))
		map.addLayer({ id: `${LINES}-line`, type: 'line', source: LINES, paint: { 'line-color': '#3b0a45', 'line-width': 1.2 } }, before);
	map.setPaintProperty(`${LINES}-line`, 'line-width', ['case', ['==', ['get', 'level'], strong], 2, 1.1] as never);
	if (!map.getLayer(`${LINES}-lab`))
		map.addLayer(
			{
				id: `${LINES}-lab`,
				type: 'symbol',
				source: LINES,
				layout: {
					'symbol-placement': 'line',
					'symbol-spacing': 320,
					'text-field': ['get', 'label'],
					'text-font': ['Noto Sans Bold'],
					'text-size': 11
				},
				paint: { 'text-color': '#3b0a45', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 }
			},
			before
		);
}

export function hideImpact(map: MlMap) {
	L.removePieces(map, PIECES);
	L.removeLayers(map, LINE_IDS);
	if (map.getSource(LINES)) map.removeSource(LINES);
}
