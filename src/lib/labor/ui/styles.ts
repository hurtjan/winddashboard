import type { StyleSpecification } from 'maplibre-gl';
import { BASEMAP_STYLE } from '$lib/config/tiles';

/** Kartenstile des Labors: Grundkarte des Dashboards oder Luftbild. */

const OFM = {
	type: 'vector' as const,
	url: 'https://tiles.openfreemap.org/planet',
	attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap-Mitwirkende</a>'
};
const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

/** Luftbild von basemap.at (Orthofoto, frei nutzbar mit Quellenangabe). */
export function orthoStyle(): StyleSpecification {
	return {
		version: 8,
		glyphs: GLYPHS,
		sources: {
			ortho: {
				type: 'raster',
				tiles: ['https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg'],
				tileSize: 256,
				maxzoom: 19,
				attribution: 'Luftbild: <a href="https://basemap.at">basemap.at</a>'
			},
			openmaptiles: OFM
		},
		layers: [
			{ id: 'ortho', type: 'raster', source: 'ortho' },
			{ id: 'labor-anchor', type: 'background', paint: { 'background-opacity': 0 } },
			{
				id: 'place-label',
				type: 'symbol',
				source: 'openmaptiles',
				'source-layer': 'place',
				filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'hamlet'], true, false] as never,
				layout: { 'text-field': ['coalesce', ['get', 'name:de'], ['get', 'name']], 'text-font': ['Noto Sans Regular'], 'text-size': 12 },
				paint: { 'text-color': '#ffffff', 'text-halo-color': '#000000', 'text-halo-width': 1.4 }
			}
		]
	};
}

export type BaseStyle = 'karte' | 'luftbild';

export async function loadStyle(kind: BaseStyle): Promise<StyleSpecification | string> {
	if (kind === 'luftbild') return orthoStyle();
	// Normale Grundkarte wie auf der Startseite; Anker vor den Beschriftungen einfügen.
	const s = (await (await fetch(BASEMAP_STYLE)).json()) as StyleSpecification;
	const firstSymbol = s.layers.findIndex((l: { type: string }) => l.type === 'symbol');
	s.layers.splice(firstSymbol < 0 ? s.layers.length : firstSymbol, 0, {
		id: 'labor-anchor',
		type: 'background',
		paint: { 'background-opacity': 0 }
	});
	return s;
}
