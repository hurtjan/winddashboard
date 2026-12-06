/// <reference lib="webworker" />
/**
 * Worker des Labors: hält das Fenster des Arbeitsgebiets als Typed Arrays und
 * rechnet dort. Aufträge tragen eine Nummer; kommt während einer Rechnung ein
 * neuerer Auftrag, bricht die alte zwischen zwei Stufen ab („neuester gewinnt").
 */
import type { GeoTIFF } from 'geotiff';
import { openTiff } from '../core/rangeTiff';
import { bandSkala } from '../core/scaled';
import type { LaborMeta, CellRect } from '../core/grid';
import { AreaModel, type Edit, type Params } from '../core/model';
import { WindModel, ECONOMY_PRESETS } from '../wind/windmodel';
import { ImpactModel } from '../wind/impact/field';
import { Background, BG_FILE, bgBandIndex, type BgMeta } from '../wind/impact/background';
import type { Request, Response } from './protocol';

let meta: LaborMeta | null = null;
let tiff: GeoTIFF | null = null;
let model: AreaModel | null = null;
let wind: WindModel | null = null;
let latestJob = 0;
let impact: ImpactModel | null = null;
/** eigener Zähler für Lärm/Schatten, damit sie die Optimierung nicht abbrechen */
let latestImpact = 0;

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

