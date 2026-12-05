import type { GeoJSONSource, Map as MlMap, MapMouseEvent } from 'maplibre-gl';
import { device, fromTouch } from './device.svelte';

/**
 * Minimale Zeichenwerkzeuge auf der MapLibre-Karte, ohne Zusatzbibliothek:
 * Rechteck aufziehen (Gebietswahl) und Polygon klicken (Edits).
 * Während des Zeichnens wird nichts gerechnet, nur der Umriss gezeigt.
 * Maus und Finger: ein Finger zeichnet, zwei Finger bewegen/zoomen die Karte.
 */

const SRC = 'labor-draw';

function ensureLayers(map: MlMap) {
	if (map.getSource(SRC)) return;
	if (!map.hasImage('labor-handle')) {
		const n = 10;
		const d = new Uint8Array(n * n * 4);
		for (let y = 0; y < n; y++)
			for (let x = 0; x < n; x++) {
				const edge = x === 0 || y === 0 || x === n - 1 || y === n - 1;
				const o = (y * n + x) * 4;
				d.set(edge ? [255, 51, 102, 255] : [255, 255, 255, 255], o);
			}
		map.addImage('labor-handle', { width: n, height: n, data: d });
	}
	map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
	map.addLayer({
		id: 'labor-draw-fill',
		type: 'fill',
		source: SRC,
		filter: ['==', ['geometry-type'], 'Polygon'],
		paint: { 'fill-color': '#ff3366', 'fill-opacity': 0.12 }
	});
	map.addLayer({
		id: 'labor-draw-line',
		type: 'line',
		source: SRC,
		paint: { 'line-color': '#ff3366', 'line-width': 2, 'line-dasharray': [2, 1] }
	});
	map.addLayer({
		id: 'labor-draw-pts',
		type: 'circle',
		source: SRC,
		filter: ['all', ['==', ['geometry-type'], 'Point'], ['!', ['has', 'corner']]],
		paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': '#ff3366', 'circle-stroke-width': 2 }
	});
	map.addLayer({
		id: 'labor-draw-handles',
		type: 'symbol',
		source: SRC,
		filter: ['has', 'corner'],
		layout: { 'icon-image': 'labor-handle', 'icon-allow-overlap': true }
	});
}

function setData(map: MlMap, features: GeoJSON.Feature[]) {
	ensureLayers(map);
	(map.getSource(SRC) as GeoJSONSource).setData({ type: 'FeatureCollection', features });
}

export function clearDraw(map: MlMap) {
	if (map.getSource(SRC)) setData(map, []);
}

/** Trefferradius der Griffe: am Finger mindestens 44 px Ziel. */
const HIT_MOUSE = 9;
const HIT_TOUCH = 24;

type XY = [number, number];
export interface StrokeCb {
	/** Ein Finger setzt auf: true = Zug übernehmen (Karte verschiebt sich nicht) */
	start(p: XY): boolean;
	move(p: XY): void;
	/** Finger gehoben; tap = kaum bewegt */
	end(p: XY, tap: boolean): void;
	/** Zweiter Finger: Zug abbrechen, die Karte übernimmt (verschieben/zoomen) */
	cancel(): void;
	/** Nach jeder Geste: dragPan für die Maus wieder so setzen, wie das Werkzeug es braucht */
	idle(): void;
}

/**
 * Ein-Finger-Züge auf der Karte, zwei Finger bleiben bei MapLibre.
 * Hört in der Capture-Phase auf dem Canvas-Container, also vor MapLibre,
 * und schaltet dragPan je Geste: übernommen → aus, zwei Finger → an.
 * Mausereignisse berührt das nicht.
 */
