/// <reference lib="webworker" />
/**
 * Worker des Labors: hält das Fenster des Arbeitsgebiets als Typed Arrays und
 * rechnet dort. Aufträge tragen eine Nummer; kommt während einer Rechnung ein
 * neuerer Auftrag, bricht die alte zwischen zwei Stufen ab („neuester gewinnt").
 */
import { fromUrl, type GeoTIFF } from 'geotiff';
import { bandSkala, hangSkalaAlt, type RasterBand } from '../core/scaled';
import type { LaborMeta, CellRect } from '../core/grid';
import { AreaModel, type Edit, type Params } from '../core/model';
import type { Request, Response } from './protocol';

let meta: LaborMeta | null = null;
let tiff: GeoTIFF | null = null;
let model: AreaModel | null = null;
let latestJob = 0;

const post = (msg: Response, transfer: Transferable[] = []) =>
	(self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

/** Gibt die Ereignisschleife frei, damit neuere Aufträge ankommen können. */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

async function readWindow(win: CellRect, file: GeoTIFF | null = tiff): Promise<Uint16Array[]> {
	if (!file || !meta) throw new Error('nicht initialisiert');
	const img = await file.getImage();
	// Teil außerhalb des Gesamtgitters mit 0 auffüllen
	const c0 = Math.max(0, win.c0);
	const r0 = Math.max(0, win.r0);
	const c1 = Math.min(meta.width, win.c1);
	const r1 = Math.min(meta.height, win.r1);
	const rasters = (await img.readRasters({ window: [c0, r0, c1, r1], interleave: false })) as unknown as Uint16Array[];
	const w = win.c1 - win.c0;
	const h = win.r1 - win.r0;
	if (c0 === win.c0 && r0 === win.r0 && c1 === win.c1 && r1 === win.r1) return rasters.map((r) => new Uint16Array(r));
	return rasters.map((r) => {
		const out = new Uint16Array(w * h);
		const iw = c1 - c0;
		for (let y = r0; y < r1; y++) out.set(r.subarray((y - r0) * iw, (y - r0 + 1) * iw), (y - win.r0) * w + (c0 - win.c0));
		return out;
	});
}

/** Weitere Dateien des Produkts (Zusatz, Übergangsdateien), relativ zur JSON. */
let metaBase = '';
const files = new Map<string, Promise<GeoTIFF>>();
const openFile = (name: string) => {
	let f = files.get(name);
	if (!f) {
		f = fromUrl(new URL(name, metaBase).href, { allowFullFile: false });
		files.set(name, f);
	}
	return f;
};

/**
 * Bänder des Fensters nach Namen (flaechenlabor.json `baender`, ggf.
 * `zusatz[].baender` in einer eigenen Datei). Fehlt ein Band: undefined.
 */
async function readNamed(win: CellRect): Promise<Record<string, Uint16Array>> {
	const m = meta!;
	const out: Record<string, Uint16Array> = {};
	const main = await readWindow(win);
	const names = m.baender ?? ['quellen', 'fest', 'land', 'referenz'];
	names.forEach((n, i) => {
		if (main[i]) out[n] = main[i];
	});
	for (const z of m.zusatz ?? []) {
		try {
			const bands = await readWindow(win, await openFile(z.datei));
			z.baender.forEach((n, i) => {
				if (bands[i]) out[n] = bands[i];
			});
		} catch {
			// Zusatzdatei fehlt: nur die festen Bits gelten
		}
	}
	return out;
}

/** Hang auf Prozent × 100 bringen (Skala 0,01 = schon so gespeichert). */
function hangToPct100(raw: Uint16Array, skala: number): Uint16Array {
	if (Math.abs(skala - 0.01) < 1e-12) return raw;
	const out = new Uint16Array(raw.length);
	for (let i = 0; i < raw.length; i++) out[i] = raw[i] === 0 ? 0 : Math.min(65535, Math.max(1, Math.round(raw[i] * skala * 100)));
	return out;
}

/**
 * Übergang für das alte Produkt sandbox.*: Hangneigung aus sandbox_wind.tif
 * (Band 4, 100-m-Zellen auf das 25-m-Fenster abgebildet), Windleistungsdichte
 * aus `pd_datei`. Entfällt, sobald überall flaechenlabor.* liegt.
 */
async function readHangAlt(win: CellRect): Promise<Uint16Array | undefined> {
	try {
		if (!meta) return undefined;
		const windTiff = await openFile('sandbox_wind.tif');
		const img = await windTiff.getImage();
		if (img.getSamplesPerPixel() < 4) return undefined;
		const f = Math.round(100 / meta.pixel_m); // 4 Zellen je 100 m
		const W = img.getWidth();
		const H = img.getHeight();
		const wc0 = Math.max(0, Math.floor(win.c0 / f));
		const wr0 = Math.max(0, Math.floor(win.r0 / f));
		const wc1 = Math.min(W, Math.ceil(win.c1 / f));
		const wr1 = Math.min(H, Math.ceil(win.r1 / f));
		if (wc1 <= wc0 || wr1 <= wr0) return undefined;
		const [band] = (await img.readRasters({ window: [wc0, wr0, wc1, wr1], samples: [3], interleave: false })) as unknown as RasterBand[];
		let sk = 1;
		if (!(band instanceof Float32Array)) {
			try {
				const j = (await (await fetch(new URL('sandbox_wind.json', metaBase).href)).json()) as { skalen?: Record<string, number> };
				sk = hangSkalaAlt(j.skalen);
			} catch {
				sk = hangSkalaAlt(undefined);
			}
		}
		const ww = wc1 - wc0;
		const w = win.c1 - win.c0;
		const h = win.r1 - win.r0;
		const out = new Uint16Array(w * h);
		for (let y = 0; y < h; y++) {
			const wr = Math.floor((win.r0 + y) / f) - wr0;
			if (wr < 0 || wr >= wr1 - wr0) continue;
			for (let x = 0; x < w; x++) {
				const wc = Math.floor((win.c0 + x) / f) - wc0;
				if (wc < 0 || wc >= ww) continue;
				const v = band[wr * ww + wc] * sk;
				out[y * w + x] = Number.isFinite(v) && v > 0 ? Math.min(65535, Math.round(v * 100)) : 0;
			}
		}
		return out;
	} catch {
		return undefined;
	}
}
async function readPdAlt(win: CellRect): Promise<Uint16Array | undefined> {
	const name = (meta as { pd_datei?: string } | null)?.pd_datei;
	if (!name) return undefined;
	try {
		return (await readWindow(win, await openFile(name)))[0];
	} catch {
		return undefined;
	}
}

self.onmessage = async (ev: MessageEvent<Request>) => {
	const msg = ev.data;
	try {
		switch (msg.type) {
			case 'init': {
				meta = (await (await fetch(msg.metaUrl)).json()) as LaborMeta;
				metaBase = new URL(msg.metaUrl, self.location.href).href;
				tiff = await fromUrl(msg.tifUrl, { allowFullFile: false });
				post({ type: 'ready', job: msg.job, meta });
				break;
			}
			case 'area': {
				latestJob = msg.job;
				const t0 = performance.now();
				const b = await readNamed(msg.win);
				let hang = b.hang ? hangToPct100(b.hang, bandSkala(meta!.skalen, 'hang')) : undefined;
				let pd = b.pd;
				// Übergang: altes Produkt ohne Bänder hang/pd
				if (!hang) hang = await readHangAlt(msg.win);
				if (!pd) pd = (await readPdAlt(msg.win)) ?? b.pd150_dz;
				const { quellen, fest, land, referenz } = b;
				const hoehe = b.hoehe_klasse25;
				const t1 = performance.now();
				model = new AreaModel(meta!, { win: msg.win, area: msg.area, quellen, fest, land, referenz, hoehe, hang, pd });
				post({ type: 'loaded', job: msg.job, ms: t1 - t0, cells: (msg.win.c1 - msg.win.c0) * (msg.win.r1 - msg.win.r0) });
				break;
			}
			case 'compute': {
				latestJob = Math.max(latestJob, msg.job);
				await tick(); // neuere Aufträge in der Warteschlange zuerst sehen
				if (msg.job < latestJob || !model) return;
				const t0 = performance.now();
				const res = await model.compute(msg.params as Params, msg.edits as Edit[], () => msg.job < latestJob, tick);
				if (!res) return;
				res.timings.gesamt = performance.now() - t0;
				post({ type: 'result', job: msg.job, result: res }, res.pieces.map((p) => p.rgba.buffer));
				break;
			}
			case 'pick': {
				let id = 0;
				if (model?.labels) {
					const [cx, cy] = model.toWin(msg.x, msg.y);
					const c = Math.floor(cx);
					const r = Math.floor(cy);
					if (c >= 0 && r >= 0 && c < model.w && r < model.h) id = model.labels[r * model.w + c];
				}
				post({ type: 'pick', job: msg.job, id });
				break;
			}
			case 'pick-source': {
				post({ type: 'pick-source', job: msg.job, hit: model?.pickSource(msg.x, msg.y) ?? null });
				break;
			}
			case 'polygons': {
				const polys = model?.polygons(msg.ids ?? null) ?? [];
				post({ type: 'polygons', job: msg.job, polys });
				break;
			}
			case 'cancel': {
				latestJob = Math.max(latestJob, msg.job);
				break;
			}
		}
	} catch (err) {
		post({ type: 'error', job: msg.job, message: String((err as Error)?.stack ?? err) });
	}
};
