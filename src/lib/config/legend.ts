export interface LegendCode {
	code: number;
	name: string;
	group: 'none' | 'exclusion' | 'terrain' | 'wind' | 'suitable';
	color: string; // hex RRGGBBAA  e.g. "#2563ebdc"
	description: string;
}

// Colors are kept in sync with:
//   scripts/convert_raster.py  COLORMAP
//   Map.svelte                  fill-color / line-color for possible-zones
//   MapTooltip.svelte           classColor()
//
// Palette logic:
//   Suitable  → blue family (matching the simple-view vector fills)
//   Wind      → slate grey  (neutral, "not enough energy")
//   Terrain   → stone grey  (topographic, neutral)
//   Exclusion → semantic: green = nature, orange/red = infrastructure & safety
export const LEGEND_CODES: LegendCode[] = [
	{ code: 0,  name: 'Außerhalb',             group: 'none',      color: '#ffffff00', description: 'Außerhalb Österreichs' },
	{ code: 1,  name: 'Schutzgebiet',           group: 'exclusion', color: '#4ade8096', description: 'Amtliches Schutzgebiet nach Naturschutzrecht: Nationalpark, Naturschutzgebiet, Natura 2000, Ramsar, geschützter Landschaftsteil, Naturdenkmal, Biotop oder Ruhegebiet. Ohne Landschaftsschutzgebiete' },
	{ code: 2,  name: 'Siedlungsabstand',       group: 'exclusion', color: '#f9731696', description: 'Mindestabstand zu Wohngebäuden und Siedlungen (Niederösterreich und Burgenland 1.200 m innerhalb des eigenen Landes, sonst 1.000 m)' },
	{ code: 3,  name: 'Haus im Grünen',         group: 'exclusion', color: '#fb923c8c', description: 'Mindestabstand (750 m) zu Einzelgebäuden außerhalb von Siedlungen' },
	{ code: 4,  name: 'Sperrzone',               group: 'exclusion', color: '#ef444496', description: 'Sperrzone rund um Flughäfen, Flugplätze und militärische Sperrbereiche' },
	{ code: 5,  name: 'Verkehrsweg (150 m)',    group: 'exclusion', color: '#facc158c', description: 'Pufferzone von 150 m entlang Straßen, Autobahnen und Personenseilbahnen' },
	{ code: 6,  name: 'Eisenbahn (150 m)',      group: 'exclusion', color: '#eab3088c', description: 'Pufferzone von 150 m entlang Eisenbahnstrecken' },
	{ code: 7,  name: 'Hangneigung >15°',       group: 'terrain',   color: '#a8a29e9b', description: 'Gelände mit einer Neigung von mehr als 15 Grad' },
	{ code: 8,  name: 'Seehöhe >2500 m',        group: 'terrain',   color: '#d6d3d191', description: 'Flächen über 2.500 m Seehöhe (topografische Grenze)' },
	// Code 9 (Wichtige Objekte) ist mit widmung_v2 stillgelegt; die Nummer bleibt
	// unbesetzt, damit ältere Kacheln und Screenshots lesbar bleiben.
	// Code 10 war in widmung_v1 "Freileitung 380/400 kV", lag in widmung_v2 brach
	// und ist seit clean-45 wieder belegt — dieselbe Sache, niedrigere Schwelle.
	{ code: 10, name: 'Freileitung (ab 110 kV)', group: 'exclusion', color: '#9632dc96', description: 'Abstand zur Leitungsachse von Hochspannungsfreileitungen: 116 m bei 110 kV, 136 m ab 220 kV' },
	{ code: 11, name: 'Wind zu gering',          group: 'wind',      color: '#94a3b896', description: 'Windleistungsdichte unter 150 W/m² (@130 m) oder keine Winddaten verfügbar' },
	{ code: 12, name: 'Allgemeine Gebäude (25 m)', group: 'exclusion', color: '#fdba7482', description: 'Abstand von 25 m um sonstige Gebäude und Einzellagen — entspricht praktisch dem Gebäudefußabdruck' },
	{ code: 13, name: 'Gebäude an Seilbahnen (50 m)', group: 'exclusion', color: '#c2410c8c', description: 'Abstand von 50 m um Gebäude an Seilbahnlinien, etwa Stationsgebäude' },
	{ code: 14, name: 'Geeignet (≥150 W/m²)',   group: 'suitable',  color: '#93c5fddc', description: 'Potenziell geeignete Fläche: kein Ausschlussgrund, Windleistungsdichte ≥ 150 W/m² @130 m, zusammenhängende Zone ≥ 10 ha' },
	{ code: 15, name: 'Nicht-Wohn-Hüllen (25 m)', group: 'exclusion', color: '#b45309a6', description: 'Abstand von 25 m um unbewohnte und industrieartige Kataster-Hüllen — entspricht praktisch dem Gebäudefußabdruck' },
	{ code: 16, name: 'Größere Gewässer',       group: 'terrain',   color: '#0891b28c', description: 'Seen, Stauseen und Flüsse ab 1 ha zusammenhängender Wasserfläche (OpenStreetMap)' },
];

export const SUITABLE_CODES = [14];

export function getCodeByNumber(code: number): LegendCode | undefined {
	return LEGEND_CODES.find(c => c.code === code);
}

export const GROUP_LABELS: Record<string, string> = {
	suitable:  'Geeignete Flächen',
	exclusion: 'Ausschlussgründe (regulatorisch)',
	terrain:   'Ausschlussgründe (Gelände)',
	wind:      'Windpotenzial unzureichend',
	none:      'Außerhalb',
};