export function touchStroke(map: MlMap, cb: StrokeCb): () => void {
	const el = map.getCanvasContainer();
	let active = false;
	let multi = false;
	let p0: XY = [0, 0];
	let last: XY = [0, 0];
	let moved = false;
	const pt = (t: Touch): XY => {
		const r = el.getBoundingClientRect();
		return [t.clientX - r.left, t.clientY - r.top];
	};
	const start = (e: TouchEvent) => {
		if (e.touches.length > 1) {
			if (active) {
				active = false;
				cb.cancel();
			}
			multi = true;
			map.dragPan.enable();
			return;
		}
		if (multi) return;
		p0 = last = pt(e.touches[0]);
		moved = false;
		if (cb.start(p0)) {
			active = true;
			map.dragPan.disable();
			if (e.cancelable) e.preventDefault();
		} else map.dragPan.enable();
	};
	const move = (e: TouchEvent) => {
		if (!active || e.touches.length !== 1) return;
		if (e.cancelable) e.preventDefault();
		last = pt(e.touches[0]);
		if (Math.hypot(last[0] - p0[0], last[1] - p0[1]) > 8) moved = true;
		cb.move(last);
	};
	const end = (e: TouchEvent) => {
		if (e.touches.length) return;
		if (active) {
			active = false;
			if (e.cancelable) e.preventDefault(); // kein Ersatz-Klick
			cb.end(last, !moved);
		}
		multi = false;
		cb.idle();
	};
	const o = { capture: true, passive: false } as const;
	el.addEventListener('touchstart', start, o);
	el.addEventListener('touchmove', move, o);
	el.addEventListener('touchend', end, o);
	el.addEventListener('touchcancel', end, o);
	return () => {
		el.removeEventListener('touchstart', start, o);
		el.removeEventListener('touchmove', move, o);
		el.removeEventListener('touchend', end, o);
		el.removeEventListener('touchcancel', end, o);
	};
}

/**
 * Rechteck aufziehen, danach verschieben (Innenfläche ziehen) und an den
 * Eckgriffen in der Größe ändern. `onMove` liefert die Ecken laufend (für die
 * Größenanzeige), `onDone` nach jedem abgeschlossenen Ziehen. Außerhalb des
 * Rechtecks lässt sich die Karte nach dem Aufziehen normal verschieben.
 * Am Finger: ein Finger zieht, zwei Finger bewegen/zoomen die Karte.
 */
