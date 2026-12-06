/**
 * Varianten im Windradlabor: Speichern, Benennen (A, B, C …), Kennzahlen und
 * Einstellungen in Kurzform. Reine Funktionen (Tests: variants.test.ts).
 */
import { DEFAULT_NOISE_LIMIT, type Evaluation, type Turbine, type Variant, type VariantMetrics, type WindSettings } from '../wind/types';

/** A … Z, dann AA, AB … (erster freier Name) */
export function nextName(vs: Variant[]): string {
	const used = new Set(vs.map((v) => v.name));
	for (let i = 0; ; i++) {
		let n = '';
		let k = i;
		do {
			n = String.fromCharCode(65 + (k % 26)) + n;
			k = Math.floor(k / 26) - 1;
		} while (k >= 0);
		if (!used.has(n)) return n;
	}
}

export function metricsOf(ev: Evaluation): VariantMetrics {
	return {
		n: ev.count,
		netGWh: ev.netGWh,
		lossPct: ev.lossPct,
		surplus: ev.economy?.surplus ?? null,
		coverage: ev.economy?.coverage ?? null,
		noiseS: ev.noise?.siedlung ?? null,
		noiseH: ev.noise?.hig ?? null
	};
}

const f0 = (v: number) => v.toLocaleString('de-AT', { maximumFractionDigits: 1 });

/** Einstellungen in Kurzform für die Vergleichstabelle */
export function settingsShort(w: WindSettings, extra: { budgetMs?: number; method?: string; muster?: string } = {}): string {
	const p: string[] = [];
	if (extra.muster) p.push(`Muster ${extra.muster}`);
	else if (extra.method) p.push(extra.method);
	p.push(w.freeSpacing ? `frei ≥ ${f0(w.minSpacingD)} D` : `${(w.spacingRule ?? 'rose') === 'rose' ? 'Rose' : 'Ellipse'} ${f0(w.spacingAlong)}/${f0(w.spacingAcross)} D`);
	if (w.economy) p.push(`${w.economy.minFlh} h`);
	if ((w.edgeMarginM ?? 0) > 0) p.push(`Rand ${w.edgeMarginM} m`);
	const lg = w.laermGrenze ?? DEFAULT_NOISE_LIMIT;
	const l = [lg.siedlungAn ? `S ${lg.siedlung}` : '', lg.higAn ? `HiG ${lg.hig}` : ''].filter(Boolean);
	if (l.length) p.push(`Lärm ${l.join('/')}`);
	if (w.superposition === 'linear') p.push('linear');
	if (w.zonen) p.push('Zonen');
	if (extra.budgetMs) p.push(`${Math.round(extra.budgetMs / 1000)} s`);
	return p.join(' · ');
}

let seq = 0;
export function makeVariant(
	vs: Variant[],
	turbines: Turbine[],
	source: Variant['source'],
	settings: string,
	metrics: VariantMetrics | null
): Variant {
	return {
		id: `v${Date.now().toString(36)}${(seq++).toString(36)}`,
		name: nextName(vs),
		source,
		created: new Date().toISOString(),
		turbines: turbines.filter((t) => !t.existing).map((t) => ({ ...t })),
		settings,
		metrics
	};
}

/** Gleiche Belegung (auf den Meter)? Dann nicht doppelt speichern. */
export function sameTurbines(a: Turbine[], b: Turbine[]): boolean {
	const k = (ts: Turbine[]) =>
		ts
			.filter((t) => !t.existing)
			.map((t) => `${Math.round(t.x)},${Math.round(t.y)}`)
			.sort()
			.join(';');
	return k(a) === k(b);
}
