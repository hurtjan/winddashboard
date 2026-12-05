import type { Map as MaplibreMap } from 'maplibre-gl';

/**
 * Speichert den aktuellen Kartenausschnitt als hochauflösendes PNG, mit
 * Quellenangabe unten rechts.
 *
 * Statt einer zweiten, unsichtbaren Karte rendert die sichtbare Karte kurz mit
 * höherer Pixeldichte: so stimmen Ebenen, Schraffuren (per addImage, nicht im
 * Style), Hervorhebungen der gewählten Gemeinde und Beschriftung genau mit dem
 * Bildschirm überein. Kacheln hängen an der Zoomstufe in CSS-Pixeln, es wird
 * also nichts nachgeladen — Vektorflächen und Schrift werden nur schärfer
 * gezeichnet. Danach geht die Pixeldichte zurück auf den Gerätewert.
 */

/** Längere Bildseite, die der Export anstrebt (in Pixeln). */
const TARGET_LONG_SIDE = 4000;
/** Obergrenze, unabhängig von der Grafikkarte. */
const HARD_MAX_SIDE = 8192;

export interface ExportOptions {
	/** Erste, fette Zeile der Quellenbox (Seitenname). */
	brand: string;
	/** Weitere Zeilen der Quellenbox, werden bei Bedarf umbrochen. */
	credits: string[];
	/** Pflicht-Logo der Grundkarte (Maptoolkit), unten links. */
	logoUrl?: string;
	filename: string;
}

type MapInternals = { _maxCanvasSize: [number, number] };

function maxRenderSize(canvas: HTMLCanvasElement): number {
	// getContext liefert den schon vorhandenen Kontext der Karte zurück, legt
	// keinen neuen an (bei WebGL 1 ist webgl2 einfach null).
	const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
	if (!gl) return 4096;
	const rb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number;
	const vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
	return Math.min(HARD_MAX_SIDE, rb, vp[0], vp[1]);
}

function waitForIdle(map: MaplibreMap, timeoutMs: number): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(done, timeoutMs);
		function done() {
			clearTimeout(timer);
			map.off('idle', done);
			resolve();
		}
		map.on('idle', done);
		map.triggerRepaint();
	});
}

/**
 * Kopiert das nächste gezeichnete Bild. Ohne `preserveDrawingBuffer` ist der
 * WebGL-Puffer nur im selben Frame lesbar — `render` feuert direkt nach dem
 * Zeichnen, noch bevor der Browser ihn leert.
 */
function captureFrame(map: MaplibreMap): Promise<HTMLCanvasElement> {
	return new Promise((resolve) => {
		map.once('render', () => {
			const src = map.getCanvas();
			const copy = document.createElement('canvas');
			copy.width = src.width;
			copy.height = src.height;
			copy.getContext('2d')!.drawImage(src, 0, 0);
			resolve(copy);
		});
		map.triggerRepaint();
	});
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
	return new Promise((resolve) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => resolve(null);
		img.src = url;
	});
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
	const words = text.split(/\s+/).filter(Boolean);
	const lines: string[] = [];
	let line = '';
	for (const w of words) {
		const test = line ? `${line} ${w}` : w;
		if (line && ctx.measureText(test).width > maxWidth) {
			lines.push(line);
			line = w;
		} else {
			line = test;
		}
	}
	if (line) lines.push(line);
	return lines;
}