export function drawRectangle(
	map: MlMap,
	onMove: (a: [number, number], b: [number, number]) => void,
	onDone: (a: [number, number], b: [number, number]) => void
): () => void {
	// Rechteck als x0,y0 (Ecke 0) und x1,y1 (gegenüber), lon/lat
	type R4 = [number, number, number, number];
	let r: R4 | null = null;
	type Mode = { k: 'draw' } | { k: 'move'; from: [number, number]; r0: R4 } | { k: 'corner'; i: number };
	let mode: Mode | null = null;
	const canvas = map.getCanvasContainer();
	canvas.style.cursor = 'crosshair';
	map.dragPan.disable();
	map.boxZoom.disable();
	ensureLayers(map);
	// Am Finger größere Eckgriffe (22 px statt 10)
	if (device.touch) map.setLayoutProperty('labor-draw-handles', 'icon-size', 2.2);
	const corners = (q: R4): [number, number][] => [
		[q[0], q[1]],
		[q[2], q[1]],
		[q[2], q[3]],
		[q[0], q[3]]
	];
	const render = () => {
		if (!r) return clearDraw(map);
		const c = corners(r);
		setData(map, [
			{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...c, c[0]]] } },
			...c.map((p, i): GeoJSON.Feature => ({ type: 'Feature', properties: { corner: i }, geometry: { type: 'Point', coordinates: p } }))
		]);
	};
	const ab = (): [[number, number], [number, number]] => [
		[r![0], r![1]],
		[r![2], r![3]]
	];
	const hitCorner = (x: number, y: number, tol: number) => {
		if (!r) return -1;
		const c = corners(r);
		let best = -1;
		let bd = tol;
		for (let i = 0; i < 4; i++) {
			const p = map.project(c[i]);
			const d = Math.hypot(p.x - x, p.y - y);
			if (d < bd) {
				bd = d;
				best = i;
			}
		}
		return best;
	};
	const insideLL = (lng: number, lat: number) =>
		!!r && lng > Math.min(r[0], r[2]) && lng < Math.max(r[0], r[2]) && lat > Math.min(r[1], r[3]) && lat < Math.max(r[1], r[3]);
	/** Zug beginnen; false = gehört der Karte (verschieben) */
	const begin = (x: number, y: number, ll: [number, number], tol: number): boolean => {
		if (!r) {
			mode = { k: 'draw' };
			r = [ll[0], ll[1], ll[0], ll[1]];
			return true;
		}
		const ci = hitCorner(x, y, tol);
		if (ci >= 0) mode = { k: 'corner', i: ci };
		else if (insideLL(ll[0], ll[1])) mode = { k: 'move', from: ll, r0: [...r] };
		else return false;
		return true;
	};
	const drag = (ll: [number, number]) => {
		if (!mode || !r) return;
		if (mode.k === 'draw') {
			r[2] = ll[0];
			r[3] = ll[1];
		} else if (mode.k === 'move') {
			const dx = ll[0] - mode.from[0];
			const dy = ll[1] - mode.from[1];
			r = [mode.r0[0] + dx, mode.r0[1] + dy, mode.r0[2] + dx, mode.r0[3] + dy];
		} else {
			const i = mode.i;
			if (i === 0 || i === 3) r[0] = ll[0];
			else r[2] = ll[0];
			if (i === 0 || i === 1) r[1] = ll[1];
			else r[3] = ll[1];
		}
		render();
		const [a, b] = ab();
		onMove(a, b);
	};
	const finish = () => {
		if (!mode) return;
		mode = null;
		const [a, b] = ab();
		onDone(a, b);
	};
	const lngLat = (x: number, y: number): [number, number] => {
		const l = map.unproject([x, y]);
		return [l.lng, l.lat];
	};

	// --- Maus (Verhalten wie bisher) ---
	const down = (e: MapMouseEvent) => {
		if (fromTouch()) return;
		const had = !!r;
		if (!begin(e.point.x, e.point.y, [e.lngLat.lng, e.lngLat.lat], HIT_MOUSE)) return; // Karte verschieben
		if (!had) return;
		e.preventDefault();
		map.dragPan.disable();
	};
	const move = (e: MapMouseEvent) => {
		if (fromTouch()) return;
		if (!mode) {
			if (r) canvas.style.cursor = hitCorner(e.point.x, e.point.y, HIT_MOUSE) >= 0 ? 'nwse-resize' : insideLL(e.lngLat.lng, e.lngLat.lat) ? 'move' : '';
			return;
		}
		drag([e.lngLat.lng, e.lngLat.lat]);
	};
	const up = () => {
		if (fromTouch() || !mode) return;
		map.dragPan.enable();
		canvas.style.cursor = '';
		finish();
	};

	// --- Finger ---
	let before: R4 | null = null;
	const offTouch = touchStroke(map, {
		start: ([x, y]) => {
			before = r ? [...r] : null;
			return begin(x, y, lngLat(x, y), HIT_TOUCH);
		},
		move: ([x, y]) => drag(lngLat(x, y)),
		end: (_p, tap) => {
			// Bloßes Antippen zeichnet kein Rechteck
			if (tap && mode?.k === 'draw') {
				mode = null;
				r = before;
				render();
				return;
			}
			finish();
		},
		cancel: () => {
			// zweiter Finger: Zug verwerfen
			mode = null;
			r = before;
			render();
			if (r) {
				const [a, b] = ab();
				onDone(a, b);
			}
		},
		idle: () => {
			if (r) map.dragPan.enable();
			else map.dragPan.disable();
		}
	});

	map.on('mousedown', down);
	map.on('mousemove', move);
	map.on('mouseup', up);
	return () => {
		offTouch();
		map.off('mousedown', down);
		map.off('mousemove', move);
		map.off('mouseup', up);
		map.dragPan.enable();
		map.boxZoom.enable();
		canvas.style.cursor = '';
		if (map.getLayer('labor-draw-handles')) map.setLayoutProperty('labor-draw-handles', 'icon-size', 1);
	};
}

