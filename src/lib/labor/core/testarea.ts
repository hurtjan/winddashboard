/** Nur für Tests: kleines künstliches Gebiet ohne Netz. */
import { AreaModel } from './model';
import type { LaborMeta } from './grid';

/** Kleines künstliches Gebiet: 200 × 200 Zellen zu 25 m, ohne Netz. */
export function synthArea(): AreaModel {
	const meta: LaborMeta = {
		schema: 'test',
		quelle_sha256: '',
		band_schema: '',
		pixel_m: 25,
		width: 100000,
		height: 100000,
		origin: [100000, 600000],
		quellen: [
			{ bit: 0, key: 'siedlung', band: 'q', abstand_m: 1000, label: 'Siedlungen' },
			{ bit: 1, key: 'hig', band: 'q', abstand_m: 750, label: 'Häuser im Grünen' },
			{ bit: 2, key: 'gebaeude', band: 'q', abstand_m: 300, label: 'Gebäude' },
			{ bit: 3, key: 'nichtwohn', band: 'q', abstand_m: 300, label: 'Nichtwohngebäude' },
			{ bit: 4, key: 'seilbahn_geb', band: 'q', abstand_m: 300, label: 'Seilbahngebäude' }
		],
		fest: [{ bit: 0, key: 'hig_noe', band: 'f', gruppe: 'mensch', label: 'Häuser im Grünen NÖ (Zone)', ausschluss: true }],
		referenz: [{ bit: 0, key: 'rest_roh', band: 'r' }],
		laender: { '3': 'Niederösterreich' },
		siedlung_abstand_je_land: { Niederösterreich: 1200 },
		siedlung_abstand_grenze_m: 1200
	};
	const w = 200;
	const h = 200;
	const n = w * h;
	return new AreaModel(meta, {
		win: { c0: 3000, r0: 4000, c1: 3000 + w, r1: 4000 + h },
		area: { c0: 3010, r0: 4010, c1: 3000 + w - 10, r1: 4000 + h - 10 },
		quellen: new Uint16Array(n),
		fest: new Uint16Array(n),
		land: new Uint16Array(n).fill(3),
		referenz: new Uint16Array(n)
	});
}
