import { DATA_BASE } from '$lib/config/staticBuild';
import { PMTiles } from 'pmtiles';

/**
 * MapLibre-Protokoll `wdstatic://<kachelsatz>/{z}/{x}/{y}` für die statische
 * Testversion. Jeder Kachelsatz liegt als eine oder mehrere PMTiles-Dateien
 * unter `<base>/tiles/`; `tiles/index.json` sagt, welche Datei welche
 * Zoomstufen enthält. Aufgeteilt wird, weil GitHub Pages keine Datei über
 * 100 MB annimmt (scripts/static/build_static.sh).
 */
/** x0/x1: Spaltenbereich, nur bei Teilen mit genau einer Zoomstufe. */
type Part = { file: string; minzoom: number; maxzoom: number; x0?: number; x1?: number };

let manifest: Promise<Record<string, Part[]>> | null = null;
const files = new Map<string, PMTiles>();
let registered = false;

// 1×1 transparentes PNG für fehlende Rasterkacheln.
const EMPTY_PNG = Uint8Array.from(
	atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
	(c) => c.charCodeAt(0)
);

function root(): string {
	return `${location.origin}${DATA_BASE}/tiles/`;
}

export async function staticTile(url: string, signal?: AbortSignal): Promise<Uint8Array> {
	const m = /^wdstatic:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)/.exec(url);
	if (!m) throw new Error(`Ungültige Kachel-URL ${url}`);
	const [, id, zs, xs, ys] = m;
	const z = +zs, x = +xs, y = +ys;
	manifest ??= fetch(root() + 'index.json').then((r) => r.json());
	const part = (await manifest)[id]?.find(
		(p) => z >= p.minzoom && z <= p.maxzoom && (p.x0 === undefined || (x >= p.x0 && x <= p.x1!))
	);
	const isPng = id.includes('classification');
	if (!part) return isPng ? EMPTY_PNG : new Uint8Array(0);
	let pm = files.get(part.file);
	if (!pm) files.set(part.file, (pm = new PMTiles(root() + part.file)));
	const r = await pm.getZxy(z, x, y, signal);
	if (!r) return isPng ? EMPTY_PNG : new Uint8Array(0);
	return new Uint8Array(r.data);
}

export function registerStaticTiles(maplibregl: { addProtocol: (name: string, fn: any) => void }): void {
	if (registered) return;
	registered = true;
	maplibregl.addProtocol('wdstatic', async (params: { url: string }, ac: AbortController) => ({
		data: await staticTile(params.url, ac?.signal)
	}));
}