/** Douglas–Peucker in Bildschirmpixeln. */
export function simplify(pts: [number, number][], tol: number): [number, number][] {
	if (pts.length < 3) return pts.slice();
	const keep = new Uint8Array(pts.length);
	keep[0] = keep[pts.length - 1] = 1;
	const stack: [number, number][] = [[0, pts.length - 1]];
	while (stack.length) {
		const [i0, i1] = stack.pop()!;
		const [ax, ay] = pts[i0];
		const [bx, by] = pts[i1];
		const dx = bx - ax;
		const dy = by - ay;
		const len = Math.hypot(dx, dy);
		let best = -1;
		let bi = -1;
		for (let i = i0 + 1; i < i1; i++) {
			// Anfang = Ende (geschlossener Zug): Abstand zum Punkt statt zur Sehne
			const d = len < 1e-6 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / len;
			if (d > best) {
				best = d;
				bi = i;
			}
		}
		if (best > tol) {
			keep[bi] = 1;
			stack.push([i0, bi], [bi, i1]);
		}
	}
	return pts.filter((_, i) => keep[i]);
}

/** Laufendes Polygon-Zeichnen: Aufruf beendet ohne Rückmeldung, dazu Knöpfe für die Zeichenleiste. */
export type DrawCtl = (() => void) & {
	/** Punkte abschließen („Fertig“) */
	finish(): void;
	/** letzten Punkt zurücknehmen */
	back(): void;
	/** abbrechen (ruft onCancel) */
	cancel(): void;
};

/**
 * Fläche zeichnen. Zwei Arten, frei mischbar:
 * - Lasso: Maus gedrückt halten (oder ein Finger) und umfahren, Loslassen schließt ab.
 * - Punkte: Klick/Tippen setzt Punkte, Doppelklick, Enter, Klick auf den ersten
 *   Punkt oder „Fertig“ schließt ab, Rücktaste/„Punkt zurück“ nimmt den letzten Punkt.
 * Esc/„Abbrechen“ bricht ab. Die Karte lässt sich mit der Maus währenddessen nicht
 * verschieben (Zoom geht); am Finger verschieben/zoomen zwei Finger, ein zweiter
 * Finger bricht einen laufenden Lasso-Zug ab.
 */
