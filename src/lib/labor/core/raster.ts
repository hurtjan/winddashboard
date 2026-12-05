/**
 * Rasterhilfen im Fenster des Arbeitsgebiets.
 *
 * Koordinaten „im Fenster" sind Zellkoordinaten: x = Spalte, y = Zeile, die
 * Zelle (c, r) bedeckt [c, c+1) × [r, r+1), ihr Mittelpunkt liegt bei
 * (c + 0.5, r + 0.5). Eine Zelle gehört zum Polygon, wenn ihr Mittelpunkt
 * darin liegt (wie rasterio.features.rasterize mit all_touched=False).
 */

export type Ring = [number, number][];

/**
 * Setzt `value` in allen Zellen, deren Mittelpunkt im Polygon liegt
 * (Gerade-Ungerade-Regel über alle Ringe, Löcher also automatisch).
 */
export function fillPolygon(
	mask: Uint8Array,
	w: number,
	h: number,
	rings: Ring[],
	value = 1
): number {
	let ymin = Infinity;
	let ymax = -Infinity;
	for (const ring of rings)
		for (const [, y] of ring) {
			if (y < ymin) ymin = y;
			if (y > ymax) ymax = y;
		}
	const r0 = Math.max(0, Math.floor(ymin - 0.5));
	const r1 = Math.min(h - 1, Math.ceil(ymax - 0.5));
	const xs: number[] = [];
	let n = 0;
	for (let r = r0; r <= r1; r++) {
		const yc = r + 0.5;
		xs.length = 0;
		for (const ring of rings) {
			const m = ring.length;
			for (let i = 0, j = m - 1; i < m; j = i++) {
				const [xi, yi] = ring[i];
				const [xj, yj] = ring[j];
				if (yi > yc !== yj > yc) xs.push(xi + ((yc - yi) * (xj - xi)) / (yj - yi));
			}
		}
		if (xs.length < 2) continue;
		xs.sort((a, b) => a - b);
		const row = r * w;
		for (let k = 0; k + 1 < xs.length; k += 2) {
			const c0 = Math.max(0, Math.ceil(xs[k] - 0.5));
			const c1 = Math.min(w - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
			for (let c = c0; c <= c1; c++) {
				mask[row + c] = value;
				n++;
			}
		}
	}
	return n;
}

export interface Components {
	/** Komponentennummer je Zelle, 0 = keine Restfläche. */
	labels: Int32Array;
	count: number;
	/** Zellzahl je Komponente (Index = Nummer). */
	size: Int32Array;
	/** Berührt die Komponente den Rand des Arbeitsgebiets? */
	touchesEdge: Uint8Array;
}

/**
 * Zusammenhangskomponenten mit 4er-Nachbarschaft (wie der Produzent,
 * ndimage.generate_binary_structure(2, 1)), zwei Durchgänge mit Union-Find.
 * Nur Zellen im Rechteck [x0, x1) × [y0, y1) zählen.
 */
export function labelComponents(
	mask: Uint8Array,
	w: number,
	h: number,
	x0 = 0,
	y0 = 0,
	x1 = w,
	y1 = h
): Components {
	const labels = new Int32Array(w * h);
	let parent = new Int32Array(1024);
	let next = 1;
	const find = (a: number) => {
		while (parent[a] !== a) {
			parent[a] = parent[parent[a]];
			a = parent[a];
		}
		return a;
	};
	for (let y = y0; y < y1; y++) {
		const row = y * w;
		for (let x = x0; x < x1; x++) {
			const i = row + x;
			if (!mask[i]) continue;
			const left = x > x0 ? labels[i - 1] : 0;
			const up = y > y0 ? labels[i - w] : 0;
			if (!left && !up) {
				if (next >= parent.length) {
					const p = new Int32Array(parent.length * 2);
					p.set(parent);
					parent = p;
				}
				parent[next] = next;
				labels[i] = next++;
			} else if (left && up) {
				const a = find(left);
				const b = find(up);
				if (a !== b) {
					if (a < b) parent[b] = a;
					else parent[a] = b;
				}
				labels[i] = a < b ? a : b;
			} else {
				labels[i] = left || up;
			}
		}
	}
	// Fortlaufend neu nummerieren
	const remap = new Int32Array(next);
	let count = 0;
	for (let l = 1; l < next; l++) {
		const r = find(l);
		if (r === l) remap[l] = ++count;
	}
	for (let l = 1; l < next; l++) remap[l] = remap[find(l)];
	const size = new Int32Array(count + 1);
	const touchesEdge = new Uint8Array(count + 1);
	for (let y = y0; y < y1; y++) {
		const row = y * w;
		const edgeRow = y === y0 || y === y1 - 1;
		for (let x = x0; x < x1; x++) {
			const i = row + x;
			const l = labels[i];
			if (!l) continue;
			const n = remap[l];
			labels[i] = n;
			size[n]++;
			if (edgeRow || x === x0 || x === x1 - 1) touchesEdge[n] = 1;
		}
	}
	return { labels, count, size, touchesEdge };
}

/**
 * Umrisse aller Komponenten entlang der Zellkanten. Je Komponente ein
 * Polygon (Außenring gegen den Uhrzeigersinn in Zellkoordinaten mit y nach
 * unten, Löcher umgekehrt). Rückgabe nach Komponentennummer.
 *
 * Jede Randkante wird so gerichtet, dass die Zelle der Komponente links liegt
 * (in Bildschirmkoordinaten: rechts). An Ecken, an denen sich zwei Zellen nur
 * diagonal berühren, biegt der Weg zur eigenen Zelle hin ab — so bleiben
 * diagonal berührende Komponenten getrennt (4er-Nachbarschaft).
 */
export function traceComponents(
	labels: Int32Array,
	w: number,
	h: number,
	wanted: Set<number> | null = null
): Map<number, Ring[]> {
	// Kanten je Komponente: Startpunkt → Liste der Endpunkte
	const W1 = w + 1;
	const edges = new Map<number, Map<number, number[]>>();
	const lab = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : labels[y * w + x]);
	const add = (l: number, a: number, b: number) => {
		let m = edges.get(l);
		if (!m) edges.set(l, (m = new Map()));
		const list = m.get(a);
		if (list) list.push(b);
		else m.set(a, [b]);
	};
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const l = labels[y * w + x];
			if (!l || (wanted && !wanted.has(l))) continue;
			// Zelle (x,y) mit Ecken (x,y) (x+1,y) (x+1,y+1) (x,y+1); Zelle innen
			// rechts der Laufrichtung (y nach unten) → im Uhrzeigersinn um die Zelle.
			if (lab(x, y - 1) !== l) add(l, y * W1 + x, y * W1 + x + 1); // oben, nach rechts
			if (lab(x + 1, y) !== l) add(l, y * W1 + x + 1, (y + 1) * W1 + x + 1); // rechts, nach unten
			if (lab(x, y + 1) !== l) add(l, (y + 1) * W1 + x + 1, (y + 1) * W1 + x); // unten, nach links
			if (lab(x - 1, y) !== l) add(l, (y + 1) * W1 + x, y * W1 + x); // links, nach oben
		}
	const out = new Map<number, Ring[]>();
	for (const [l, m] of edges) {
		const rings: Ring[] = [];
		for (const [start, list] of m) {
			while (list.length) {
				const ring: Ring = [];
				let prev = start;
				let cur = list.pop()!;
				ring.push([start % W1, Math.floor(start / W1)]);
				let dirX = (cur % W1) - (prev % W1);
				let dirY = Math.floor(cur / W1) - Math.floor(prev / W1);
				while (cur !== start || ring.length === 0) {
					const cx = cur % W1;
					const cy = Math.floor(cur / W1);
					const outs = m.get(cur);
					if (!outs || outs.length === 0) break;
					let pick = 0;
					if (outs.length > 1) {
						// Rechtsabbiegen (im Bild, y nach unten) hält die eigene Zelle.
						let best = -Infinity;
						for (let k = 0; k < outs.length; k++) {
							const nx = (outs[k] % W1) - cx;
							const ny = Math.floor(outs[k] / W1) - cy;
							const cross = dirX * ny - dirY * nx; // >0: rechts im Bild
							const score = cross > 0 ? 2 : cross === 0 ? 1 : 0;
							if (score > best) {
								best = score;
								pick = k;
							}
						}
					}
					const nxt = outs.splice(pick, 1)[0];
					const ndx = (nxt % W1) - cx;
					const ndy = Math.floor(nxt / W1) - cy;
					if (ndx !== dirX || ndy !== dirY) ring.push([cx, cy]); // nur Knickpunkte
					dirX = ndx;
					dirY = ndy;
					prev = cur;
					cur = nxt;
				}
				if (ring.length >= 3) {
					ring.push([ring[0][0], ring[0][1]]);
					rings.push(ring);
				}
			}
		}
		// Außenring zuerst (größte Fläche)
		rings.sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
		out.set(l, rings);
	}
	return out;
}

