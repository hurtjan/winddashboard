import type { Request, RequestBody, Response } from './protocol';

type Handler = (msg: Response) => void;

/**
 * Dünne Hülle um den Worker: vergibt Auftragsnummern und verwirft Antworten
 * auf überholte Aufträge.
 */
export class LaborClient {
	private worker: Worker;
	private job = 0;
	private handlers = new Set<Handler>();
	/** zuletzt vergebene Nummer je Auftragsart */
	private latest: Record<string, number> = {};

	constructor() {
		this.worker = new Worker(new URL('./labor.worker.ts', import.meta.url), { type: 'module' });
		this.worker.onmessage = (ev: MessageEvent<Response>) => {
			const m = ev.data;
			// Nur laufende Rechnungen verdrängen sich gegenseitig.
			const kind = m.type === 'result' ? 'compute' : m.type === 'wind-progress' ? 'wind-optimize' : m.type === 'wind-eval' ? 'wind-eval' : null;
			if (kind && m.job < (this.latest[kind] ?? 0)) return; // überholt
			for (const h of this.handlers) h(m);
		};
	}

	on(h: Handler): () => void {
		this.handlers.add(h);
		return () => this.handlers.delete(h);
	}

	/** Schickt einen Auftrag; `job` wird hier vergeben. */
	send(msg: RequestBody): number {
		const job = ++this.job;
		const full = { ...(msg as object), job } as Request;
		this.latest[full.type] = job;
		this.worker.postMessage(full);
		return job;
	}

	/** Wartet auf die Antwort zu genau diesem Auftrag. */
	request<R extends Response['type']>(msg: RequestBody, type: R): Promise<Extract<Response, { type: R }>> {
		return new Promise((resolve, reject) => {
			let job = -1;
			const off = this.on((m) => {
				if (m.type === 'error' && (m.job === job || m.job === 0)) {
					off();
					reject(new Error(m.message));
				} else if (m.type === type && m.job === job) {
					off();
					resolve(m as Extract<Response, { type: R }>);
				}
			});
			job = this.send(msg);
		});
	}

	/** zuletzt vergebene Auftragsnummer (alles danach Gesendete ist neuer) */
	get lastJob(): number {
		return this.job;
	}

	terminate() {
		this.worker.terminate();
	}
}
