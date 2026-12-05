import { env } from '$env/dynamic/public';
import { DATA_BASE } from '$lib/config/staticBuild';

/**
 * Wo die Labordaten liegen (flaechenlabor.tif + flaechenlabor.json).
 * PUBLIC_LABOR_DATA_BASE (wrangler.jsonc / .env), leer = /labor-data auf der
 * eigenen Domain (static/labor-data/, siehe scripts/stage_static_data.py).
 * Der Server muss HTTP-Range-Anfragen beantworten: Das TIF wird nur
 * stückweise für das gewählte Gebiet gelesen.
 */
// Statische Testversion: unter der geteilten Datenwurzel (DATA_BASE, sonst leer).
export const LABOR_DATA_BASE = (env.PUBLIC_LABOR_DATA_BASE || `${DATA_BASE}/labor-data`).replace(/\/+$/, '');

export interface LaborDataUrls {
	tifUrl: string;
	metaUrl: string;
}

/** Produktname im Produzenten (abschichtung out/). */
export const PRODUKT = 'flaechenlabor';

/** Windradlabor: Winddaten neben dem Flächenprodukt (Weibull A/k, Höhe; Windrosen). */
export const WIND_FILES = { tif: 'sandbox_wind.tif', rosen: 'windrosen.json' };
/** Absolute Adresse einer Labordatei (auch im Worker gültig). */
export const laborFile = (name: string, base = LABOR_DATA_BASE) => abs(`${base}/${name}`);

const abs = (u: string) => new URL(u, typeof location !== 'undefined' ? location.href : 'http://localhost/').href;

/**
 * Sucht die Labordaten. Gibt null zurück, wenn nichts erreichbar ist; die
 * Seite zeigt dann „Labordaten nicht verfügbar“.
 */
export async function findLaborData(base = LABOR_DATA_BASE): Promise<LaborDataUrls | null> {
	for (const name of [PRODUKT]) {
		const metaUrl = abs(`${base}/${name}.json`);
		try {
			const r = await fetch(metaUrl, { cache: 'no-cache' });
			if (!r.ok) continue;
			const j = await r.json();
			if (typeof j?.width !== 'number' || !Array.isArray(j?.quellen)) continue;
			return { metaUrl, tifUrl: abs(`${base}/${name}.tif`) };
		} catch {
			// nächster Kandidat
		}
	}
	return null;
}