/**
 * Ringe einer Komponente zu Polygonen ordnen: Außenringe haben in
 * Zellkoordinaten positive Fläche (siehe `ringArea`), Löcher negative. Jedes
 * Loch kommt zum kleinsten Außenring, der es enthält.
 */
export function ringsToPolygons(rings: Ring[]): Ring[][] {
	const outers = rings.filter((r) => ringArea(r) > 0).sort((a, b) => ringArea(a) - ringArea(b));
	const polys: Ring[][] = outers.map((r) => [r]);
	for (const hole of rings) {
		if (ringArea(hole) >= 0) continue;
		// Ein Punkt auf einer Lochkante liegt auf dem Rand; Mittelpunkt der
		// ersten Kante leicht nach innen versetzt reicht für die Zuordnung.
		const [ax, ay] = hole[0];
		const [bx, by] = hole[1];
		const px = (ax + bx) / 2 + (by - ay) * 0.01;
		const py = (ay + by) / 2 - (bx - ax) * 0.01;
		const k = outers.findIndex((o) => pointInRing(px, py, o));
		if (k >= 0) polys[k].push(hole);
	}
	return polys;
}

export function pointInRing(x: number, y: number, ring: Ring): boolean {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

/** Vorzeichenbehaftete Fläche (Shoelace). */
export function ringArea(ring: Ring): number {
	let a = 0;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
		a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
	return a / 2;
}
