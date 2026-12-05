import proj4 from 'proj4';

/** EPSG:31287 MGI / Austria Lambert, wie im Produzenten. */
export const LAMBERT =
	'+proj=lcc +lat_0=47.5 +lon_0=13.3333333333333 +lat_1=49 +lat_2=46 +x_0=400000 +y_0=400000 ' +
	'+ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs';

const conv = proj4('EPSG:4326', LAMBERT);

export function toLambert(lon: number, lat: number): [number, number] {
	return conv.forward([lon, lat]) as [number, number];
}
export function toLonLat(x: number, y: number): [number, number] {
	return conv.inverse([x, y]) as [number, number];
}

/** WKT für die .prj-Datei im Shapefile-Export (ESRI-Schreibweise). */
export const LAMBERT_PRJ =
	'PROJCS["MGI_Austria_Lambert",GEOGCS["GCS_MGI",DATUM["D_MGI",SPHEROID["Bessel_1841",6377397.155,299.1528128]],' +
	'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Lambert_Conformal_Conic"],' +
	'PARAMETER["False_Easting",400000.0],PARAMETER["False_Northing",400000.0],' +
	'PARAMETER["Central_Meridian",13.33333333333333],PARAMETER["Standard_Parallel_1",49.0],' +
	'PARAMETER["Standard_Parallel_2",46.0],PARAMETER["Latitude_Of_Origin",47.5],UNIT["Meter",1.0]]';

/** Vertrag `flaechenlabor.json` (Produzent: abschichtung). */
export interface LaborMeta {
	schema: string;
	quelle_sha256: string;
	band_schema: string;
	pixel_m: number;
	width: number;
	height: number;
	/** Linke obere Ecke des Gitters (Ost, Nord). */
	origin: [number, number];
	quellen: { bit: number; key: string; band: string; abstand_m: number | null; label: string }[];
	fest: { bit: number; key: string; band: string; gruppe: string; label: string; ausschluss: boolean }[];
	referenz: { bit: number; key: string; band: string }[];
	laender: Record<string, string>;
	siedlung_abstand_je_land: Record<string, number>;
	siedlung_abstand_grenze_m: number;
	/** Bandnamen in Bandreihenfolge des TIF (quellen, fest, land, referenz, hoehe_klasse25, hang, pd). */
	baender?: string[];
	/** Skala je Band: Rohwert × Skala = Wert (hang → %, pd → W/m², hoehe_klasse25 → m). */
	skalen?: Record<string, number>;
	/** Optionale Zusatzdatei (z. B. Gelände), falls das Produkt geteilt werden musste. */
	zusatz?: { datei: string; baender: string[] }[];
}

/** Rechteck im Gesamtgitter, in Zellen (Spalte/Zeile, halboffen). */
export interface CellRect {
	c0: number;
	r0: number;
	c1: number;
	r1: number;
}

export function cellToXY(meta: LaborMeta, c: number, r: number): [number, number] {
	return [meta.origin[0] + c * meta.pixel_m, meta.origin[1] - r * meta.pixel_m];
}
export function xyToCell(meta: LaborMeta, x: number, y: number): [number, number] {
	return [(x - meta.origin[0]) / meta.pixel_m, (meta.origin[1] - y) / meta.pixel_m];
}
