/**
 * GeoTIFF per HTTP-Range, ohne HTTP-Cache des Browsers.
 *
 * Grund: Chrome lieferte beim zweiten Öffnen (Link erneut geöffnet, gleiche
 * Datei schon im Cache) für eine Range-Anfrage aus dem Cache einen leeren
 * Körper (Status 206, 0 Byte). geotiff entpackt das dann mit „buffer error“
 * und das Windradlabor startete nicht (beobachtet am Handy und am Desktop,
 * lokal und auf GitHub Pages). Mit `cache: 'no-store'` geht jede Anfrage ans
 * Netz; die Datenmenge je Gebiet ist klein (< 1 MB).
 */
import { BaseClient, BaseResponse, fromCustomClient, type GeoTIFF } from 'geotiff';

class NoStoreResponse extends BaseResponse {
	constructor(
		private r: Response,
		private data: ArrayBuffer
	) {
		super();
	}
	get status() {
		return this.r.status;
	}
	getHeader(name: string) {
		return this.r.headers.get(name) || undefined;
	}
	async getData() {
		return this.data;
	}
}

/** Länge laut Content-Range (206) oder null */
export function expectedLength(contentRange: string | null): number | null {
	const m = contentRange?.match(/bytes\s+(\d+)-(\d+)\//);
	return m ? +m[2] - +m[1] + 1 : null;
}

class NoStoreClient extends BaseClient {
	async request({ headers, signal }: { headers?: HeadersInit; signal?: AbortSignal } = {}) {
		for (let attempt = 0; ; attempt++) {
			const r = await fetch(this.url, { headers, signal, cache: 'no-store' });
			const data = await r.arrayBuffer();
			const want = r.status === 206 ? expectedLength(r.headers.get('content-range')) : null;
			// unvollständige Antwort: einmal neu anfragen
			if (want !== null && data.byteLength !== want && attempt < 2) continue;
			return new NoStoreResponse(r, data);
		}
	}
}

export function openTiff(url: string): Promise<GeoTIFF> {
	return fromCustomClient(new NoStoreClient(url) as unknown as BaseClient, { allowFullFile: false });
}
