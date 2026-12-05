/**
 * Nachlaufmodelle: relatives Geschwindigkeitsdefizit Δu/u an einem Punkt
 * im Abstand x stromab und r quer zur Achse einer Anlage mit Durchmesser D
 * und Schubbeiwert Ct.
 *
 * Gauß (Standard): Bastankhah & Porté-Agel (2014), Renewable Energy 70,
 *   Δu/u = (1 − √(1 − Ct / (8 (σ/D)²))) · exp(−r² / (2σ²)),
 *   σ/D = k*·x/D + ε, ε = 0,2·√β, β = ½ (1 + √(1−Ct)) / √(1−Ct).
 *   k* = 0,3837·TI + 0,003678 (Niayifar & Porté-Agel 2016; Werte wie
 *   PyWake `Niayifar_PorteAgel_2016`).
 *   Nahe der Anlage (Wurzel negativ, bei Ct 0,8 bis ca. 1,5 D) wird der
 *   Ausdruck wie in PyWake bei 100 % Defizit gekappt; der Optimierer hält
 *   ohnehin mindestens einen Rotordurchmesser Abstand.
 *
 * Jensen/Park (Vergleich): Jensen 1983, Katić, Højstrup & Jensen 1986,
 *   Δu/u = (1 − √(1−Ct)) · (D / (D + 2kx))² · Überdeckung, k = 0,075 (WAsP,
 *   an Land). Überdeckung = Anteil der Rotorfläche im Nachlaufkreis.
 *
 * Überlagerung mehrerer Nachläufe: lineare Summe der Defizite, gekappt bei
 * 100 % (PyWake `LinearSum`, Vorgabe von PropagateDownwind und
 * All2AllIterative). Die Wurzel der Quadratsumme (FLORIS `sosfs`) bleibt als
 * Einstellung `superposition: 'quadratisch'` zum Vergleich. Ausgewertet in
 * der Rotormitte (ohne Mittelung über die Fläche).
 */

export function gaussDeficit(x: number, r2: number, D: number, ct: number, ti: number): number {
	if (x <= 0 || ct <= 0) return 0;
	const kstar = 0.3837 * ti + 0.003678;
	const c = Math.min(ct, 0.999);
	const s1 = Math.sqrt(1 - c);
	const beta = (0.5 * (1 + s1)) / s1;
	const sD = (kstar * x) / D + 0.2 * Math.sqrt(beta);
	const sigma = sD * D;
	if (r2 > 16 * sigma * sigma) return 0;
	const arg = 1 - ct / (8 * sD * sD);
	const centre = arg > 0 ? 1 - Math.sqrt(arg) : 1;
	return centre * Math.exp(-r2 / (2 * sigma * sigma));
}

/** Anteil eines Kreises (Radius a) innerhalb eines Kreises (Radius b), Mittelpunktsabstand d. */
function overlapFraction(a: number, b: number, d: number): number {
	if (d >= a + b) return 0;
	if (d <= b - a) return 1;
	if (d <= a - b) return (b * b) / (a * a);
	const a2 = a * a;
	const b2 = b * b;
	const p1 = a2 * Math.acos(Math.min(1, Math.max(-1, (d * d + a2 - b2) / (2 * d * a))));
	const p2 = b2 * Math.acos(Math.min(1, Math.max(-1, (d * d + b2 - a2) / (2 * d * b))));
	const p3 = 0.5 * Math.sqrt(Math.max(0, (-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b)));
	return (p1 + p2 - p3) / (Math.PI * a2);
}

export const JENSEN_K = 0.075;

export function jensenDeficit(x: number, r2: number, D: number, ct: number): number {
	if (x <= 0 || ct <= 0) return 0;
	const rw = D / 2 + JENSEN_K * x;
	const ov = overlapFraction(D / 2, rw, Math.sqrt(r2));
	if (ov <= 0) return 0;
	const base = (1 - Math.sqrt(1 - Math.min(ct, 0.999))) * (D / (D + 2 * JENSEN_K * x)) ** 2;
	return base * ov;
}
