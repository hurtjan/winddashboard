import { toLambert, type CellRect } from '../core/grid';

/** Nur die Gitterkonstanten aus flaechenlabor.json (reicht für die Gebietswahl). */
export interface GridConsts {
	pixel_m: number;
	width: number;
	height: number;
	origin: [number, number];
}

export { MAX_AREA_KM2 } from "../state.svelte";
import { MAX_AREA_KM2 } from "../state.svelte";
/** Rechteck erst ab dieser Zoomstufe: ein 20×20-km-Gebiet füllt dann einen guten Teil des Bildschirms. */
export const MIN_SELECT_ZOOM = 10;
export const zoomHint = (z: number) =>
	`Bitte weiter hineinzoomen (Zoomstufe ${z.toFixed(1).replace('.', ',')} von mindestens ${MIN_SELECT_ZOOM})`;

/** Zellrechteck (25-m-Gesamtgitter) aus zwei lon/lat-Ecken. */
export function rectFromLonLat(g: GridConsts, a: [number, number], b: [number, number]): CellRect | null {
	const corners = [a, b, [a[0], b[1]], [b[0], a[1]]].map(([lon, lat]) => toLambert(lon, lat));
	const xs = corners.map((c) => c[0]);
	const ys = corners.map((c) => c[1]);
	const p = g.pixel_m;
	const c0 = Math.floor((Math.min(...xs) - g.origin[0]) / p);
	const c1 = Math.ceil((Math.max(...xs) - g.origin[0]) / p);
	const r0 = Math.floor((g.origin[1] - Math.max(...ys)) / p);
	const r1 = Math.ceil((g.origin[1] - Math.min(...ys)) / p);
	const r = { c0: Math.max(0, c0), r0: Math.max(0, r0), c1: Math.min(g.width, c1), r1: Math.min(g.height, r1) };
	return r.c1 > r.c0 && r.r1 > r.r0 ? r : null;
}
export const rectKm2 = (g: GridConsts, r: CellRect) => ((r.c1 - r.c0) * (r.r1 - r.r0) * g.pixel_m * g.pixel_m) / 1e6;
/** Zu klein zum Rechnen (weniger als 8 Zellen breit oder hoch). */
export const rectTooSmall = (r: CellRect) => r.c1 - r.c0 < 8 || r.r1 - r.r0 < 8;
