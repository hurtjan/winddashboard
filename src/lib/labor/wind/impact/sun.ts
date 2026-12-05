/**
 * Sonnenstand nach den NOAA-Formeln (Solar Calculation Details / NOAA Solar
 * Calculator, nach Meeus „Astronomical Algorithms“), mit der dort
 * verwendeten Näherung für die atmosphärische Refraktion. Genauigkeit laut
 * NOAA etwa 1′ für Jahre 1800–2100 bei Sonnenhöhen über dem Horizont.
 *
 * Azimut im Uhrzeigersinn ab geographisch Nord. Für das Rechengitter
 * (EPSG:31287) wird um die Meridiankonvergenz gedreht (gridRotDeg).
 */

const RAD = Math.PI / 180;

export interface SunPos {
	/** Sonnenhöhe inkl. Refraktion (Grad) */
	elevation: number;
	/** Azimut ab Nord im Uhrzeigersinn (Grad) */
	azimuth: number;
	/** Deklination (Grad) */
	declination: number;
	/** Zeitgleichung (Minuten) */
	eqTime: number;
}

/** Julianisches Datum aus Unix-Millisekunden (UTC). */
export const julianDay = (ms: number) => ms / 86400000 + 2440587.5;

/** Sonnenstand für einen Zeitpunkt (UTC, Unix-ms) und Ort (Grad, Ost positiv). */
export function sunPosition(ms: number, lat: number, lon: number): SunPos {
	const T = (julianDay(ms) - 2451545) / 36525;
	const L0 = (((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360) + 360) % 360;
	const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
	const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
	const Mr = M * RAD;
	const C = Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) + Math.sin(3 * Mr) * 0.000289;
	const trueLong = L0 + C;
	const omega = 125.04 - 1934.136 * T;
	const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * RAD);
	const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
	const eps = eps0 + 0.00256 * Math.cos(omega * RAD);
	const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD));
	const y = Math.tan((eps / 2) * RAD) ** 2;
	const L0r = L0 * RAD;
	const eqTime =
		(4 / RAD) *
		(y * Math.sin(2 * L0r) -
			2 * e * Math.sin(Mr) +
			4 * e * y * Math.sin(Mr) * Math.cos(2 * L0r) -
			0.5 * y * y * Math.sin(4 * L0r) -
			1.25 * e * e * Math.sin(2 * Mr));
	// Minuten seit Mitternacht UTC
	const dayMs = ((ms % 86400000) + 86400000) % 86400000;
	const tst = (((dayMs / 60000 + eqTime + 4 * lon) % 1440) + 1440) % 1440;
	const ha = tst / 4 < 0 ? tst / 4 + 180 : tst / 4 - 180;
	const latr = lat * RAD;
	const cosZ = Math.min(1, Math.max(-1, Math.sin(latr) * Math.sin(decl) + Math.cos(latr) * Math.cos(decl) * Math.cos(ha * RAD)));
	const zen = Math.acos(cosZ);
	let az: number;
	const den = Math.cos(latr) * Math.sin(zen);
	if (Math.abs(den) > 1e-9) {
		const a = Math.acos(Math.min(1, Math.max(-1, (Math.sin(latr) * Math.cos(zen) - Math.sin(decl)) / den))) / RAD;
		az = ha > 0 ? (a + 180) % 360 : (540 - a) % 360;
	} else az = lat > 0 ? 180 : 0;
	const h = 90 - zen / RAD;
	return { elevation: h + refraction(h), azimuth: az, declination: decl / RAD, eqTime };
}

/** Refraktion (Grad) nach NOAA, Eingabe ungebrochene Höhe in Grad. */
export function refraction(h: number): number {
	if (h > 85) return 0;
	const t = Math.tan(h * RAD);
	let s: number;
	if (h > 5) s = 58.1 / t - 0.07 / t ** 3 + 0.000086 / t ** 5;
	else if (h > -0.575) s = 1735 + h * (-518.2 + h * (103.4 + h * (-12.79 + h * 0.711)));
	else s = -20.772 / t;
	return s / 3600;
}

/**
 * Sonnentabelle eines Jahres: alle Zeitschritte mit Sonnenhöhe ≥ minElev,
 * als Einheitsvektor zur Sonne im Gitter (x Ost, y Nord, z oben).
 */
export interface SunTable {
	n: number;
	sx: Float32Array;
	sy: Float32Array;
	sz: Float32Array;
	/** Tag des Jahres (0-basiert, UTC) */
	day: Uint16Array;
	/** Minute des Tages (UTC) */
	minute: Uint16Array;
	stepMin: number;
	days: number;
}

/**
 * gridRotDeg: Winkel von Gitter-Nord zu geographisch Nord (Meridiankonvergenz,
 * positiv = geographisch Nord liegt im Gitter östlich von Gitter-Nord).
 */
export function sunTable(lat: number, lon: number, year = 2026, stepMin = 5, minElev = 3, gridRotDeg = 0): SunTable {
	const t0 = Date.UTC(year, 0, 1);
	const days = Math.round((Date.UTC(year + 1, 0, 1) - t0) / 86400000);
	const steps = (days * 1440) / stepMin;
	const sx: number[] = [], sy: number[] = [], sz: number[] = [], day: number[] = [], minute: number[] = [];
	for (let i = 0; i < steps; i++) {
		const min = i * stepMin;
		const p = sunPosition(t0 + min * 60000, lat, lon);
		if (p.elevation < minElev) continue;
		const h = p.elevation * RAD;
		const a = (p.azimuth + gridRotDeg) * RAD;
		sx.push(Math.sin(a) * Math.cos(h));
		sy.push(Math.cos(a) * Math.cos(h));
		sz.push(Math.sin(h));
		day.push(Math.floor(min / 1440));
		minute.push(min % 1440);
	}
	return {
		n: sx.length,
		sx: Float32Array.from(sx),
		sy: Float32Array.from(sy),
		sz: Float32Array.from(sz),
		day: Uint16Array.from(day),
		minute: Uint16Array.from(minute),
		stepMin,
		days
	};
}
