/**
 * Hintergrundlärm L95 (nachts) aus `hintergrund_l95.tif`: uint8, Wert × skala_db = dB(A),
 * 0 = keine Daten, gleiches 25-m-Gitter wie flaechenlabor.tif. Je Windfall ein Band; mit
 * `dateien` in der JSON je Windfall eine eigene Datei (COG, einbandig), sonst alle in einer.
 */
export const BG_FILE = 'hintergrund_l95';

export interface BgMeta {
	origin: [number, number];
	pixel_m: number;
	width: number;
	height: number;
	skala_db: number;
	baender: string[];
	/** je Band eine eigene einbandige Datei (gleiche Reihenfolge wie `baender`), relativ zur JSON */
	dateien?: string[];
	windfaelle_m_s_nabe_150m: number[];
	quelle?: string;
	weitergabe?: string;
	beschreibung?: string;
}

/**
 * Band zum Wind in Nabenhöhe: das nächstgelegene Band (6/8/10 m/s); darunter und
 * darüber das erste bzw. letzte. Bei Gleichstand (7 und 9 m/s) das niedrigere
 * (leisterer Hintergrund = vorsichtigere, größere Zusatzbelastung).
 */
export function bgBandIndex(ws: number, windfaelle: number[] = [6, 8, 10]): number {
	let best = 0;
	for (let i = 1; i < windfaelle.length; i++) if (Math.abs(windfaelle[i] - ws) < Math.abs(windfaelle[best] - ws)) best = i;
	return best;
}

/** Ausschnitt eines Bands (Zellen c0.., r0.. im Gesamtgitter). */
export class Background {
	constructor(
		readonly meta: BgMeta,
		readonly band: number,
		readonly c0: number,
		readonly r0: number,
		readonly w: number,
		readonly h: number,
		readonly data: Uint8Array
	) {}

	get bandName() {
		return this.meta.baender[this.band];
	}

	/** L95 in dB(A) am Punkt (EPSG:31287) oder null (außerhalb, keine Daten). */
	at(x: number, y: number): number | null {
		const c = Math.floor((x - this.meta.origin[0]) / this.meta.pixel_m) - this.c0;
		const r = Math.floor((this.meta.origin[1] - y) / this.meta.pixel_m) - this.r0;
		if (c < 0 || r < 0 || c >= this.w || r >= this.h) return null;
		const v = this.data[r * this.w + c];
		return v ? v * this.meta.skala_db : null;
	}
}
