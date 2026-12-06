/**
 * Lineal auf der Karte (Windradlabor): Punkte setzen, Längen je Abschnitt und
 * gesamt, Fang an Windrädern und Kanten. Rechnung in EPSG:31287
 * (core/measure.ts), Anzeige als GeoJSON-Ebenen. Die Bedienung (Klick,
 * Tippen, Tasten) liegt in WindStage; hier nur Zustand und Zeichnen.
 */
import type { Map as MlMap } from 'maplibre-gl';
import { toLambert, toLonLat } from '../core/grid';
import { fmtLen, lengths, snap, type SnapTargets, type XY } from '../core/measure';
import * as L from './mapLayers';

const SRC = 'labor-meas';
const IDS = [`${SRC}-lab`, `${SRC}-pt`, `${SRC}-line`, `${SRC}-halo`];

export interface MeasureInfo {
	n: number;
	total: number;
	/** Länge einschließlich der Strecke zum Mauszeiger */
	live: number;
	done: boolean;
}

export class Measure {
	pts: XY[] = [];
	kinds: ('punkt' | 'kante' | null)[] = [];
	hover: { p: XY; kind: 'punkt' | 'kante' | null } | null = null;
	done = false;

	constructor(
		private map: MlMap,
		private targets: () => SnapTargets,
		private onChange: (i: MeasureInfo) => void
	) {}

	/** Toleranz in Metern für px Bildschirmpunkte an der Stelle p */
	private tolM(lngLat: { lng: number; lat: number }, px: number): number {
		const p = this.map.project([lngLat.lng, lngLat.lat]);
		const q = this.map.unproject([p.x + px, p.y]);
		const a = toLambert(lngLat.lng, lngLat.lat);
		const b = toLambert(q.lng, q.lat);
		return Math.hypot(b[0] - a[0], b[1] - a[1]);
	}

	private snapAt(lngLat: { lng: number; lat: number }, px: number) {
		const p = toLambert(lngLat.lng, lngLat.lat);
		return snap(p, this.targets(), this.tolM(lngLat, px));
	}

	add(lngLat: { lng: number; lat: number }, px = 12) {
		if (this.done) this.reset();
		const s = this.snapAt(lngLat, px);
		this.pts.push(s.p);
		this.kinds.push(s.kind);
		this.hover = null;
		this.render();
	}

	move(lngLat: { lng: number; lat: number }, px = 12) {
		if (this.done) return;
		this.hover = this.snapAt(lngLat, px);
		this.render();
	}

	/** Doppelklick/Fertig: doppelte Punkte am Ende (Klick + Klick des Doppelklicks) entfernen */
	finish() {
		while (this.pts.length > 1) {
			const a = this.pts[this.pts.length - 1], b = this.pts[this.pts.length - 2];
			if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.5) break;
			this.pts.pop();
			this.kinds.pop();
		}
		this.hover = null;
		this.done = this.pts.length > 0;
		this.render();
	}

	back() {
		this.pts.pop();
		this.kinds.pop();
		this.done = false;
		this.render();
	}

	reset() {
		this.pts = [];
		this.kinds = [];
		this.hover = null;
		this.done = false;
	}

	clear() {
		this.reset();
		this.render();
	}

	info(): MeasureInfo {
		const total = lengths(this.pts).total;
		const live = this.hover && this.pts.length ? lengths([...this.pts, this.hover.p]).total : total;
		return { n: this.pts.length, total, live, done: this.done };
	}

	render() {
		const map = this.map;
		const all = this.hover && !this.done && this.pts.length ? [...this.pts, this.hover.p] : this.pts;
		const { segs, total } = lengths(all);
		const ll = (p: XY) => toLonLat(p[0], p[1]);
		const feats: GeoJSON.Feature[] = [];
		if (all.length > 1) feats.push({ type: 'Feature', properties: { t: 'line' }, geometry: { type: 'LineString', coordinates: all.map(ll) } });
		this.pts.forEach((p, i) => feats.push({ type: 'Feature', properties: { t: 'pt', snap: this.kinds[i] ?? '' }, geometry: { type: 'Point', coordinates: ll(p) } }));
		if (this.hover && !this.done)
			feats.push({ type: 'Feature', properties: { t: 'pt', snap: this.hover.kind ?? '', hover: true }, geometry: { type: 'Point', coordinates: ll(this.hover.p) } });
		if (segs.length > 1 || this.done)
			segs.forEach((d, i) => {
				const a = all[i], b = all[i + 1];
				if (segs.length > 1) feats.push({ type: 'Feature', properties: { t: 'lab', label: fmtLen(d) }, geometry: { type: 'Point', coordinates: ll([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) } });
			});
		if (all.length > 1)
			feats.push({ type: 'Feature', properties: { t: 'total', label: `${segs.length > 1 ? 'gesamt ' : ''}${fmtLen(total)}` }, geometry: { type: 'Point', coordinates: ll(all[all.length - 1]) } });
		L.setGeojson(map, SRC, L.fcOf(feats));
		const isLine = ['==', ['get', 't'], 'line'];
		if (!map.getLayer(`${SRC}-halo`))
			map.addLayer({ id: `${SRC}-halo`, type: 'line', source: SRC, filter: isLine as never, paint: { 'line-color': '#ffffff', 'line-width': 5.5, 'line-opacity': 0.9 } });
		if (!map.getLayer(`${SRC}-line`))
			map.addLayer({ id: `${SRC}-line`, type: 'line', source: SRC, filter: isLine as never, paint: { 'line-color': '#b45309', 'line-width': 2.5 } });
		if (!map.getLayer(`${SRC}-pt`))
			map.addLayer({
				id: `${SRC}-pt`,
				type: 'circle',
				source: SRC,
				filter: ['==', ['get', 't'], 'pt'] as never,
				paint: {
					'circle-radius': ['case', ['==', ['get', 'snap'], ''], 4.5, 6.5] as never,
					'circle-color': ['case', ['==', ['get', 'snap'], ''], '#ffffff', '#b45309'] as never,
					'circle-stroke-color': '#b45309',
					'circle-stroke-width': 2,
					'circle-opacity': ['case', ['==', ['get', 'hover'], true], 0.7, 1] as never
				}
			});
		if (!map.getLayer(`${SRC}-lab`))
			map.addLayer({
				id: `${SRC}-lab`,
				type: 'symbol',
				source: SRC,
				filter: ['in', ['get', 't'], ['literal', ['lab', 'total']]] as never,
				layout: {
					'text-field': ['get', 'label'],
					'text-font': ['Noto Sans Bold'],
					'text-size': ['case', ['==', ['get', 't'], 'total'], 13, 11] as never,
					'text-offset': ['case', ['==', ['get', 't'], 'total'], ['literal', [0, -1.3]], ['literal', [0, 0]]] as never,
					'text-allow-overlap': true,
					'text-ignore-placement': true
				},
				paint: { 'text-color': '#7c2d12', 'text-halo-color': '#ffffff', 'text-halo-width': 2 }
			});
		// immer obenauf
		for (const id of [...IDS].reverse()) if (map.getLayer(id)) map.moveLayer(id);
		this.onChange(this.info());
	}

	remove() {
		L.removeLayers(this.map, IDS);
		if (this.map.getSource(SRC)) this.map.removeSource(SRC);
	}
}
