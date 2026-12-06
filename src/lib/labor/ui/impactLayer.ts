/**
 * Karte für die Reiter „Lärm“ und „Schatten“: Farbfeld (Bild wie die
 * Windkarte) und Isolinien mit Beschriftung. Nur solange der Reiter offen ist.
 */
import type { Map as MlMap } from 'maplibre-gl';
import type { ImpactField } from '../wind/types';
import * as L from './mapLayers';

const PIECES = 'labor-impf';
const LINES = 'labor-impl';
const LINE_IDS = [`${LINES}-lab`, `${LINES}-lab-s`, `${LINES}-line`, `${LINES}-line-s`, `${LINES}-halo`];

export async function showImpact(map: MlMap, f: ImpactField) {
	await L.setPieces(map, PIECES, f.pieces, 1);
	const feats: GeoJSON.Feature[] = f.lines.map((l) => ({
		type: 'Feature',
		properties: { level: l.level, label: l.label, strong: !!l.strong },
		geometry: { type: 'MultiLineString', coordinates: l.coords }
	}));
	L.setGeojson(map, LINES, L.fcOf(feats));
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
			filter,
			layout: {
				'symbol-placement': 'line',
				'symbol-spacing': spacing,
				'text-field': ['get', 'label'],
				'text-font': ['Noto Sans Bold'],
				'text-size': size,
				'text-max-angle': 35
			},
			paint: { 'text-color': '#111827', 'text-halo-color': '#ffffff', 'text-halo-width': 2 }
		});
	text(`${LINES}-lab`, weak, 11, 300);
	text(`${LINES}-lab-s`, strong, 12, 420);
}

export function hideImpact(map: MlMap) {
	L.removePieces(map, PIECES);
	L.removeLayers(map, LINE_IDS);
	if (map.getSource(LINES)) map.removeSource(LINES);
}