/** Zusatzdateien des Produkts (`zusatz`), relativ zur JSON. */
let metaBase = '';
const files = new Map<string, Promise<GeoTIFF>>();
const openFile = (name: string) => {
	let f = files.get(name);
	if (!f) {
		f = openTiff(new URL(name, metaBase).href);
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

/** Hintergrundlärm: Metadaten (null = Datei fehlt) und Fenster je Band, für das aktuelle Impact-Modell */
let bgMeta: Promise<BgMeta | null> | null = null;
let bgFor: ImpactModel | null = null;
const bgBands = new Map<number, Promise<Background | null>>();

/**
 * Lädt das Band zum Wind `ws` (nur das Fenster des Gebiets samt Rand, per Range) und setzt es im Modell.
 * Je Windfall eine eigene Datei (`dateien` in der JSON, einbandig); ältere Ausgabe: ein Band je Windfall in einer Datei.
 * Fehlschlag wird nicht gemerkt: der nächste Auftrag versucht es neu. `onLoad` meldet, dass (neu) geladen wird.
 */
async function loadBackground(im: ImpactModel, ws: number, onLoad?: () => void) {
	if (bgFor !== im) {
		bgFor = im;
		bgBands.clear();
	}
	bgMeta ??= fetch(new URL(`${BG_FILE}.json`, metaBase).href, { cache: 'no-cache' })
		.then((r) => (r.ok ? (r.json() as Promise<BgMeta>) : null))
		.catch(() => null);
	const m = await bgMeta;
	if (!m) {
		bgMeta = null;
		im.background = null;
		im.backgroundId = '';
		im.backgroundError = 'hintergrund_l95.json nicht erreichbar';
		return;
	}
	const band = bgBandIndex(ws, m.windfaelle_m_s_nabe_150m);
	const file = m.dateien?.[band] ?? `${BG_FILE}.tif`;
	const sample = m.dateien?.[band] ? 0 : band;
	let p = bgBands.get(band);
	if (!p) {
		onLoad?.();
		p = (async () => {
			const g = im.grid(25);
			const px = m.pixel_m;
			const c0 = Math.max(0, Math.floor((g.x0 - m.origin[0]) / px) - 1);
			const c1 = Math.min(m.width, Math.ceil((g.x0 + g.w * g.cs - m.origin[0]) / px) + 1);
			const r0 = Math.max(0, Math.floor((m.origin[1] - g.y0) / px) - 1);
			const r1 = Math.min(m.height, Math.ceil((m.origin[1] - (g.y0 - g.h * g.cs)) / px) + 1);
			if (c1 <= c0 || r1 <= r0) return null;
			const img = await (await openFile(file)).getImage();
			const ras = (await img.readRasters({ window: [c0, r0, c1, r1], samples: [sample], interleave: false })) as unknown as Uint8Array[];
			return new Background(m, band, c0, r0, c1 - c0, r1 - r0, new Uint8Array(ras[0]));
		})();
		bgBands.set(band, p);
	}
	try {
		const bg = await p;
		im.background = bg ? (x, y) => bg.at(x, y) : null;
		im.backgroundId = bg ? bg.bandName : '';
		im.backgroundError = bg ? '' : 'Gebiet außerhalb der Hintergrundkarte';
	} catch (e) {
		// nicht merken: beim nächsten Mal neu öffnen und lesen
		if (bgBands.get(band) === p) bgBands.delete(band);
		files.delete(file);
		im.background = null;
		im.backgroundId = '';
		im.backgroundError = String((e as Error)?.message ?? e).split('\n')[0] || 'Ladefehler';
	}
}

self.onmessage = async (ev: MessageEvent<Request>) => {
	const msg = ev.data;
	try {
		switch (msg.type) {
			case 'init': {
				meta = (await (await fetch(msg.metaUrl)).json()) as LaborMeta;
				metaBase = new URL(msg.metaUrl, self.location.href).href;
				tiff = await openTiff(msg.tifUrl);
				post({ type: 'ready', job: msg.job, meta });
				break;
			}
			case 'area': {
				latestJob = msg.job;
				// Altes Gebiet sofort verwerfen: Aufträge während des Ladens dürfen nicht
				// noch auf dem alten Fenster rechnen (Link geöffnet, während das Labor offen ist)
				model = null;
				wind = null;
				impact = null;
				const t0 = performance.now();
				const b = await readNamed(msg.win);
				const hang = b.hang ? hangToPct100(b.hang, bandSkala(meta!.skalen, 'hang')) : undefined;
				const pd = b.pd;
				const { quellen, fest, land, referenz } = b;
				const hoehe = b.hoehe_klasse25;
				const t1 = performance.now();
				model = new AreaModel(meta!, { win: msg.win, area: msg.area, quellen, fest, land, referenz, hoehe, hang, pd });
				wind = null;
				impact = null;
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
			case 'wind-init': {
				if (!model) throw new Error('kein Gebiet');
				const zonen = !!msg.settings.zonen;
				wind = await WindModel.create(model, msg.ids, msg, zonen);
				{
					const w = wind;
					impact = new ImpactModel(model, (x, y) => w.heightAt(x, y));
					impact.existing = msg.osmTurbines;
				}
				const info = wind.info(msg.settings);
				if (zonen) info.zone = { ...model.zoneStats(msg.ids), polys: wind.selPolygons() };
				post({ type: 'wind-ready', job: msg.job, info }, info.pieces.map((p) => p.rgba.buffer));
				break;
			}
			case 'wind-eval': {
				if (!wind) return;
				const ev = wind.evaluate(msg.turbines, { ...msg.settings, objective: 'kostendeckung', economy: msg.settings.economy ?? ECONOMY_PRESETS.mittel });
				post({ type: 'wind-eval', job: msg.job, eval: ev }, (ev.pieces ?? []).map((p) => p.rgba.buffer));
				break;
			}
			case 'wind-optimize': {
				if (!wind) return;
				latestJob = Math.max(latestJob, msg.job);
				const job = msg.job;
				// Ziel ist immer die Kostendeckung (alte Szenarien können anderes enthalten)
				// Alte Szenarien ohne die Felder: Vorgaben (Überschuss); ein altes Feld
				// „minMarginal“ wirkt nicht mehr (rein wirtschaftliche Auswahl)
				const settings = {
					...msg.settings,
					objective: 'kostendeckung' as const,
					economy: msg.settings.economy ?? ECONOMY_PRESETS.mittel,
					costObjective: msg.settings.costObjective ?? ('ueberschuss' as const)
				};
				await wind.optimize(msg.turbines, settings, msg.budgetMs, {
					aborted: () => job < latestJob,
					tick,
					progress: (p) => post({ type: 'wind-progress', job, progress: p })
				}, msg.step ?? 'alles', msg.alts ?? 1);
				break;
			}
			case 'wind-metrics': {
				if (!wind) return;
				const ev = wind.evaluate(msg.turbines, { ...msg.settings, objective: 'kostendeckung', economy: msg.settings.economy ?? ECONOMY_PRESETS.mittel });
				delete ev.pieces;
				post({ type: 'wind-metrics', job: msg.job, eval: ev });
				break;
			}
			case 'wind-pattern': {
				if (!wind) return;
				const settings = { ...msg.settings, objective: 'kostendeckung' as const, economy: msg.settings.economy ?? ECONOMY_PRESETS.mittel, costObjective: msg.settings.costObjective ?? ('ueberschuss' as const) };
				const result = wind.pattern(msg.turbines, settings);
				post({ type: 'wind-pattern', job: msg.job, result });
				break;
			}
			case 'wind-layer': {
				if (!wind) return;
				const r = wind.windLayer(msg.mode);
				post({ type: 'wind-layer', job: msg.job, ...r }, r.pieces.map((p) => p.rgba.buffer));
				break;
			}
			case 'wind-at': {
				const r = wind?.windAt(msg.x, msg.y) ?? null;
				post({ type: 'wind-at', job: msg.job, ws: r?.ws ?? null, flh: r?.flh ?? null });
				break;
			}
			case 'impact-field': {
				latestImpact = Math.max(latestImpact, msg.job);
				if (!impact) {
					post({ type: 'impact-field', job: msg.job, field: null });
					return;
				}
				const job = msg.job;
				const ctl = { aborted: () => job < latestImpact, tick };
				await tick(); // neuere Aufträge zuerst sehen
				if (msg.kind === 'laerm' && (msg.noise.anzeige === 'zusatz' || msg.noise.anzeige === 'hintergrund'))
					await loadBackground(impact, msg.noise.ws, () => post({ type: 'impact-status', job, text: 'Hintergrundkarte wird geladen' }));
				const f =
					job < latestImpact
						? null
						: msg.kind === 'laerm'
							? await impact.noise(msg.turbines, msg.noise, ctl, msg.existing)
							: await impact.shadow(msg.turbines, msg.shadow, ctl, msg.existing, msg.coarse);
				post({ type: 'impact-field', job, field: f }, f ? f.pieces.map((p) => p.rgba.buffer) : []);
				break;
			}
			case 'impact-at': {
				const at = impact?.at(msg.kind, msg.x, msg.y) ?? { kind: msg.kind, value: null, parts: [] };
				post({ type: 'impact-at', job: msg.job, at });
				break;
			}
			case 'zone-info': {
				const z = model?.zoneStats(msg.ids) ?? { selKm2: 0, zoneKm2: 0, laender: [], hasBit: false };
				post({ type: 'zone-info', job: msg.job, zone: z });
				break;
			}
			case 'rx-outlines': {
				const o = model?.sourceOutlines() ?? { siedlung: [], hig: [] };
				post({ type: 'rx-outlines', job: msg.job, ...o });
				break;
			}
			case 'cancel': {
				latestJob = Math.max(latestJob, msg.job);
				latestImpact = Math.max(latestImpact, msg.job);
				break;
			}
		}
	} catch (err) {
		post({ type: 'error', job: msg.job, message: String((err as Error)?.stack ?? err) });
	}
};
