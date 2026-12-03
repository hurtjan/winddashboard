/**
 * Nur im Entwicklungsserver: Kacheln aus den lokal gebauten MBTiles unter
 * scripts/raster/ statt vom Kachelserver.
 *
 * Neue Lieferungen bekommen eine neue Kachelsatz-ID (z. B. `_v4`), die es auf
 * dem Kachelserver erst nach dem Hochladen gibt. Damit man die Lieferung vorher
 * im Browser prüfen kann, liefert `npm run dev` diese IDs aus den lokalen
 * Dateien. Lokal heißen sie ohne Versionsteil, wie die build_*_tiles.py sie
 * schreiben (`windkraft_possible_zones_v4_1km` → `windkraft_possible_zones_1km`).
 * Gibt es die Datei nicht, geht die Anfrage wie gewohnt an den Kachelserver.
 * Achtung: das gilt für jede Versionsnummer, auch `_v3` zeigt dann die lokale
 * (neue) Datei. Die App fragt aber nur die aktuelle ID an.
 *
 * Wird nur per dynamischem Import innerhalb von `if (dev)` geladen und landet
 * so nicht im Produktions-Bundle (node:sqlite gibt es auf Workers nicht).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

type Db = { prepare(sql: string): { get(...args: unknown[]): unknown } };
const open = new Map<string, Db | null>();

async function database(tileset: string): Promise<Db | null> {
	if (open.has(tileset)) return open.get(tileset)!;
	const local = tileset.replace(/_v\d+(?=_|$)/, '');
	const file = join(process.cwd(), 'scripts/raster', `${local}.mbtiles`);
	let db: Db | null = null;
	if (local !== tileset && existsSync(file)) {
		const { DatabaseSync } = await import('node:sqlite');
		db = new DatabaseSync(file, { readOnly: true }) as unknown as Db;
	}
	open.set(tileset, db);
	return db;
}

/**
 * Kachel aus der lokalen MBTiles-Datei, `undefined` wenn es für diesen
 * Kachelsatz keine lokale Datei gibt, `null` für eine leere Kachel.
 */
export async function localTile(path: string): Promise<Uint8Array | null | undefined> {
	const m = path.match(/^data\/([a-z0-9_]+)\/(\d+)\/(\d+)\/(\d+)\.pbf$/);
	if (!m) return undefined;
	const db = await database(m[1]);
	if (!db) return undefined;
	const z = Number(m[2]);
	const x = Number(m[3]);
	const y = (1 << z) - 1 - Number(m[4]); // MBTiles zählt Zeilen von unten (TMS)
	const row = db
		.prepare('select tile_data from tiles where zoom_level = ? and tile_column = ? and tile_row = ?')
		.get(z, x, y) as { tile_data: Uint8Array } | undefined;
	return row ? row.tile_data : null;
}