async function compose(frame: HTMLCanvasElement, scale: number, opts: ExportOptions): Promise<HTMLCanvasElement> {
	const out = document.createElement('canvas');
	out.width = frame.width;
	out.height = frame.height;
	const ctx = out.getContext('2d')!;
	ctx.drawImage(frame, 0, 0);

	// Alle Maße in CSS-Pixeln mal `scale` — die Box wirkt im Bild so groß wie
	// eine Bildunterschrift auf dem Bildschirm.
	const u = (n: number) => n * scale;
	const margin = u(10);
	const pad = u(8);
	const font = "'DM Sans', system-ui, sans-serif";
	try {
		await document.fonts?.load(`600 ${u(12)}px 'DM Sans'`);
		await document.fonts?.load(`${u(10.5)}px 'DM Sans'`);
	} catch {
		/* Ersatzschrift genügt */
	}

	const boxMax = Math.min(out.width - 2 * margin, u(520));
	const textMax = boxMax - 2 * pad;

	ctx.font = `600 ${u(12)}px ${font}`;
	const brandLines = wrap(ctx, opts.brand, textMax);
	ctx.font = `${u(10.5)}px ${font}`;
	const creditLines = opts.credits.flatMap((c) => wrap(ctx, c, textMax));

	const brandLH = u(16);
	const creditLH = u(14);
	const widest = Math.max(
		...brandLines.map((l) => ((ctx.font = `600 ${u(12)}px ${font}`), ctx.measureText(l).width)),
		...creditLines.map((l) => ((ctx.font = `${u(10.5)}px ${font}`), ctx.measureText(l).width)),
	);
	const boxW = Math.min(boxMax, widest + 2 * pad);
	const boxH = 2 * pad + brandLines.length * brandLH + u(2) + creditLines.length * creditLH;
	const x = out.width - margin - boxW;
	const y = out.height - margin - boxH;

	ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
	ctx.beginPath();
	ctx.roundRect(x, y, boxW, boxH, u(4));
	ctx.fill();

	ctx.textBaseline = 'top';
	let ty = y + pad;
	ctx.fillStyle = '#1a1a2e';
	ctx.font = `600 ${u(12)}px ${font}`;
	for (const l of brandLines) {
		ctx.fillText(l, x + pad, ty + u(1));
		ty += brandLH;
	}
	ty += u(2);
	ctx.fillStyle = '#475569';
	ctx.font = `${u(10.5)}px ${font}`;
	for (const l of creditLines) {
		ctx.fillText(l, x + pad, ty + u(1));
		ty += creditLH;
	}

	if (opts.logoUrl) {
		const logo = await loadImage(opts.logoUrl);
		if (logo) {
			const h = u(28);
			const w = (logo.naturalWidth / logo.naturalHeight) * h || u(90);
			// Über der Quellenbox, wie auf der Seite.
			ctx.shadowColor = 'rgba(0,0,0,1)';
			ctx.shadowBlur = u(1);
			ctx.drawImage(logo, out.width - margin - w, y - u(4) - h, w, h);
			ctx.shadowColor = 'transparent';
		}
	}
	return out;
}

function download(canvas: HTMLCanvasElement, filename: string): Promise<void> {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (!blob) return reject(new Error('Bild konnte nicht erzeugt werden'));
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			document.body.appendChild(a);
			a.click();
			a.remove();
			setTimeout(() => URL.revokeObjectURL(url), 10_000);
			resolve();
		}, 'image/png');
	});
}

export async function exportMapImage(map: MaplibreMap, opts: ExportOptions): Promise<void> {
	const image = await renderMapImage(map, opts);
	await download(image, opts.filename);
}

/**
 * Wie exportMapImage, gibt aber das fertige Bild zurück (Labor: zeichnet
 * Legende, Maßstab und Nordpfeil dazu). `scale` = Bildpixel je CSS-Pixel.
 */
export async function renderMapImage(
	map: MaplibreMap,
	opts: ExportOptions,
	decorate?: (ctx: CanvasRenderingContext2D, scale: number) => void | Promise<void>,
): Promise<HTMLCanvasElement> {
	const container = map.getContainer();
	const cssW = container.clientWidth;
	const cssH = container.clientHeight;
	const internals = map as unknown as MapInternals;
	const prevMax = internals._maxCanvasSize;

	const maxSide = maxRenderSize(map.getCanvas());
	const ratio = Math.max(
		Math.min(TARGET_LONG_SIDE / Math.max(cssW, cssH), 6, maxSide / Math.max(cssW, cssH)),
		devicePixelRatio,
	);

	// MapLibre deckelt die Leinwand sonst bei 4096 px je Seite.
	internals._maxCanvasSize = [maxSide, maxSide];
	map.setPixelRatio(ratio);
	try {
		await waitForIdle(map, 20_000);
		const frame = await captureFrame(map);
		const scale = frame.width / cssW;
		if (decorate) await decorate(frame.getContext('2d')!, scale);
		return await compose(frame, scale, opts);
	} finally {
		internals._maxCanvasSize = prevMax;
		map.setPixelRatio(null as unknown as number);
	}
}
