/**
 * Statische Testversion (GitHub Pages): `PUBLIC_STATIC_TILES=1 npm run build:static`.
 * Gesetzt über `define` in vite.config.ts. Dann kommen alle Kacheln aus
 * PMTiles-Dateien des Builds (src/lib/static/tileProtocol.ts), die
 * Bestandsanlagen aus OpenStreetMap statt aus dem lizenzierten Datensatz, und
 * alles, was einen Server des Dashboards braucht (Regions-API, Suche,
 * Gemeindeseiten, Statistik), ist abgeschaltet.
 */
declare const __STATIC_BUILD__: boolean | undefined;
export const STATIC_BUILD: boolean = typeof __STATIC_BUILD__ !== 'undefined' && !!__STATIC_BUILD__;

/** OSM-Windräder (WGS84-GeoJSON), nur im statischen Build vorhanden. */
export const OSM_TURBINES_PATH = '/data/osm_turbines.json';

declare const __STATIC_DATA_BASE__: string | undefined;
/**
 * Wurzel der geteilten Daten: Kacheln (`/tiles`), Kartendaten (`/data`) und
 * Labordaten (`/labor-data`). Normal gleich dem Basispfad der Seite; die
 * Vorschau unter `/iqopi-wk-test/flaechenlabor-pr/` nimmt sie von der Hauptseite
 * (`STATIC_DATA_BASE=/iqopi-wk-test`), damit die Daten nur einmal im Repository liegen.
 */
export const DATA_BASE: string = (typeof __STATIC_DATA_BASE__ !== 'undefined' ? __STATIC_DATA_BASE__ : '').replace(/\/+$/, '');

declare const __STATIC_WATERMARK__: string | undefined;
/** Text des Entwurfs-Wasserzeichens (statische Testversion). */
export const WATERMARK: string = (typeof __STATIC_WATERMARK__ !== 'undefined' && __STATIC_WATERMARK__) || 'ENTWURF';