export function drawPolygon(
	map: MlMap,
	onDone: (ring: [number, number][]) => void,
	onCancel: () => void,
	onPoints?: (n: number) => void
): DrawCtl {
	const pts: [number, number][] = [];
	let hover: [number, number] | null = null;
	/** Lasso-Pfad in Bildschirmpixeln, solange die Maus gedrückt ist. */
	let lasso: [number, number][] | null = null;
	let downAt: [number, number] | null = null;
	let skipClick = false;
	const canvas = map.getCanvasContainer();
	canvas.style.cursor = 'crosshair';
	map.doubleClickZoom.disable();
	map.dragPan.disable();
	map.boxZoom.disable();
	const changed = () => onPoints?.(pts.length);
	const render = () => {
		if (lasso) {
			const ll = lasso.map((p) => {
				const l = map.unproject(p);
				return [l.lng, l.lat] as [number, number];
			});
			setData(map, ll.length >= 3 ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...ll, ll[0]]] } }] : []);
			return;
		}
		const f: GeoJSON.Feature[] = pts.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } }));
		const line = hover ? [...pts, hover] : pts;
		if (line.length >= 3) f.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...line, line[0]]] } });
		else if (line.length === 2) f.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
		setData(map, f);
	};
	const finish = () => {
		if (pts.length >= 3) {
			const ring = [...pts, pts[0]];
			cleanup();
			onDone(ring);
		}
	};
	const nearFirst = (x: number, y: number, tol: number) => {
		if (pts.length < 3) return false;
		const p = map.project(pts[0]);
		return Math.hypot(p.x - x, p.y - y) < tol;
	};
	const closeLasso = (): boolean => {
		const path = simplify(lasso!, 1.5);
		lasso = null;
		if (path.length < 3) {
			render();
			return false;
		}
		const ring = path.map((p) => {
			const l = map.unproject(p);
			return [l.lng, l.lat] as [number, number];
		});
		ring.push(ring[0]);
		cleanup();
		onDone(ring);
		return true;
	};
	const back = () => {
		if (!pts.length) return;
		pts.pop();
		render();
		changed();
	};

	// --- Maus und Tastatur (wie bisher) ---
	const click = (e: MapMouseEvent) => {
		if (fromTouch()) return;
		if (skipClick) {
			skipClick = false;
			return;
		}
		if (nearFirst(e.point.x, e.point.y, 8)) return finish();
		pts.push([e.lngLat.lng, e.lngLat.lat]);
		render();
		changed();
	};
	const dbl = (e: MapMouseEvent) => {
		if (fromTouch()) return;
		e.preventDefault();
		// Der Doppelklick hat schon einen Punkt doppelt gesetzt
		if (pts.length >= 2) pts.pop();
		finish();
	};
	const down = (e: MapMouseEvent) => {
		if (fromTouch()) return;
		// Lasso nur, wenn noch keine Punkte gesetzt sind
		if (pts.length || e.originalEvent.button !== 0) return;
		downAt = [e.point.x, e.point.y];
	};
	const move = (e: MapMouseEvent) => {
		if (fromTouch()) return;
		const p: [number, number] = [e.point.x, e.point.y];
		if (downAt) {
			if (!lasso && Math.hypot(p[0] - downAt[0], p[1] - downAt[1]) > 4) lasso = [downAt];
			if (lasso) {
				const last = lasso[lasso.length - 1];
				if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3) lasso.push(p);
				render();
				return;
			}
		}
		hover = [e.lngLat.lng, e.lngLat.lat];
		render();
	};
	const up = () => {
		if (fromTouch()) return;
		downAt = null;
		if (!lasso) return;
		skipClick = true;
		setTimeout(() => (skipClick = false), 0);
		closeLasso();
	};
	const key = (e: KeyboardEvent) => {
		if (e.key === 'Escape') cancel();
		else if (e.key === 'Enter') finish();
		else if (e.key === 'Backspace' && pts.length) back();
	};

	// --- Finger: ein Finger lasso (oder Tippen = Punkt), zwei Finger Karte ---
	const offTouch = touchStroke(map, {
		start: (p) => {
			hover = null;
			downAt = p;
			return true;
		},
		move: (p) => {
			if (!downAt || pts.length) return; // mit gesetzten Punkten kein Lasso
			if (!lasso && Math.hypot(p[0] - downAt[0], p[1] - downAt[1]) > 8) lasso = [downAt];
			if (lasso) {
				const last = lasso[lasso.length - 1];
				if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3) lasso.push(p);
				render();
			}
		},
		end: (p, tap) => {
			downAt = null;
			if (lasso) {
				closeLasso();
				return;
			}
			if (!tap) return;
			if (nearFirst(p[0], p[1], HIT_TOUCH)) return finish();
			const l = map.unproject(p);
			pts.push([l.lng, l.lat]);
			render();
			changed();
		},
		cancel: () => {
			downAt = null;
			lasso = null;
			render();
		},
		idle: () => map.dragPan.disable()
	});

	map.on('click', click);
	map.on('dblclick', dbl);
	map.on('mousedown', down);
	map.on('mousemove', move);
	map.on('mouseup', up);
	window.addEventListener('keydown', key);
	let active = true;
	function cleanup() {
		if (!active) return;
		active = false;
		offTouch();
		map.off('click', click);
		map.off('dblclick', dbl);
		map.off('mousedown', down);
		map.off('mousemove', move);
		map.off('mouseup', up);
		window.removeEventListener('keydown', key);
		setTimeout(() => map.doubleClickZoom.enable(), 0);
		map.dragPan.enable();
		map.boxZoom.enable();
		canvas.style.cursor = '';
		clearDraw(map);
	}
	function cancel() {
		if (!active) return;
		cleanup();
		onCancel();
	}
	return Object.assign(() => cleanup(), { finish, back, cancel });
}
