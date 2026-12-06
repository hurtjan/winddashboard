/** Texte zum Zuschnitt auf gewidmete Windkraftzonen (Flächenlabor-Auswahl und Windradlabor). */
import type { ZoneInfo } from '../wind/types';

const km2 = (v: number) => v.toLocaleString('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function zoneText(z: ZoneInfo): { cut: string; hint: string | null; warn: string | null } {
	const lost = Math.max(0, z.selKm2 - z.zoneKm2);
	const cut = `${km2(z.zoneKm2)} von ${km2(z.selKm2)} km² in gewidmeten Zonen · fällt weg: ${km2(lost)} km²`;
	const without = z.laender.filter((l) => !l.covered && l.selKm2 > 0).map((l) => l.name);
	const hint = without.length
		? `${without.join(', ')}: keine gewidmeten Zonen in den Daten (abgedeckt sind NÖ, Stmk, Sbg, Bgld, Ktn) – dort fällt die Fläche ganz weg.`
		: null;
	const warn = !z.hasBit ? 'Dieser Datenstand enthält keine Windkraftzonen.' : z.zoneKm2 <= 0 && z.selKm2 > 0 ? 'In den gewählten Flächen liegt keine gewidmete Zone.' : null;
	return { cut, hint, warn };
}
