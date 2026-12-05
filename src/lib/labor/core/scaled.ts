/**
 * Skalierte Rasterbänder (uint16, 0 = keine Daten) in physikalische Werte.
 * Ältere Dateien liefern float32: dann unverändert durchreichen.
 * `skala` ist der Faktor Rohwert → Wert (z. B. 0,01); Werte > 1 gelten als
 * Multiplikator der Speicherung (×100) und werden umgekehrt.
 */
export type RasterBand = Float32Array | Float64Array | Uint16Array | Uint8Array | Int16Array | Uint32Array | Int32Array;

export const factor = (skala: number | undefined, fallback: number) => {
	const s = skala ?? fallback;
	return s > 1 ? 1 / s : s;
};

export function toPhysical(raw: RasterBand, skala: number): Float32Array {
	if (raw instanceof Float32Array || raw instanceof Float64Array) return new Float32Array(raw);
	const out = new Float32Array(raw.length);
	for (let i = 0; i < raw.length; i++) out[i] = raw[i] === 0 ? NaN : raw[i] * skala;
	return out;
}

/**
 * Skalen aus flaechenlabor.json (`skalen`, Rohwert × Skala = Wert):
 * hang 0,01 → Prozent, pd 5 → W/m², hoehe_klasse25 25 → m. Vorgaben wie der Produzent.
 */
export const SKALEN_VORGABE: Record<string, number> = { hang: 0.01, pd: 5, hoehe_klasse25: 25 };
export function bandSkala(skalen: Record<string, number> | undefined, key: string): number {
	const s = skalen?.[key] ?? SKALEN_VORGABE[key] ?? 1;
	return Number.isFinite(s) && s > 0 ? s : (SKALEN_VORGABE[key] ?? 1);
}

/** Übergang: Hangneigung aus dem alten sandbox_wind.json (Skala ggf. als Multiplikator). */
export const hangSkalaAlt = (skalen: Record<string, number> | undefined) => factor(skalen?.hang_pct, 0.01);
