/**
 * Farben des Labors: EINE Quelle für Legende und Karte.
 * Bandfarben aus dem Manifest (`color_rgba`, wie bands.ts im Dashboard).
 * Legende: Bandfarbe mit Band-Alpha (wie MapControlPanel).
 * Karte (render() in core/model.ts): Band-Alpha × 0,6 (wie die Bandebenen in Map.svelte).
 */
import manifest from '$lib/data/abschichtung.bands.json';

export type RGBA = [number, number, number, number];

const BAND = new Map<string, RGBA>(
	(manifest as { bands: { name: string; color_rgba: number[] }[] }).bands.map((b) => [b.name, b.color_rgba as RGBA])
);
/** Bänder der Familien und Abweichungen bei festen Kriterien (Dashboard zeigt diese Bänder). */
export const FAM_BAND: Record<string, string> = {
	siedlung: 'settlement_buffer',
	hig: 'haeuser_im_gruenen',
	gebaeude: 'general_buildings_buffer',
	nichtwohn: 'nonresidential_hulls_buffer',
	seilbahn_geb: 'cableway_buildings_buffer'
};
export const FEST_BAND: Record<string, string> = { hig_noe: 'haeuser_im_gruenen', natur: 'exclusion_nature' };
const GREY: RGBA = [148, 163, 184, 150];
const band = (slug: string): RGBA => BAND.get(slug) ?? GREY;
const toMap = (c: RGBA): RGBA => [c[0], c[1], c[2], Math.round(c[3] * 0.6)];

/** Bandfarbe (volle Band-Deckkraft) einer Quellfamilie bzw. eines festen Kriteriums. */
export const bandForFamily = (fam: string): RGBA => band(FAM_BAND[fam]);
export const bandForFest = (key: string, bandName: string): RGBA => band(FEST_BAND[key] ?? bandName);
/** Kartenfarbe (render): Deckkraft × 0,6. */
export const rgbaForFamily = (fam: string): RGBA => toMap(bandForFamily(fam));
export const rgbaForFest = (key: string, bandName: string): RGBA => toMap(bandForFest(key, bandName));

/**
 * Quelle selbst, je Familie: kräftige, fast deckende, dunkle Abwandlung der
 * Zonenfarbe (gleicher Farbton wie die Legendenzeile), klar abgesetzt von der
 * hellen Zone darum, voneinander und vom Blau der Restfläche (Siedlung daher
 * fast schwarzes Marineblau). Dieselben Farben in Legende, Karte und Export.
 */
export const SRC_FAM_RGBA: Record<string, RGBA> = {
	siedlung: [12, 20, 66, 240],
	hig: [170, 68, 0, 240],
	gebaeude: [86, 26, 132, 240],
	nichtwohn: [62, 62, 62, 235],
	seilbahn_geb: [10, 104, 104, 240]
};
export const srcRgbaForFamily = (fam: string): RGBA => SRC_FAM_RGBA[fam] ?? [30, 41, 59, 230];
/** Eigene Ausschlüsse (keine Dashboard-Ebene). */
export const EIGEN_RGBA: RGBA = [219, 39, 119, 150];
export const EIGEN_MAP_RGBA: RGBA = toMap(EIGEN_RGBA);

/** Restfläche wie „possible-zones" im Dashboard: #2563eb, Füllung 0,48 (Hover 0,72), Kante #1d4ed8 1,5 px 0,55. */
export const REST_RGBA: RGBA = [37, 99, 235, 122];
export const REST_FILL = '#2563eb';
export const REST_LINE = '#1d4ed8';
export const DIFF_GAINED: RGBA = [22, 163, 74, 200]; // #16a34a
export const DIFF_LOST: RGBA = [220, 38, 38, 200]; // #dc2626
export const DIFF_SAME: RGBA = REST_RGBA;
/** Stufe 2 über der blauen Fläche: zu wenig Wind (grau), Lee (orange), gesperrt (rot). */
export const WIND_LOW: RGBA = [175, 175, 175, 150];
export const WIND_LEE: RGBA = [235, 140, 40, 160];
export const WIND_BLOCKED: RGBA = [150, 30, 30, 140];

export const css = (c: RGBA, alpha?: number) => `rgba(${c[0]},${c[1]},${c[2]},${(alpha ?? c[3] / 255).toFixed(2)})`;
/** Volle Deckkraft für kleine Farbfelder (wie die Legende im Dashboard). */
/** Legendenfarbfeld: Bandfarbe mit Band-Alpha (wie MapControlPanel). */
export const swatch = (c: RGBA) => css(c);


/** Gruppenfarben aus BAND_GROUPS, Text dunkler wie in MapControlPanel. */
export const GROUP_TEXT: Record<string, string> = {
	Mensch: '#c2410c',
	Natur: '#15803d',
	Geografie: '#57534e',
	Abstände: '#1e3689'
};
