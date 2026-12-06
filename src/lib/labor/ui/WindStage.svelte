<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import type { Map as MlMap, MapLayerMouseEvent, MapMouseEvent } from 'maplibre-gl';
	import type { LaborMeta } from '../core/grid';
	import { toLambert, toLonLat } from '../core/grid';
	import type { LaborClient } from '../worker/client';
	import type { LaborState } from '../state.svelte';
	import { existingKey, DEFAULT_NOISE, DEFAULT_NOISE_LIMIT, DEFAULT_PATTERN, type PatternSettings, type Evaluation, type NoiseLimitSettings, type Turbine, type WindInfo } from '../wind/types';
	import * as L from './mapLayers';
	import { drawPolygon, type DrawCtl } from './draw';
	import { device, fromTouch, defaultBudgetMs } from './device.svelte';
	import DrawBar from './DrawBar.svelte';
	import Sheet, { type Level } from './Sheet.svelte';
	import WindRose from './WindRose.svelte';
	import { TURBINE_LAYER, TURBINE_TILES } from '$lib/config/tiles';
	import { VectorTile } from '@mapbox/vector-tile';
	import Pbf from 'pbf';
	import EconomyPanel from './EconomyPanel.svelte';
	import NoisePanel from './NoisePanel.svelte';
	import ShadowPanel from './ShadowPanel.svelte';
	import { EIGEN_RGBA, swatch } from './palette';
	import { laborFile, WIND_FILES } from '../data';
	import { processRose, roseSpacingWeights, requiredDistance } from '../wind/spacing';
	import { Measure, type MeasureInfo } from './measureLayer';
	import { fmtLen, type XY } from '../core/measure';
	import { zoneText } from './zoneText';
	import { tapAction } from './tapAction';
	import { makeVariant, metricsOf, sameTurbines, settingsShort } from './variants';
	import type { OptimizeProgress, Variant, WindSettings as WindSettingsT } from '../wind/types';

	let { st, map, client, meta, onBack }: { st: LaborState; map: MlMap; client: LaborClient; meta: LaborMeta; onBack: () => void } =
		$props();

	// Winddaten neben dem Flächenprodukt (PUBLIC_LABOR_DATA_BASE)
	const WIND_TIF = laborFile(WIND_FILES.tif);
	const ROSES = laborFile(WIND_FILES.rosen);

	let info = $state<WindInfo | null>(null);
	let ev = $state<Evaluation | null>(null);
	let mainDeg = $state(0);
	let status = $state('Lade Winddaten …');
	let placing = $state(false);
	let optimizing = $state(false);
	let optPhase = $state('');
	let spread = $state<[number, number] | null>(null);
	/** Protokoll der Schritte, neueste zuletzt */
	let optLog = $state<string[]>([]);
	let budget = $state(defaultBudgetMs());
	let selectedId = $state<string | null>(null);
	let toast = $state<string | null>(null);
	let ecoOpen = $state(false);
	let drawingKind = $state<'blocked' | 'search' | null>(null);
	let osmCount = $state(0);
	let osmNote = $state('');
	let stopDraw: (() => void) | null = null;
	let drawCtl = $state<DrawCtl | null>(null);
	let drawN = $state(0);
	/** Am Finger: was ein Tippen auf der Karte tut (eindeutig statt Klick-Varianten) */
	type TMode = 'setzen' | 'auswahl' | 'flaechen' | 'bestand' | 'messen';
	let tmode = $state<TMode>('auswahl');
	/** Schmal: Reiter und Höhe des Sheets, Windrose auf der Karte zugeklappt, Kartenauswahl-Details */
	let wTab = $state('anlagen');
	/** Desktop: Reiter der rechten Leiste (Ergebnis, Lärm, Schatten) */
	let rTab = $state<'ergebnis' | 'varianten' | 'laerm' | 'schatten'>('ergebnis');
	/** Offener Lärm-/Schatten-Reiter (Ebene nur dann sichtbar) */
	const impactTab = $derived.by(() => {
		const t = device.narrow ? wTab : wRight ? rTab : '';
		return t === 'laerm' || t === 'schatten' ? t : null;
	});
	let wLevel = $state<Level>(device.short ? 'min' : 'half');
	let roseOpen = $state(false);
	/** Desktop: Leisten ein- oder ausgeklappt */
	let wLeft = $state(true);
	let wRight = $state(true);
	let selMore = $state(false);
	const TMODES: [TMode, string][] = [
		['setzen', 'Setzen'],
		['auswahl', 'Auswählen'],
		['flaechen', 'Flächen'],
		['bestand', 'Bestand'],
		['messen', 'Messen']
	];
	/** Setzen aus (Knopf „Selbst setzen“ und Modus „Setzen“ sind derselbe Zustand) */
	function stopPlacing() {
		if (tmode === 'setzen') tmode = 'auswahl';
		placing = false;
	}
	function setTmode(m: TMode) {
		tmode = m;
		placing = m === 'setzen';
		addingArea = m === 'flaechen';
		windHover = null;
		if (m === 'messen') startMeasure();
		else if (measuring) finishMeasure(false);
	}

	// --- Lineal ------------------------------------------------------------
	/** Werkzeug „Messen“ aktiv: Klick/Tippen setzt Messpunkte statt Windräder */
	let measuring = $state(false);
	let measInfo = $state<MeasureInfo | null>(null);
	let meas: Measure | null = null;
	/** Kanten zum Fangen: gewählte Flächen und Siedlung/HiG (einmal geladen) */
	let selRings: XY[][] = [];
	let rxRings: XY[][] | null = null;
	const ringsOf = (polys: [number, number][][][]) => polys.flat() as XY[][];
	function snapTargets() {
		const ign = new Set(st.wind.ignoredExisting ?? []);
		const points: XY[] = [
			...st.turbines.filter((t) => !t.existing).map((t) => [t.x, t.y] as XY),
			...(st.wind.existingMode === 'keine' ? [] : existing.filter(([x, y]) => !ign.has(existingKey(x, y))))
		];
		const lines = [...selRings, ...ringsOf(st.wind.blocked), ...ringsOf(st.wind.search), ...(rxRings ?? [])];
		return { points, lines };
	}
	function startMeasure() {
		if (!meas) meas = new Measure(map, snapTargets, (i) => (measInfo = i));
		else if (meas.done) meas.clear();
		measuring = true;
		placing = false;
		addingArea = false;
		selectedId = null;
		drawTurbines();
		map.doubleClickZoom.disable();
		map.getCanvas().style.cursor = 'crosshair';
		if (!rxRings) {
			rxRings = [];
			client
				.request({ type: 'rx-outlines' }, 'rx-outlines')
				.then((r) => (rxRings = [...ringsOf(r.siedlung), ...ringsOf(r.hig)]))
				.catch(() => {});
		}
		meas.render();
	}
	/** Messung beenden (Doppelklick, „Fertig“, Esc); die Linie bleibt stehen */
	function finishMeasure(resetMode = true) {
		meas?.finish();
		measuring = false;
		map.doubleClickZoom.enable();
		map.getCanvas().style.cursor = placing ? 'crosshair' : '';
		if (resetMode && tmode === 'messen') setTmode('auswahl');
	}
	function clearMeasure() {
		meas?.clear();
		measInfo = null;
		if (measuring) meas?.render();
	}
	function toggleMeasure() {
		if (measuring) finishMeasure();
		else if (device.touch && !impactTab) setTmode('messen');
		else startMeasure();
	}
	let offMsg: (() => void) | null = null;
	let ready = false;
	let existing: [number, number][] = [];

	const D = $derived(info?.turbine.rotorM ?? 175);
	/** Bestandsanlagen für Lärm/Schatten: dieselbe Auswahl wie für Abstand und Nachlauf */
	const impactExisting = $derived({ mode: st.wind.existingMode ?? 'alle', ignored: st.wind.ignoredExisting ?? [] } as const);

	// --- Windkarte (Global Wind Atlas 150 m) ------------------------------
	let windMode = $state<'aus' | 'ms' | 'flh'>('aus');
	let windLegend = $state<{ min: number; max: number; mode: 'ms' | 'flh' } | null>(null);
	let windHover = $state<{ px: number; py: number; ws: number; flh: number } | null>(null);
	let hoverBusy = false;
	let hoverNext: MapMouseEvent | null = null;

	/** Bild der zulässigen Fläche setzen; bei eingeschalteter Windkarte bleibt es verborgen (nur Umriss). */
	async function setWindPieces(pieces: Parameters<typeof L.setPieces>[2]) {
		await L.setPieces(map, 'labor-wind', pieces);
		if (windMode !== 'aus' || impactTab) L.setPiecesVisible(map, 'labor-wind', false);
	}

	/** Aktueller Modus (nach await neu lesen) */
	const modeNow = () => windMode;

	async function setWindMode(m: 'aus' | 'ms' | 'flh') {
		windMode = m;
		windHover = null;
		if (m === 'aus') {
			L.removePieces(map, 'labor-gwa');
			L.setOutline(map, 'labor-gwa-outline', [], '#000');
			L.setPiecesVisible(map, 'labor-wind', !impactTab);
			windLegend = null;
			return;
		}
		const r = await client.request({ type: 'wind-layer', mode: m }, 'wind-layer');
		if (modeNow() !== m) return;
		await L.setPieces(map, 'labor-gwa', r.pieces, 0.65);
		L.setPiecesVisible(map, 'labor-wind', false);
		windLegend = { min: r.min, max: r.max, mode: m };
		// Umriss der gewählten Flächen über der Windkarte
		const pr = await client.request({ type: 'polygons', ids: $state.snapshot(st.selected) }, 'polygons');
		if (modeNow() !== m) return;
		L.setOutline(map, 'labor-gwa-outline', pr.polys.map((p) => p.polys), '#111', 2);
	}

	/** Anzeige unter der Maus; höchstens eine Anfrage gleichzeitig. */
	async function hoverWind(e: MapMouseEvent) {
		if (windMode === 'aus') return;
		if (hoverBusy) {
			hoverNext = e;
			return;
		}
		hoverBusy = true;
		try {
			const [x, y] = toLambert(e.lngLat.lng, e.lngLat.lat);
			const r = await client.request({ type: 'wind-at', x, y }, 'wind-at');
			windHover = r.ws != null && r.flh != null && modeNow() !== 'aus' ? { px: e.point.x, py: e.point.y, ws: r.ws, flh: r.flh } : null;
		} finally {
			hoverBusy = false;
		}
		const nx = hoverNext;
		hoverNext = null;
		if (nx) hoverWind(nx);
	}
	const hoverOut = () => (windHover = null);
	const windTicks = (lg: { min: number; max: number; mode: 'ms' | 'flh' }) =>
		lg.mode === 'ms' ? [4, 5, 6, 7, 8, 9] : [1500, 2000, 2500, 3000, 3500, 4000];
	const rampCss = 'linear-gradient(to right, #ffffcc, #c7e9b4, #7fcdbb, #41b6c4, #2c7fb8, #253494, #3f007d)';
	const fmt = (v: number, d = 1) => v.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });

	function flash(msg: string) {
		toast = msg;
		setTimeout(() => (toast = toast === msg ? null : toast), 3500);
	}

	// --- Bestandsanlagen: dieselben wie auf der Dashboard-Karte ----------------
	// Aus den Vektorkacheln der Dashboard-Karte (TURBINE_TILES, jede Anlage auf
	// jeder Zoomstufe), direkt auf Zoom 12 gelesen. Keine eigene Datei, keine
	// Abfrage bei Overpass. Die Punkte bleiben im Browser (Abstand und
	// Nachlauf), sie werden nicht exportiert.
	async function existingTurbines(): Promise<[number, number][]> {
		const a = st.area!;
		const p = meta.pixel_m;
		const [ox, oy] = meta.origin;
		const m = 3000;
		const sw = toLonLat(ox + a.c0 * p - m, oy - a.r1 * p - m);
		const ne = toLonLat(ox + a.c1 * p + m, oy - a.r0 * p + m);
		const z = 12;
		const n = 2 ** z;
		const tx = (lon: number) => Math.floor(((lon + 180) / 360) * n);
		const ty = (lat: number) => {
			const r = (lat * Math.PI) / 180;
			return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
		};
		try {
			const jobs: Promise<[number, number][]>[] = [];
			for (let x = tx(sw[0]); x <= tx(ne[0]); x++)
				for (let y = ty(ne[1]); y <= ty(sw[1]); y++)
					jobs.push(
						(async () => {
							const url = TURBINE_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
							const r = await fetch(url);
							if (r.status === 204 || r.status === 404) return [];
							if (!r.ok) throw new Error(`Kachel ${r.status}`);
							const buf = await r.arrayBuffer();
							if (!buf.byteLength) return [];
							const layer = new VectorTile(new Pbf(buf)).layers[TURBINE_LAYER];
							const pts: [number, number][] = [];
							for (let i = 0; layer && i < layer.length; i++) {
								const g = layer.feature(i).toGeoJSON(x, y, z).geometry;
								if (g.type === 'Point') pts.push(g.coordinates as [number, number]);
							}
							return pts;
						})()
					);
			const seen = new Set<string>();
			const out: [number, number][] = [];
			for (const [lon, lat] of (await Promise.all(jobs)).flat()) {
				if (lon < sw[0] || lon > ne[0] || lat < sw[1] || lat > ne[1]) continue;
				const k = `${lon.toFixed(5)},${lat.toFixed(5)}`;
				if (seen.has(k)) continue;
				seen.add(k);
				out.push(toLambert(lon, lat));
			}
			osmNote = '';
			return out;
		} catch (e) {
			osmNote = `Bestandsanlagen nicht geladen (${e}); sie fehlen in Abstand und Nachlauf.`;
			return [];
		}
	}

	onMount(async () => {
		const osm = await existingTurbines();
		osmCount = osm.length;
		existing = osm;
		offMsg = client.on((m) => {
			if (m.type === 'wind-eval') onEval(m.eval);
			if (m.type === 'wind-progress') {
				if (!optimizing) return;
				optPhase = m.progress.phase;
				spread = m.progress.spread;
				if (m.progress.log) optLog = [...optLog, m.progress.log].slice(-8);
				st.turbines = [...st.turbines.filter((t) => t.locked), ...m.progress.turbines.filter((t) => !t.locked)];
				onEval(m.progress.evaluation);
				if (m.progress.done) {
					optimizing = false;
					onOptimizeDone(m.progress);
				}
			}
		});
		const r = await client.request(
			{
				type: 'wind-init',
				ids: $state.snapshot(st.selected),
				windTifUrl: WIND_TIF,
				rosesUrl: ROSES,
				osmTurbines: osm,
				settings: $state.snapshot(st.wind)
			},
			'wind-ready'
		);
		info = r.info;
		mainDeg = r.info.mainDirDeg;
		status = '';
		await setWindPieces(r.info.pieces);
		ready = true;
		evaluate();
		setupMap();
		refreshSelection();
	});

	onDestroy(() => teardown());

	export function teardown() {
		stopDraw?.();
		meas?.remove();
		meas = null;
		map.doubleClickZoom.enable();
		offMsg?.();
		offMsg = null;
		if (optimizing) client.send({ type: 'cancel' });
		L.removePieces(map, 'labor-wind');
		L.removePieces(map, 'labor-gwa');
		L.removeLayers(map, ['labor-gwa-outline', 'labor-zone']);
		L.removeLayers(map, [
			'labor-turb-lock',
			'labor-turb-pct',
			'labor-turb-rotor',
			'labor-turb-line',
			'labor-turb-pt',
			'labor-turb',
			'labor-turb-sel-l',
			'labor-turb-sel',
			'labor-wpoly-l',
			'labor-wpoly-f',
			'labor-wpoly'
		]);
		unbind?.();
		unbind = null;
	}

	export function redraw() {
		if (!info) return;
		setWindPieces(info.pieces);
		drawTurbines();
		drawPolys();
	}

	// --- Rechnen ----------------------------------------------------------
	let pend = false;
	function evaluate() {
		if (!ready || optimizing || pend) return;
		pend = true;
		requestAnimationFrame(() => {
			pend = false;
			client.send({ type: 'wind-eval', turbines: $state.snapshot(st.turbines), settings: $state.snapshot(st.wind) });
		});
	}

	let pendingCheck: { id: string; revert: () => void } | null = null;
	/** Abstände beim Setzen erzwingen (Vorgabe an) */
	const enforce = () => st.wind.enforceSpacing !== false;
	/** Tooltip über einer unzulässigen Anlage */
	let turbTip = $state<{ px: number; py: number; lines: string[] } | null>(null);
	function onEval(e: Evaluation) {
		if (e.pieces && info) {
			info.pieces = e.pieces;
			setWindPieces(e.pieces);
		}
		if (e.mainDirDeg !== undefined) mainDeg = e.mainDirDeg;
		ev = e;
		if (pendingCheck) {
			const r = e.turbines.find((t) => t.id === pendingCheck!.id);
			if (r && !r.valid && !enforce()) {
				// frei setzen: bleibt stehen, markiert
				flash(`Abstand unterschritten: ${r.details?.[0] ?? r.reason}`);
				pendingCheck = null;
			} else if (r && !r.valid) {
				flash(`Nicht zulässig: ${r.reason}`);
				const rv = pendingCheck.revert;
				pendingCheck = null;
				rv();
				return;
			}
			if (r) pendingCheck = null;
		}
		drawTurbines();
	}

	$effect(() => {
		// Lärm/Schatten-Anzeige löst keine neue Ertragsrechnung aus; Wind, Gelände und
		// Bestand des Lärms schon (Höchstpegel an Siedlung/HiG und Lärmgrenzen)
		const { noise: n, shadow: _s, ...rest } = st.wind;
		JSON.stringify([rest, n?.ws, n?.gelaende, n?.bestand]);
		if (!optimizing) evaluate();
	});

	// Lärm-/Schattenfeld ersetzt die Potenzialfläche, solange der Reiter offen ist
	$effect(() => {
		const open = !!impactTab;
		if (!info) return;
		L.setPiecesVisible(map, 'labor-wind', !open && windMode === 'aus');
	});

	// --- Karte: Windräder --------------------------------------------------
	function circle(x: number, y: number, r: number, n = 48): [number, number][] {
		const ring: [number, number][] = [];
		for (let i = 0; i <= n; i++) {
			const a = (i / n) * 2 * Math.PI;
			ring.push(toLonLat(x + r * Math.cos(a), y + r * Math.sin(a)));
		}
		return ring;
	}

	function drawTurbines() {
		const res = new Map((ev?.turbines ?? []).map((t) => [t.id, t]));
		const feats: GeoJSON.Feature[] = [];
		for (const t of st.turbines) {
			const r = res.get(t.id);
			const props = {
				id: t.id,
				loss: r?.lossPct ?? 0,
				// Anteil des Ertrags, den der Standort allein (ohne Nachlauf) hätte
				pct: r ? `${Math.round(100 - r.lossPct)} %` : '',
				locked: t.locked ? 1 : 0,
				valid: r ? (r.valid ? 1 : 0) : 1,
				// frei gesetzt (Abstände nicht erzwungen): orange statt rot
				soft: enforce() ? 0 : 1,
				sel: t.id === selectedId ? 1 : 0,
				ex: 0
			};
			feats.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [circle(t.x, t.y, D / 2)] } });
			feats.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: toLonLat(t.x, t.y) } });
		}
		const ign = new Set(st.wind.ignoredExisting ?? []);
		const allOff = st.wind.existingMode === 'keine';
		for (const [x, y] of existing)
			feats.push({
				type: 'Feature',
				// ign = 1: ignoriert (blass, rot umrandet); Klick schaltet um
				properties: { id: `ex:${existingKey(x, y)}`, ex: 1, ign: allOff || ign.has(existingKey(x, y)) ? 1 : 0, loss: 0, locked: 1, valid: 1, sel: 0 },
				geometry: { type: 'Point', coordinates: toLonLat(x, y) }
			});
		L.setGeojson(map, 'labor-turb', L.fcOf(feats));
		if (!map.getLayer('labor-turb-rotor')) {
			const lossColor = ['interpolate', ['linear'], ['get', 'loss'], 0, '#1a9850', 6, '#fee08b', 12, '#f46d43', 20, '#a50026'];
			map.addLayer({
				id: 'labor-turb-rotor',
				type: 'fill',
				source: 'labor-turb',
				filter: ['==', ['geometry-type'], 'Polygon'],
				paint: { 'fill-color': lossColor as never, 'fill-opacity': 0.35 }
			});
			map.addLayer({
				id: 'labor-turb-line',
				type: 'line',
				source: 'labor-turb',
				filter: ['==', ['geometry-type'], 'Polygon'],
				paint: {
					'line-color': ['case', ['==', ['get', 'valid'], 0], ['case', ['==', ['get', 'soft'], 1], '#f28c00', '#e00000'], ['==', ['get', 'sel'], 1], '#b00060', '#222'] as never,
					'line-width': ['case', ['==', ['get', 'valid'], 0], 3, ['==', ['get', 'locked'], 1], 2.5, 1] as never
				}
			});
			map.addLayer({
				id: 'labor-turb-pt',
				type: 'circle',
				source: 'labor-turb',
				filter: ['==', ['geometry-type'], 'Point'],
				paint: {
					'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 6] as never,
					'circle-color': ['case', ['==', ['get', 'ign'], 1], '#e5e5e5', ['==', ['get', 'ex'], 1], '#8a8a8a', lossColor] as never,
					'circle-stroke-color': ['case', ['==', ['get', 'ign'], 1], '#c8102e', ['==', ['get', 'ex'], 1], '#fff', ['==', ['get', 'locked'], 1], '#000', '#fff'] as never,
					'circle-stroke-width': ['case', ['==', ['get', 'locked'], 1], 2.5, 1.2] as never
				}
			});
		}
		if (!map.hasImage('labor-lock')) map.addImage('labor-lock', lockIcon(), { pixelRatio: 2 });
		if (!map.getLayer('labor-turb-lock'))
			map.addLayer({
				id: 'labor-turb-lock',
				type: 'symbol',
				source: 'labor-turb',
				filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'ex'], 0], ['==', ['get', 'locked'], 1]],
				layout: { 'icon-image': 'labor-lock', 'icon-offset': [14, -14], 'icon-allow-overlap': true, 'icon-ignore-placement': true }
			});
		if (!map.getLayer('labor-turb-pct'))
			map.addLayer({
				id: 'labor-turb-pct',
				type: 'symbol',
				source: 'labor-turb',
				filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'ex'], 0]],
				minzoom: device.narrow ? 13 : 11,
				layout: {
					'text-field': ['get', 'pct'],
					'text-font': ['Noto Sans Bold'],
					'text-size': 11,
					'text-offset': [0, 1.3],
					'text-allow-overlap': false
				},
				paint: { 'text-color': '#1a1a2e', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 }
			});
		drawSelection();
	}

	/** Kleines Schloss als Kartensymbol für fixierte Anlagen (Schriften der Karte haben kein Emoji). */
	function lockIcon(): ImageData {
		const c = document.createElement('canvas');
		c.width = c.height = 32;
		const g = c.getContext('2d')!;
		g.fillStyle = '#ffffff';
		g.beginPath();
		g.arc(16, 16, 15, 0, Math.PI * 2);
		g.fill();
		g.strokeStyle = '#1a1a2e';
		g.lineWidth = 3;
		g.beginPath();
		g.arc(16, 13, 5.5, Math.PI, 0);
		g.stroke();
		g.fillStyle = '#1a1a2e';
		g.fillRect(8.5, 13, 15, 11);
		return g.getImageData(0, 0, 32, 32);
	}

	/** Gewichte der Abstandsform „Windrose“ aus der jetzigen (gedrehten/geschärften) Rose, wie im Worker. */
	const spacingW = $derived.by(() => {
		if (!info) return null;
		const r = processRose(info.freq, info.ratio, st.wind.roseRotate, st.wind.roseSharpen);
		return roseSpacingWeights(r.freq, r.ratio);
	});

	/** Abstandsform und Nachlauffächer der ausgewählten Anlage. */
	function drawSelection() {
		const feats: GeoJSON.Feature[] = [];
		const rad = (mainDeg * Math.PI) / 180;
		const ax = Math.sin(rad),
			ay = Math.cos(rad),
			bx = Math.cos(rad),
			by = -Math.sin(rad);
		// Abstandsoval nach Hauptwindrichtung um JEDE eigene Anlage (blass),
		// um die ausgewählte kräftiger; dazu deren Nachlauffächer.
		for (const t of st.turbines) {
			const sel = t.id === selectedId;
			if (!st.wind.freeSpacing && (sel || !device.narrow)) {
				// Abstandsform (Windrose oder Ellipse). Halbe Größe um die übrigen:
				// zwei Formen berühren sich genau beim Mindestabstand
				const k = sel ? 1 : 0.5;
				const ring: [number, number][] = [];
				if ((st.wind.spacingRule ?? 'rose') === 'rose' && spacingW) {
					for (let i = 0; i <= 72; i++) {
						const deg = i * 5;
						const r = k * requiredDistance(spacingW, deg, st.wind.spacingAcross * D, st.wind.spacingAlong * D);
						const a = (deg * Math.PI) / 180;
						ring.push(toLonLat(t.x + Math.sin(a) * r, t.y + Math.cos(a) * r));
					}
				} else {
					const la = st.wind.spacingAlong * D * k,
						lc = st.wind.spacingAcross * D * k;
					for (let i = 0; i <= 48; i++) {
						const a = (i / 48) * 2 * Math.PI;
						ring.push(toLonLat(t.x + Math.cos(a) * la * ax + Math.sin(a) * lc * bx, t.y + Math.cos(a) * la * ay + Math.sin(a) * lc * by));
					}
				}
				feats.push({ type: 'Feature', properties: { k: sel ? 'ell' : 'ell-all' }, geometry: { type: 'Polygon', coordinates: [ring] } });
			}
			if (!sel) continue;
			// Nachlauf blass in Hauptwindrichtung (der Wind weht von mainDeg weg)
			const len = 12 * D;
			const wdt = D / 2 + 0.042 * 2.5 * len;
			const fan: [number, number][] = [
				toLonLat(t.x - (D / 2) * bx, t.y - (D / 2) * by),
				toLonLat(t.x - ax * len - wdt * bx, t.y - ay * len - wdt * by),
				toLonLat(t.x - ax * len + wdt * bx, t.y - ay * len + wdt * by),
				toLonLat(t.x + (D / 2) * bx, t.y + (D / 2) * by)
			];
			fan.push(fan[0]);
			feats.push({ type: 'Feature', properties: { k: 'fan' }, geometry: { type: 'Polygon', coordinates: [fan] } });
		}
		L.setGeojson(map, 'labor-turb-sel', L.fcOf(feats));
		if (!map.getLayer('labor-turb-sel')) {
			map.addLayer(
				{
					id: 'labor-turb-sel',
					type: 'fill',
					source: 'labor-turb-sel',
					paint: {
						'fill-color': ['case', ['==', ['get', 'k'], 'fan'], '#3b6fd6', '#b00060'] as never,
						'fill-opacity': ['case', ['==', ['get', 'k'], 'fan'], 0.12, ['==', ['get', 'k'], 'ell'], 0.05, 0] as never
					}
				},
				'labor-turb-rotor'
			);
			map.addLayer(
				{
					id: 'labor-turb-sel-l',
					type: 'line',
					source: 'labor-turb-sel',
					filter: ['in', ['get', 'k'], ['literal', ['ell', 'ell-all']]],
					paint: {
						'line-color': ['case', ['==', ['get', 'k'], 'ell'], '#b00060', '#1e3689'] as never,
						'line-width': ['case', ['==', ['get', 'k'], 'ell'], 1.5, 1] as never,
						'line-opacity': ['case', ['==', ['get', 'k'], 'ell'], 1, 0.55] as never,
						'line-dasharray': [3, 2]
					}
				},
				'labor-turb-rotor'
			);
		}
	}

	function drawPolys() {
		const f = (polys: [number, number][][][], k: string): GeoJSON.Feature[] =>
			polys.map((p) => ({
				type: 'Feature',
				properties: { k },
				geometry: { type: 'Polygon', coordinates: p.map((r) => r.map(([x, y]) => toLonLat(x, y))) }
			}));
		L.setGeojson(map, 'labor-wpoly', L.fcOf([...f(st.wind.blocked, 'blocked'), ...f(st.wind.search, 'search')]));
		// Schraffur wie die Edits im Flächenlabor (Muster legt setEdits beim Wechsel an)
		if (!map.getLayer('labor-wpoly-f') && map.hasImage('labor-hatch')) {
			map.addLayer({ id: 'labor-wpoly-f', type: 'fill', source: 'labor-wpoly', paint: { 'fill-pattern': 'labor-hatch', 'fill-opacity': 0.55 } });
		}
		if (!map.getLayer('labor-wpoly-l')) {
			map.addLayer({
				id: 'labor-wpoly-l',
				type: 'line',
				source: 'labor-wpoly',
				paint: {
					'line-color': ['case', ['==', ['get', 'k'], 'blocked'], BLOCK_LINE, SEARCH_LINE] as never,
					'line-width': 2.2
				}
			});
		}
	}

	// --- Karte: Bedienung ----------------------------------------------------
	function placeAt(x: number, y: number) {
		const id = 'm' + Math.random().toString(36).slice(2, 9);
		checkpoint2();
		st.turbines = [...st.turbines, { id, x, y, locked: true }];
		selectedId = id;
		pendingCheck = {
			id,
			revert: () => {
				st.turbines = st.turbines.filter((t) => t.id !== id);
				selectedId = null;
				evaluate();
			}
		};
		evaluate();
	}

	/** Nächste Anlage im Umkreis von 24 px (44-px-Ziel am Finger); own = eigene, sonst Bestand */
	function nearestTurbine(px: number, py: number, own: boolean): string | null {
		if (!map.getLayer('labor-turb-pt')) return null;
		const r = 24;
		const hits = map.queryRenderedFeatures(
			[
				[px - r, py - r],
				[px + r, py + r]
			],
			{ layers: ['labor-turb-pt'] }
		);
		let best: string | null = null;
		let bd = Infinity;
		for (const f of hits) {
			const id = f.properties?.id as string;
			if (!id || id.startsWith('ex:') === own) continue;
			const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
			const p = map.project([lon, lat]);
			const d = Math.hypot(p.x - px, p.y - py);
			if (d < bd && d <= r) {
				bd = d;
				best = id;
			}
		}
		return best;
	}

	/** Windwert antippen (statt Maus darüber) */
	async function tapWind(px: number, py: number) {
		const l = map.unproject([px, py]);
		const [x, y] = toLambert(l.lng, l.lat);
		const r = await client.request({ type: 'wind-at', x, y }, 'wind-at');
		windHover = r.ws != null && r.flh != null && modeNow() !== 'aus' ? { px, py, ws: r.ws, flh: r.flh } : null;
	}

	async function toggleAreaAt(x: number, y: number) {
		const r = await client.request({ type: 'pick', x, y }, 'pick');
		if (!r.id) return flash('Hier ist keine Restfläche');
		if (st.selected.includes(r.id)) return removeArea(r.id);
		checkpoint2();
		st.selected = [...st.selected, r.id];
		await reinitWind();
	}

	/**
	 * Finger auf der Karte. Ein Finger: Tippen je nach Modus (Setzen /
	 * Auswählen / Flächen / Bestand); die ausgewählte Anlage zieht man direkt,
	 * jede andere nach langem Drücken. Zwei Finger bewegen die Karte und
	 * brechen ein Ziehen ab. Die Maus bleibt bei den MapLibre-Ereignissen.
	 */
	function bindTouch(): () => void {
		const el = map.getCanvasContainer();
		type G = {
			p: [number, number];
			t0: number;
			id: string | null;
			drag: boolean;
			moved: boolean;
			ox: number;
			oy: number;
			snap: Snap2 | null;
			long: boolean;
		};
		let g: G | null = null;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const pt = (t: Touch): [number, number] => {
			const r = el.getBoundingClientRect();
			return [t.clientX - r.left, t.clientY - r.top];
		};
		const startDrag = (gg: G) => {
			const t = st.turbines.find((q) => q.id === gg.id);
			if (!t) return;
			gg.drag = true;
			gg.ox = t.x;
			gg.oy = t.y;
			gg.snap = snap2();
			map.dragPan.disable();
		};
		const abort = () => {
			clearTimeout(timer);
			if (g?.drag) {
				const t = st.turbines.find((q) => q.id === g!.id);
				if (t) {
					t.x = g.ox;
					t.y = g.oy;
				}
				drawTurbines();
				evaluate();
			}
			g = null;
			map.dragPan.enable();
		};
		const start = (e: TouchEvent) => {
			if (e.touches.length > 1) return abort();
			if (optimizing || drawingKind || !ready) return;
			const p = pt(e.touches[0]);
			const own = !measuring && (tmode === 'setzen' || tmode === 'auswahl') ? nearestTurbine(p[0], p[1], true) : null;
			g = { p, t0: performance.now(), id: own, drag: false, moved: false, ox: 0, oy: 0, snap: null, long: false };
			if (own && own === selectedId) {
				startDrag(g);
				if (e.cancelable) e.preventDefault();
			} else if (own) {
				// langes Drücken: auswählen und ziehen
				const gg = g;
				timer = setTimeout(() => {
					if (g !== gg || gg.moved) return;
					gg.long = true;
					selectedId = gg.id;
					drawTurbines();
					startDrag(gg);
					navigator.vibrate?.(15);
				}, 450);
			}
		};
		const move = (e: TouchEvent) => {
			if (!g || e.touches.length !== 1) return;
			const p = pt(e.touches[0]);
			if (Math.hypot(p[0] - g.p[0], p[1] - g.p[1]) > 8) {
				g.moved = true;
				if (!g.drag) clearTimeout(timer);
			}
			if (!g.drag) return;
			if (e.cancelable) e.preventDefault();
			const l = map.unproject(p);
			const [x, y] = toLambert(l.lng, l.lat);
			const t = st.turbines.find((q) => q.id === g!.id);
			if (t) {
				t.x = x;
				t.y = y;
			}
			drawTurbines();
			evaluate();
		};
		const end = (e: TouchEvent) => {
			if (e.touches.length) return;
			clearTimeout(timer);
			const gg = g;
			g = null;
			map.dragPan.enable();
			if (!gg) return;
			if (gg.drag) {
				if (e.cancelable) e.preventDefault();
				if (!gg.moved) {
					// Tippen auf die ausgewählte Anlage hebt die Auswahl auf (nach langem Drücken nicht)
					if (!gg.long) selectedId = null;
					drawTurbines();
					return;
				}
				selectedId = gg.id;
				if (gg.snap) {
					undo2 = [...undo2.slice(-99), gg.snap];
					redo2 = [];
				}
				const id = gg.id!;
				// rastet nicht ein, wenn unzulässig: zurück an die alte Stelle
				pendingCheck = {
					id,
					revert: () => {
						const t = st.turbines.find((q) => q.id === id);
						if (t) {
							t.x = gg.ox;
							t.y = gg.oy;
						}
						evaluate();
					}
				};
				evaluate();
				return;
			}
			if (gg.moved || performance.now() - gg.t0 > 600) return; // Karte verschoben
			if (e.cancelable) e.preventDefault(); // kein Ersatz-Klick
			tap(gg.p, gg.id);
		};
		const tap = ([px, py]: [number, number], own: string | null) => {
			const l = map.unproject([px, py]);
			const [x, y] = toLambert(l.lng, l.lat);
			const act = tapAction({ measuring, impactTab: !!impactTab, tmode, placing, own: !!own });
			if (act === 'messen') return meas?.add(l, 22);
			if (act === 'wert') {
				// Reiter Lärm/Schatten: Tippen zeigt den Wert an der Stelle (kein Setzen)
				const r = el.getBoundingClientRect();
				map.fire('impacttap' as never, { point: { x: px, y: py }, lngLat: l, originalEvent: { clientX: px + r.left, clientY: py + r.top } } as never);
				return;
			}
			if (act === 'bestand') {
				const ex = nearestTurbine(px, py, false);
				if (ex) toggleExisting(ex.slice(3));
				else flash('Graue Bestandsanlage antippen');
				return;
			}
			if (act === 'flaeche') return void toggleAreaAt(x, y);
			if (act === 'auswaehlen') {
				selectedId = own;
				drawTurbines();
				return;
			}
			if (act === 'setzen') return placeAt(x, y);
			// Auswählen: Tippen ins Leere hebt die Auswahl auf und zeigt den Windwert
			if (selectedId) {
				selectedId = null;
				drawTurbines();
			}
			if (windMode !== 'aus') tapWind(px, py);
			else windHover = null;
		};
		const o = { capture: true, passive: false } as const;
		el.addEventListener('touchstart', start, o);
		el.addEventListener('touchmove', move, o);
		el.addEventListener('touchend', end, o);
		el.addEventListener('touchcancel', abort, o);
		return () => {
			clearTimeout(timer);
			el.removeEventListener('touchstart', start, o);
			el.removeEventListener('touchmove', move, o);
			el.removeEventListener('touchend', end, o);
			el.removeEventListener('touchcancel', abort, o);
		};
	}

	let unbind: (() => void) | null = null;
	function setupMap() {
		drawPolys();
		let drag: { id: string; ox: number; oy: number; moved: boolean } | null = null;
		let dragSnap: Snap2 | null = null;
		const down = (e: MapLayerMouseEvent) => {
			if (fromTouch() || measuring) return;
			const id = e.features?.[0]?.properties?.id as string | undefined;
			if (!id || optimizing) return;
			e.preventDefault();
			// Bestandsanlage: Klick schaltet „ignorieren" um
			if (id.startsWith('ex:')) {
				toggleExisting(id.slice(3));
				return;
			}
			const t = st.turbines.find((x) => x.id === id);
			if (!t) return;
			drag = { id, ox: t.x, oy: t.y, moved: false };
			dragSnap = snap2();
			map.dragPan.disable();
		};
		const move = (e: MapMouseEvent) => {
			if (!drag || fromTouch()) return;
			drag.moved = true;
			const [x, y] = toLambert(e.lngLat.lng, e.lngLat.lat);
			const t = st.turbines.find((q) => q.id === drag!.id);
			if (t) {
				t.x = x;
				t.y = y;
			}
			drawTurbines();
			evaluate();
		};
		const up = () => {
			if (!drag) return;
			const d = drag;
			drag = null;
			map.dragPan.enable();
			if (!d.moved) {
				selectedId = selectedId === d.id ? null : d.id;
				drawTurbines();
				return;
			}
			selectedId = d.id;
			if (dragSnap) {
				undo2 = [...undo2.slice(-99), dragSnap];
				redo2 = [];
				dragSnap = null;
			}
			// rastet nicht ein, wenn unzulässig: zurück an die alte Stelle
			pendingCheck = {
				id: d.id,
				revert: () => {
					const t = st.turbines.find((q) => q.id === d.id);
					if (t) {
						t.x = d.ox;
						t.y = d.oy;
					}
					evaluate();
				}
			};
			evaluate();
		};
		let suppressClick = false;
		const click = (e: MapMouseEvent) => {
			if (fromTouch()) return; // Finger: eigene Behandlung (bindTouch)
			if (suppressClick) return void (suppressClick = false);
			if (measuring) return meas?.add(e.lngLat);
			if (optimizing || drawingKind) return;
			const hit = map.queryRenderedFeatures(e.point, { layers: ['labor-turb-pt'] });
			if (hit.length) return;
			const [x, y] = toLambert(e.lngLat.lng, e.lngLat.lat);
			// Ohne Setzen: Klick wählt Flächen ab bzw. (im Hinzufügen-Modus) dazu
			if (!placing) {
				if (selectedId) return;
				addAreaAt(x, y);
				return;
			}
			placeAt(x, y);
		};
		const measMove = (e: MapMouseEvent) => {
			if (measuring && !fromTouch()) meas?.move(e.lngLat);
		};
		const dbl = (e: MapMouseEvent) => {
			if (!measuring) return;
			e.preventDefault();
			finishMeasure();
		};
		const key = (e: KeyboardEvent) => {
			const typing = document.activeElement && document.activeElement !== document.body && document.activeElement.tagName !== 'BUTTON';
			// Lineal: Esc/Enter beendet, Entf/Rücktaste löscht die Messung
			if (!typing && !selectedId && (measuring || measInfo?.n)) {
				if (e.key === 'Escape' || (e.key === 'Enter' && measuring)) return finishMeasure();
				if (e.key === 'Delete' || e.key === 'Backspace') {
					e.preventDefault();
					return clearMeasure();
				}
			}
			if (!selectedId || drawingKind || typing) return;
			if (e.key === 'Delete' || e.key === 'Backspace') removeSelected();
			// L fixiert bzw. löst die ausgewählte Anlage (z. B. gleich nach dem Verschieben)
			else if (e.key === 'l' || e.key === 'L') {
				e.preventDefault();
				toggleLock(selectedId);
				const t = st.turbines.find((x) => x.id === selectedId);
				if (t) flash(t.locked ? 'Anlage fixiert (L)' : 'Anlage gelöst (L)');
			}
		};
		const enter = () => (map.getCanvas().style.cursor = 'move');
		const leave = () => {
			map.getCanvas().style.cursor = placing || measuring ? 'crosshair' : '';
			turbTip = null;
		};
		/** Tooltip: welcher Abstand um wie viel unterschritten ist */
		const tip = (e: MapLayerMouseEvent) => {
			const id = e.features?.[0]?.properties?.id as string | undefined;
			const r = id ? res.get(id) : undefined;
			turbTip = r && !r.valid && !drag ? { px: e.point.x, py: e.point.y, lines: r.details?.length ? r.details : [r.reason ?? 'unzulässig'] } : null;
		};
		map.on('mousedown', 'labor-turb-pt', down);
		map.on('mouseenter', 'labor-turb-pt', enter);
		map.on('mouseleave', 'labor-turb-pt', leave);
		map.on('mousemove', 'labor-turb-pt', tip);
		map.on('mousemove', move);
		map.on('mousemove', hoverWind);
		map.on('mouseout', hoverOut);
		map.on('mouseup', up);
		map.on('click', click);
		map.on('mousemove', measMove);
		map.on('dblclick', dbl);
		window.addEventListener('keydown', key);
		const offTouch = bindTouch();
		unbind = () => {
			offTouch();
			map.off('mousedown', 'labor-turb-pt', down);
			map.off('mouseenter', 'labor-turb-pt', enter);
			map.off('mouseleave', 'labor-turb-pt', leave);
			map.off('mousemove', 'labor-turb-pt', tip);
			map.off('mousemove', move);
			map.off('mousemove', hoverWind);
			map.off('mouseout', hoverOut);
			map.off('mouseup', up);
			map.off('click', click);
			map.off('mousemove', measMove);
			map.off('dblclick', dbl);
			window.removeEventListener('keydown', key);
			map.getCanvas().style.cursor = '';
		};
	}

	$effect(() => {
		map.getCanvas().style.cursor = placing || measuring ? 'crosshair' : '';
	});
	// %-Beschriftung je Anlage am Telefon erst ab Zoom 13, Abstandsformen nur der ausgewählten
	$effect(() => {
		const nz = device.narrow;
		if (map.getLayer('labor-turb-pct')) map.setLayerZoomRange('labor-turb-pct', nz ? 13 : 11, 24);
		if (ready) drawTurbines();
	});

	function toggleExisting(key: string) {
		if (st.wind.existingMode === 'keine') return flash('Bestandsanlagen sind ganz abgeschaltet');
		checkpoint2();
		const cur = st.wind.ignoredExisting ?? [];
		const on = cur.includes(key);
		st.wind.ignoredExisting = on ? cur.filter((k) => k !== key) : [...cur, key];
		flash(on ? 'Bestandsanlage wird wieder berücksichtigt' : 'Bestandsanlage ignoriert (Abstand und Nachlauf)');
		drawTurbines();
		evaluate();
	}

	function setEnforce(on: boolean) {
		st.wind.enforceSpacing = on;
		drawTurbines();
	}
	function removeSelected() {
		if (!selectedId) return;
		checkpoint2();
		st.turbines = st.turbines.filter((t) => t.id !== selectedId);
		selectedId = null;
		evaluate();
	}
	function toggleLock(id: string) {
		const t = st.turbines.find((x) => x.id === id);
		if (t) checkpoint2();
		if (t) t.locked = !t.locked;
		evaluate();
	}

	// --- Optimierung -----------------------------------------------------
	function optimize(step: 'alles' | 'start' | 'abkuehlen' = 'alles') {
		if (optimizing) return;
		optimizing = true;
		stopPlacing();
		optPhase = step === 'abkuehlen' ? 'Abkühlen …' : 'Start …';
		checkpoint2(); // ein Schritt je Optimierung
		st.wind.seed = (st.wind.seed % 100000) + 1;
		runInfo = { step, budgetMs: budget, method: methodLabel(st.wind.method) };
		client.send({ type: 'wind-optimize', turbines: $state.snapshot(st.turbines), settings: $state.snapshot(st.wind), budgetMs: budget, step, alts: altRun && step !== 'abkuehlen' ? 3 : 1 });
	}
	const METHODS: [string, string][] = [
		['starts_abkuehlen', 'Starts + Abkühlen'],
		['starts', 'viele Raster (Starts)'],
		['gierig', 'gierig (ein Raster)'],
		['zufall', 'Zufall (Grundlinie)']
	];
	// --- Varianten ----------------------------------------------------------
	/** Ein Lauf liefert die besten 3 deutlich verschiedenen Lösungen */
	let altRun = $state(false);
	/** Art des laufenden Auftrags (für die Kurzform der Einstellungen) */
	let runInfo: { step: string; budgetMs: number; method: string } | null = null;
	const methodLabel = (k: string | undefined) => METHODS.find(([m]) => m === (k ?? 'starts_abkuehlen'))?.[1] ?? '';
	function addVariant(turbines: Turbine[], source: Variant['source'], settings: string, e: Evaluation | null, activate = true): Variant {
		const v = makeVariant(st.variants, turbines, source, settings, e ? metricsOf(e) : null);
		st.variants = [...st.variants, v];
		if (activate) st.activeVariant = v.id;
		return v;
	}
	function onOptimizeDone(p: OptimizeProgress) {
		const r = runInfo;
		runInfo = null;
		if (!r) return;
		const set = settingsShort($state.snapshot(st.wind) as WindSettingsT, { budgetMs: r.budgetMs, method: r.step === 'start' ? 'Startbelegung' : r.step === 'abkuehlen' ? 'weiter abgekühlt' : r.method });
		const all = [...st.turbines.filter((t) => t.locked), ...p.turbines.filter((t) => !t.locked)];
		addVariant(all, 'optimierer', set, p.evaluation);
		(p.alternatives ?? []).forEach((a, i) => addVariant([...st.turbines.filter((t) => t.locked), ...a.turbines.filter((t) => !t.locked)], 'optimierer', `${set} · Alternative ${i + 2}`, a.evaluation, false));
	}
	function saveHand() {
		if (!ev) return;
		const cur = st.variants.find((v) => sameTurbines(v.turbines, st.turbines));
		if (cur) return flash(`Diese Belegung ist schon als Variante ${cur.name} gespeichert`);
		const v = addVariant($state.snapshot(st.turbines) as Turbine[], 'hand', settingsShort($state.snapshot(st.wind) as WindSettingsT, { method: 'Handbelegung' }), ev);
		flash(`Gespeichert als Variante ${v.name}`);
	}
	function loadVariant(v: Variant) {
		if (optimizing) return;
		checkpoint2();
		st.turbines = v.turbines.map((t) => ({ ...t }));
		st.activeVariant = v.id;
		selectedId = null;
		drawTurbines();
		evaluate();
	}
	function removeVariant(v: Variant) {
		st.variants = st.variants.filter((x) => x.id !== v.id);
		if (st.activeVariant === v.id) st.activeVariant = null;
	}
	function renameVariant(v: Variant, name: string) {
		const n = name.trim().slice(0, 40);
		if (!n) return;
		st.variants = st.variants.map((x) => (x.id === v.id ? { ...x, name: n } : x));
	}
	/** Varianten ohne Kennzahlen (aus einem Link) nachrechnen */
	let metricsBusy = false;
	async function fillMetrics() {
		if (metricsBusy || !ready) return;
		metricsBusy = true;
		try {
			for (const v of st.variants) {
				if (v.metrics) continue;
				const r = await client.request({ type: 'wind-metrics', turbines: v.turbines.map((t) => ({ ...t })), settings: $state.snapshot(st.wind) }, 'wind-metrics');
				st.variants = st.variants.map((x) => (x.id === v.id ? { ...x, metrics: metricsOf(r.eval) } : x));
			}
		} finally {
			metricsBusy = false;
		}
	}
	$effect(() => {
		if (info && st.variants.some((v) => !v.metrics)) fillMetrics();
	});
	/** Aktive Variante seit dem Laden von Hand geändert? */
	const activeChanged = $derived.by(() => {
		const a = st.variants.find((v) => v.id === st.activeVariant);
		return a ? !sameTurbines(a.turbines, st.turbines) : false;
	});

	// --- Muster setzen ------------------------------------------------------
	/** Vorgaben des Musters aus der Abstandsregel (wie WindModel.patternDefaults) */
	const patDef = $derived.by(() => {
		const w = st.wind;
		if (w.freeSpacing) return { along: Math.max(5 * D, w.minSpacingD * D), across: Math.max(3 * D, w.minSpacingD * D), angle: mainDeg };
		if ((w.spacingRule ?? 'rose') === 'rose' && spacingW)
			return {
				along: requiredDistance(spacingW, mainDeg, w.spacingAcross * D, w.spacingAlong * D),
				across: requiredDistance(spacingW, mainDeg + 90, w.spacingAcross * D, w.spacingAlong * D),
				angle: mainDeg
			};
		return { along: w.spacingAlong * D, across: w.spacingAcross * D, angle: mainDeg };
	});
	function setMuster(p: Partial<PatternSettings>) {
		st.wind.muster = { ...DEFAULT_PATTERN, ...(st.wind.muster ?? {}), ...p };
	}
	let patternBusy = $state(false);
	async function setPattern() {
		if (optimizing || patternBusy || !ready) return;
		patternBusy = true;
		try {
			const r = (await client.request({ type: 'wind-pattern', turbines: $state.snapshot(st.turbines), settings: $state.snapshot(st.wind) }, 'wind-pattern')).result;
			checkpoint2();
			st.turbines = r.turbines;
			selectedId = null;
			onEval(r.evaluation);
			const f1 = (m: number) => (m / D).toLocaleString('de-AT', { maximumFractionDigits: 1 });
			const kurz = `${f1(r.along)} × ${f1(r.across)} D · ${Math.round(r.angle)}°${r.stagger ? ' versetzt' : ''}`;
			const v = addVariant(r.turbines, 'muster', settingsShort($state.snapshot(st.wind) as WindSettingsT, { muster: kurz }), r.evaluation);
			flash(`Muster ${kurz}: ${r.evaluation.count} Anlagen, gespeichert als Variante ${v.name}`);
			evaluate();
		} finally {
			patternBusy = false;
		}
	}

	function stop() {
		runInfo = null;
		client.send({ type: 'cancel' });
		optimizing = false;
		optPhase = 'gestoppt';
		evaluate();
	}
	function clearFree() {
		checkpoint2();
		st.turbines = st.turbines.filter((t) => t.locked);
		evaluate();
	}
	function lockAll(v: boolean) {
		checkpoint2();
		for (const t of st.turbines) t.locked = v;
		evaluate();
	}

	// --- Zusatzflächen ---------------------------------------------------
	function startPoly(kind: 'blocked' | 'search') {
		stopDraw?.();
		drawingKind = kind;
		stopPlacing();
		drawN = 0;
		stopDraw = drawCtl = drawPolygon(
			map,
			(ring) => {
				const lam = ring.map(([lon, lat]) => toLambert(lon, lat));
				polyCheckpoint();
				if (kind === 'blocked') st.wind.blocked = [...st.wind.blocked, [lam]];
				else st.wind.search = [...st.wind.search, [lam]];
				drawingKind = null;
				stopDraw = null;
				drawCtl = null;
				drawPolys();
			},
			() => {
				drawingKind = null;
				stopDraw = null;
				drawCtl = null;
			},
			(n) => (drawN = n)
		);
	}
	const BLOCK_LINE = '#c8102e';
	const SEARCH_LINE = '#0b6e99';
	const POLY_ROWS = [
		{ k: 'blocked' as const, label: 'Eigener Ausschluss', color: swatch(EIGEN_RGBA), help: 'Fläche für Windräder sperren' },
		{ k: 'search' as const, label: 'Suchfläche', color: 'rgba(11,110,153,0.6)', help: 'Optimierung nur in diesen Flächen' }
	];
	function resetPolys(kind: 'blocked' | 'search') {
		if (!st.wind[kind].length) return;
		polyCheckpoint();
		st.wind[kind] = [];
		drawPolys();
	}
	function removePoly(kind: 'blocked' | 'search', i: number) {
		polyCheckpoint();
		st.wind[kind] = st.wind[kind].filter((_, j) => j !== i);
		drawPolys();
	}

	// --- Rückgängig in Stufe 2 (eigener Stapel, Stufe 1 bleibt unberührt) ---
	// Umfasst Flächenwahl, Zusatzflächen und Anlagen (je Optimierung ein Schritt);
	// Regler der Einstellungen nicht.
	type Snap2 = {
		selected: number[];
		turbines: Turbine[];
		blocked: [number, number][][][];
		search: [number, number][][][];
		ignored: string[];
	};
	let undo2 = $state<Snap2[]>([]);
	let redo2 = $state<Snap2[]>([]);
	const snap2 = (): Snap2 => ({
		selected: [...st.selected],
		turbines: $state.snapshot(st.turbines) as Turbine[],
		blocked: $state.snapshot(st.wind.blocked) as Snap2['blocked'],
		search: $state.snapshot(st.wind.search) as Snap2['search'],
		ignored: [...(st.wind.ignoredExisting ?? [])]
	});
	function checkpoint2() {
		undo2 = [...undo2.slice(-99), snap2()];
		redo2 = [];
	}
	/** Alte Kurzform für die Zusatzflächen */
	const polyCheckpoint = checkpoint2;
	async function restore2(dir: 'undo' | 'redo') {
		if (optimizing) return;
		const from = dir === 'undo' ? undo2 : redo2;
		const s = from[from.length - 1];
		if (!s) return;
		const cur = snap2();
		if (dir === 'undo') {
			undo2 = undo2.slice(0, -1);
			redo2 = [...redo2, cur];
		} else {
			redo2 = redo2.slice(0, -1);
			undo2 = [...undo2, cur];
		}
		const selChanged = s.selected.join(',') !== cur.selected.join(',');
		st.selected = s.selected;
		st.turbines = s.turbines;
		st.wind.blocked = s.blocked;
		st.wind.search = s.search;
		st.wind.ignoredExisting = s.ignored;
		selectedId = null;
		drawPolys();
		drawTurbines();
		if (selChanged) await reinitWind(false);
		else evaluate();
	}
	function onUndoKey(e: KeyboardEvent) {
		const el = e.target as HTMLElement | null;
		if (el && (el.isContentEditable || (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !['range', 'checkbox', 'radio'].includes((el as HTMLInputElement).type)))) return;
		if (!(e.metaKey || e.ctrlKey)) return;
		const k = e.key.toLowerCase();
		if (k === 'z' && !e.shiftKey) {
			e.preventDefault();
			restore2('undo');
		} else if ((k === 'z' && e.shiftKey) || k === 'y') {
			e.preventDefault();
			restore2('redo');
		}
	}

	// --- Flächenwahl in Stufe 2 -------------------------------------------
	let areaList = $state<{ id: number; ha: number }[]>([]);
	let addingArea = $state(false);
	/** Umriss der gewählten Flächen (wie in Stufe 1) und Liste mit Größen. */
	async function refreshSelection() {
		if (!st.selected.length) {
			areaList = [];
			L.setOutline(map, 'labor-sel', [], '#1e3689', 3);
			return;
		}
		const r = await client.request({ type: 'polygons', ids: $state.snapshot(st.selected) }, 'polygons');
		areaList = r.polys.map((p) => ({ id: p.id, ha: p.ha }));
		selRings = r.polys.flatMap((p) => ringsOf(p.polys));
		L.setOutline(map, 'labor-sel', r.polys.map((p) => p.polys), '#1e3689', 3);
		if (windMode !== 'aus') L.setOutline(map, 'labor-gwa-outline', r.polys.map((p) => p.polys), '#111', 2);
	}
	/**
	 * Gewählte Flächen geändert: Windmodell neu aufsetzen. Freie Anlagen, die
	 * jetzt außerhalb liegen, fallen weg; fixierte bleiben (rot markiert).
	 */
	async function reinitWind(dropOutside = true) {
		if (!st.selected.length) {
			flash('Mindestens eine Fläche muss gewählt bleiben');
			return;
		}
		ready = false;
		status = 'Flächen geändert, rechne neu …';
		const r = await client.request(
			{
				type: 'wind-init',
				ids: $state.snapshot(st.selected),
				windTifUrl: WIND_TIF,
				rosesUrl: ROSES,
				osmTurbines: existing,
				settings: $state.snapshot(st.wind)
			},
			'wind-ready'
		);
		info = r.info;
		mainDeg = r.info.mainDirDeg;
		await setWindPieces(r.info.pieces);
		if (dropOutside) {
			const ev0 = await client.request({ type: 'wind-eval', turbines: $state.snapshot(st.turbines), settings: $state.snapshot(st.wind) }, 'wind-eval');
			const out = new Set(ev0.eval.turbines.filter((t) => t.reason === 'außerhalb der gewählten Flächen').map((t) => t.id));
			st.turbines = st.turbines.filter((t) => t.locked || !out.has(t.id));
		}
		status = '';
		ready = true;
		refreshSelection();
		if (windMode !== 'aus') setWindMode(windMode);
		evaluate();
	}
	/** Zuschnitt auf gewidmete Zonen ein/aus: Windmodell mit neuer Maske */
	async function setZonen(on: boolean) {
		st.wind.zonen = on;
		await reinitWind();
	}
	/** Umriss der zugeschnittenen Fläche (gestrichelt) */
	function drawZone() {
		const z = info?.zone?.polys;
		if (!st.wind.zonen || !z) return L.removeLayers(map, ['labor-zone']);
		L.setOutline(map, 'labor-zone', [z], '#0f766e', 2.2);
		map.setPaintProperty('labor-zone', 'line-dasharray', [2, 1.2]);
	}
	$effect(() => {
		void info?.zone;
		void st.wind.zonen;
		if (info) drawZone();
	});

	async function removeArea(id: number) {
		if (st.selected.length <= 1) return flash('Mindestens eine Fläche muss gewählt bleiben');
		checkpoint2();
		st.selected = st.selected.filter((x) => x !== id);
		await reinitWind();
	}
	async function addAreaAt(x: number, y: number): Promise<boolean> {
		const r = await client.request({ type: 'pick', x, y }, 'pick');
		if (!r.id) return false;
		if (st.selected.includes(r.id)) {
			if (addingArea) return true;
			await removeArea(r.id);
			return true;
		}
		if (!addingArea) return false;
		checkpoint2();
		st.selected = [...st.selected, r.id];
		addingArea = false;
		await reinitWind();
		return true;
	}

	onMount(() => {
		window.addEventListener('keydown', onUndoKey);
		return () => window.removeEventListener('keydown', onUndoKey);
	});

	// --- Ökonomie ----------------------------------------------------------
	// Öffnen/Schließen zeigt nur das Feld; Ziel und Ökonomie bleiben gesetzt
	function openEco() {
		ecoOpen = true;
		if (!st.wind.economy) st.wind.economy = { minFlh: 2050, fixShare: 1.5, parkDistM: 1500 };
	}
	function closeEco() {
		ecoOpen = false;
	}

	const res = $derived(new Map((ev?.turbines ?? []).map((t) => [t.id, t])));
	const sel = $derived(st.turbines.find((t) => t.id === selectedId) ?? null);
	const selRes = $derived(sel ? res.get(sel.id) : undefined);
</script>

{#snippet secTop()}
	<section>
		<div class="toprow">
			<button class="link" onclick={onBack}>← zurück zum Flächenlabor</button>
			<span class="ur">
				{#if !device.narrow}<button class="fold" onclick={() => (wLeft = false)} title="Leiste einklappen" aria-label="Windradlabor-Leiste einklappen">‹</button>{/if}
				<button class="ib" title="Rückgängig (⌘Z)" aria-label="Rückgängig" disabled={!undo2.length || optimizing} onclick={() => restore2('undo')}>↶</button>
				<button class="ib" title="Wiederholen (⇧⌘Z)" aria-label="Wiederholen" disabled={!redo2.length || optimizing} onclick={() => restore2('redo')}>↷</button>
			</span>
		</div>
		{#if status}<p>{status}</p>{/if}
	</section>
{/snippet}

{#snippet secFlaechen()}
	<section>
		<h3>Flächen</h3>
		<div class="space-y-1 pl-1">
			{#each areaList as a (a.id)}
				<div class="lrow flex items-start gap-1">
					<span class="flex items-start gap-2 flex-1 min-w-0 text-left">
						<span class="w-3 h-3 rounded-sm flex-shrink-0 mt-0.5 border border-black/10" style="background:rgba(30,160,70,0.6);"></span>
						<span class="leading-tight flex-1" style="font-size:11px;color:#4b5563;">Fläche {a.id}</span>
						<span class="leading-tight tabular-nums" style="font-size:11px;color:#1f2937;">{fmt(a.ha, 0)} ha</span>
					</span>
					<span class="ctl show">
						<button class="ib" title="Fläche abwählen" aria-label="Fläche {a.id} abwählen" disabled={optimizing || areaList.length <= 1} onclick={() => removeArea(a.id)}>✕</button>
					</span>
				</div>
			{/each}
			<div class="lrow flex items-start gap-1" class:active={addingArea}>
				<button class="flex-1 text-left" style="font-size:11px;color:#1e3689;" disabled={optimizing} onclick={() => (stopPlacing(), (addingArea = !addingArea))}>
					＋ Fläche hinzufügen
				</button>
			</div>
			{#if addingArea}<p class="hint">Restfläche auf der Karte anklicken. Klick auf eine gewählte Fläche wählt sie ab.</p>{/if}
			<label class="chk zon">
				<input type="checkbox" checked={!!st.wind.zonen} disabled={optimizing} onchange={(e) => setZonen((e.currentTarget as HTMLInputElement).checked)} />
				Auf gewidmete Zonen zuschneiden
			</label>
			{#if st.wind.zonen && info?.zone}
				{@const zt = zoneText(info.zone)}
				<p class="small muted">{zt.cut}. Optimierer und Setzen nur in den Zonen (gestrichelt).</p>
				{#if zt.hint}<p class="small muted">{zt.hint}</p>{/if}
				{#if zt.warn}<p class="small warn">{zt.warn}</p>{/if}
			{/if}
		</div>
	</section>
{/snippet}

{#snippet secAnlage()}
	{#if info}
	<section>
		<h3>Anlage</h3>
		<p class="small">
			{info.turbine.name}<br />{fmt(info.turbine.ratedKw / 1000, 1)} MW · Rotor {info.turbine.rotorM} m · Nabe {info.turbine.hubM} m
		</p>
		<p class="small muted">
			Potenzialfläche {fmt(info.areaKm2, 2)} km² · Wind {fmt(info.meanWs[0])}–{fmt(info.meanWs[1])} m/s (150 m, Windatlas)
		</p>
		{#if osmNote}<p class="small warn">{osmNote}</p>{:else}<p class="small muted">{osmCount} Bestandsanlagen im Umkreis, wie auf der Karte (fix, grau)</p>{/if}
		{#if osmCount}
			<label class="chk">
				<input
					type="checkbox"
					checked={st.wind.existingMode !== 'keine'}
					onchange={(e) => {
						st.wind.existingMode = (e.currentTarget as HTMLInputElement).checked ? 'alle' : 'keine';
						drawTurbines();
						evaluate();
					}}
				/>
				Bestandsanlagen berücksichtigen (Abstand und Nachlauf)
			</label>
			<p class="small muted">
				Klick auf eine graue Bestandsanlage ignoriert sie einzeln (rot umrandet){(st.wind.ignoredExisting?.length ?? 0) > 0
					? ` · ${st.wind.ignoredExisting!.length} ignoriert`
					: ''}.
			</p>
		{/if}
	</section>
	{/if}
{/snippet}

{#snippet secPlatz()}
	{#if info}
	<section>
		<h3>Platzieren</h3>
		<div class="btns">
			<button class:on={placing} onclick={() => setTmode(placing ? 'auswahl' : 'setzen')} disabled={optimizing}>{placing ? '✓ Selbst setzen' : 'Selbst setzen'}</button>
			<button onclick={setPattern} disabled={optimizing || patternBusy} title="Regelmäßiges Raster ohne Optimierung">{patternBusy ? 'Muster …' : 'Muster setzen'}</button>
			{#if optimizing}
				<button class="primary" onclick={stop}>Stopp</button>
			{:else}
				<button class="primary" onclick={() => optimize()}>{st.turbines.some((t) => t.locked) ? 'Rest optimieren' : 'Optimieren'}</button>
			{/if}
		</div>
		{@render secMuster()}
		<details class="sub">
			<summary>Optimierer: {methodLabel(st.wind.method)} · {Math.round(budget / 1000)} s</summary>
			<label class="row">
				Verfahren
				<select bind:value={st.wind.method} disabled={optimizing}>
					{#each METHODS as [k, l] (k)}<option value={k}>{l}</option>{/each}
				</select>
			</label>
			<label class="row">
				Rechenzeit
				<select bind:value={budget} disabled={optimizing}>
					<option value={3000}>3 s</option>
					<option value={8000}>8 s</option>
					<option value={20000}>20 s</option>
					<option value={60000}>60 s</option>
				</select>
			</label>
			<div class="btns small">
				<button onclick={() => optimize('start')} disabled={optimizing} title="nur die Startbelegung (viele Raster), ohne Abkühlen">nur Startbelegung</button>
				<button onclick={() => optimize('abkuehlen')} disabled={optimizing} title="von der jetzigen Anordnung aus weiter verbessern, z. B. nach „Muster setzen“">weiter abkühlen</button>
			</div>
		</details>
		{#if optPhase}
			<p class="small muted">
				Optimierung: {optPhase}{spread ? ` · Streuung der Starts ${fmt(spread[0])}–${fmt(spread[1])} GWh` : ''}
			</p>
		{/if}
		{#if optLog.length}
			<ol class="optlog">
				{#each optLog as line, i (i)}<li>{line}</li>{/each}
			</ol>
			<button class="link small" onclick={() => (optLog = [])}>Protokoll leeren</button>
		{/if}
		<p class="small muted">
			{#if device.touch}Mit „Selbst setzen“ (oder Modus „Setzen“) setzt Tippen ein Windrad (fixiert); Tippen auf eine Anlage wählt sie, langes Drücken zieht sie.{:else}Klick setzt (fixiert), Ziehen verschiebt, Klick auf eine Anlage wählt sie. Taste <b>L</b> fixiert oder löst die ausgewählte Anlage, Entf löscht sie.{/if} Unzulässige Stellen rasten nicht ein. Fixierte Anlagen
			bewegt der Optimierer nicht; erneutes Optimieren sucht von der jetzigen Anordnung weiter.
		</p>
		<label class="chk"><input type="checkbox" checked={enforce()} onchange={(e) => setEnforce((e.currentTarget as HTMLInputElement).checked)} /> Abstände beim Setzen erzwingen</label>
		{#if !enforce()}<p class="small muted">Frei setzen: Anlagen dürfen näher an Quellen, Ausschlüssen, Rand und anderen Anlagen stehen; sie werden orange umrandet (Maus darüber bzw. Auswahl zeigt, welcher Abstand um wie viel unterschritten ist). Der Optimierer hält alle Abstände ein und lässt fixierte Anlagen stehen.</p>{/if}
		<div class="btns small">
			<button onclick={() => lockAll(true)}>alle fixieren</button>
			<button onclick={() => lockAll(false)}>alle lösen</button>
			<button onclick={clearFree}>freie entfernen</button>
		</div>
			{#if sel && !device.narrow}
				<div class="selbox">
				<strong>Ausgewählt</strong>
				{#if selRes}
					<div>{fmt(selRes.netMWh / 1000, 2)} GWh netto · Verlust {fmt(selRes.lossPct)} % · {fmt(selRes.flh, 0)} h</div>
					<div class="muted">Wind {fmt(selRes.meanWs)} m/s · Geländewinkel {fmt(selRes.shelterDeg)}°</div>
					{#if !selRes.valid}<div class="warn">{selRes.reason}{#if selRes.details?.length}<ul class="viol">{#each selRes.details as d, i (i)}<li>{d}</li>{/each}</ul>{/if}</div>{/if}
				{/if}
				<div class="btns small">
					<button onclick={() => toggleLock(sel.id)}>{sel.locked ? '🔓 lösen' : '🔒 fixieren'}{device.touch ? '' : ' (L)'}</button>
					<button onclick={removeSelected}>{device.touch ? '🗑 löschen' : 'entfernen'}</button>
				</div>
			</div>
		{/if}
	</section>
	{/if}
{/snippet}

{#snippet secRegeln()}
	{#if info}
	<section>
		<h3>Regeln</h3>
		{#if !st.wind.freeSpacing}
			<label class="row">
				Form
				<select bind:value={st.wind.spacingRule}>
					<option value="rose">Windrose</option>
					<option value="ellipse">Ellipse (Hauptwindrichtung)</option>
				</select>
			</label>
			<label class="sl">
				<span>Abstand in Hauptwindrichtung (max.) <b>{st.wind.spacingAlong} D</b></span>
				<input type="range" min="3" max="10" step="0.5" bind:value={st.wind.spacingAlong} />
			</label>
			<label class="sl">
				<span>Abstand ohne Wind (min.) <b>{st.wind.spacingAcross} D</b></span>
				<input type="range" min="1.5" max="5" step="0.5" bind:value={st.wind.spacingAcross} />
				{#if (st.wind.spacingRule ?? 'rose') === 'rose'}
					<small>Nötiger Abstand je Richtung zwischen min. und max., nach dem Ertragsanteil der Windrose in dieser Achse (beide Richtungen, ±20° geglättet).</small>
				{/if}
			</label>
		{:else}
			<label class="sl">
				<span>Technisches Minimum <b>{st.wind.minSpacingD} D</b></span>
				<input type="range" min="1" max="4" step="0.5" bind:value={st.wind.minSpacingD} />
			</label>
		{/if}
		<label class="sl">
			<span>Windschwelle <b>{Math.round(st.wind.windThreshold * 100)} %</b></span>
			<input type="range" min="0.5" max="1" step="0.01" bind:value={st.wind.windThreshold} />
			<small>Standorte nur, wo der Bruttoertrag mindestens diesen Anteil des besten Standorts (95. Perzentil) erreicht. Grau = zu wenig Wind.</small>
		</label>
		<label class="sl">
			<span>Mindestabstand zum Flächenrand <b>{(st.wind.edgeMarginM ?? 0) ? `${st.wind.edgeMarginM} m` : 'aus'}</b></span>
			<input type="range" min="0" max="500" step="25" value={st.wind.edgeMarginM ?? 0} oninput={(e) => (st.wind.edgeMarginM = +(e.currentTarget as HTMLInputElement).value)} />
			<small>Turm mindestens so weit innerhalb der (ggf. auf Zonen zugeschnittenen) Fläche; gilt für Optimierer und Setzen. Der Randstreifen ist blass.</small>
		</label>
		<label class="chk"><input type="checkbox" bind:checked={st.wind.rotorInside} /> ganzer Rotor in der Fläche (sonst nur der Turm)</label>
		{@render secLaermGrenze()}
		<label class="row">
			Nachlaufmodell
			<select bind:value={st.wind.wake}>
				<option value="gauss">Gauß (Bastankhah & Porté-Agel)</option>
				<option value="jensen">Jensen/Park (k = 0,075)</option>
			</select>
		</label>
		<label class="row">
			Überlagerung
			<select value={st.wind.superposition ?? 'quadratisch'} onchange={(e) => (st.wind.superposition = (e.currentTarget as HTMLSelectElement).value as 'linear' | 'quadratisch')}>
				<option value="quadratisch">quadratisch (Vorgabe)</option>
				<option value="linear">linear (strenger)</option>
			</select>
		</label>
		{#if st.wind.wake === 'gauss'}
			<label class="sl">
				<span>Turbulenzintensität <b>{fmt(st.wind.ti * 100, 0)} %</b></span>
				<input type="range" min="0.06" max="0.14" step="0.01" bind:value={st.wind.ti} />
			</label>
		{/if}
		<label class="sl">
			<span>Abschattung durch Gelände <b>{st.wind.terrainStrength === 0 ? 'aus' : fmt(st.wind.terrainStrength, 1)}</b></span>
			<input type="range" min="0" max="1" step="0.1" bind:value={st.wind.terrainStrength} />
			<small>
				Annahme, kein Buchwert: 10° Gelände über Nabenhöhe gegen den Hauptwind kosten bei Stärke 1 die Hälfte der Windgeschwindigkeit
				in diesem Sektor; im Gebietsmittel bleibt der Windatlas. Orange = Lee bei Hauptwind.
			</small>
		</label>
	</section>
	{/if}
{/snippet}

{#snippet secWind()}
	<section>
		<h3>Wind 150 m</h3>
		<div class="btns small">
			{#each [['aus', 'aus'], ['ms', 'm/s'], ['flh', 'Volllaststunden']] as [k, l] (k)}
				<button class:on={windMode === k} onclick={() => setWindMode(k as 'aus' | 'ms' | 'flh')}>{l}</button>
			{/each}
		</div>
		<p class="small muted">
			Global Wind Atlas (150 m), je 100-m-Zelle: mittlere Windgeschwindigkeit oder Bruttovolllaststunden der Anlage (ohne Nachlauf).
		</p>
	</section>
{/snippet}

{#snippet secRose()}
	{#if info}
	<section>
		<h3>Windrose</h3>
		<WindRose
			freq={info.freq}
			ratio={info.ratio}
			bind:rotate={st.wind.roseRotate}
			bind:sharpen={st.wind.roseSharpen}
			{mainDeg}
			onChange={evaluate}
		/>
		<p class="small muted">ERA5 2024–2025, 100 m, nächste Gitterzellen (0,25°). In Alpentälern nur ein Anhaltspunkt.</p>
	</section>
	{/if}
{/snippet}

{#snippet secZusatz()}
	<section>
		<h3>Zusatzflächen</h3>
		<!-- Zeilen wie in der Legende des Flächenlabors (AreaTools): ＋ zeichnen (Punkte oder Lasso), ↺ zurücksetzen -->
		<div class="space-y-1 pl-1">
			{#each POLY_ROWS as row (row.k)}
				{@const n = st.wind[row.k].length}
				<div class="lrow flex items-start gap-1" class:active={drawingKind === row.k}>
					<span class="flex items-start gap-2 flex-1 min-w-0 text-left">
						<span class="w-3 h-3 rounded-sm flex-shrink-0 mt-0.5 border border-black/10" style="background:{row.color};"></span>
						<span class="leading-tight flex-1" style="font-size:11px;color:#4b5563;">{row.label}{n ? ` (${n})` : ''}</span>
					</span>
					<span class="ctl" class:show={drawingKind === row.k || n > 0}>
						{#if n}
							<button class="ib" title="Zurück wie es war (alle {row.label}en löschen)" aria-label="{row.label} zurücksetzen" onclick={() => resetPolys(row.k)}>↺</button>
						{/if}
						<button class="ib" class:on={drawingKind === row.k} title={row.help} aria-label="{row.label} zeichnen" onclick={() => (drawingKind === row.k ? (drawCtl ? drawCtl.cancel() : stopDraw?.()) : startPoly(row.k))}>＋</button>
					</span>
				</div>
				{#if drawingKind === row.k && !device.touch}
					<p class="hint">Klicks setzen Punkte, Doppelklick schließt; oder mit gedrückter Maus umfahren (Lasso). Esc bricht ab.</p>
				{/if}
				{#each st.wind[row.k] as _, i (i)}
					<div class="plist">
						<span>{row.label} {i + 1}</span>
						<button class="ib" title="Fläche löschen" aria-label="{row.label} {i + 1} löschen" onclick={() => removePoly(row.k, i)}>✕</button>
					</div>
				{/each}
			{/each}
		</div>
		<p class="small muted">Eigene Ausschlüsse aus dem Flächenlabor gelten schon. Suchflächen begrenzen nur die Optimierung. ⌘Z macht rückgängig.</p>
	</section>
{/snippet}

{#snippet secEco()}
	{#if info}
	<section>
		{#if !ecoOpen}
			<button class="link" onclick={openEco}>ökonomische Berechnung öffnen →</button>
		{:else if st.wind.economy}
			<EconomyPanel
				bind:economy={st.wind.economy}
				bind:freeSpacing={st.wind.freeSpacing}
				result={ev?.economy ?? null}
				onChange={evaluate}
				onClose={closeEco}
			/>
		{/if}
	</section>
	{/if}
{/snippet}

{#snippet secLaermGrenze()}
	{@const lg = st.wind.laermGrenze ?? DEFAULT_NOISE_LIMIT}
	{@const nz = st.wind.noise ?? DEFAULT_NOISE}
	{@const setLg = (p: Partial<NoiseLimitSettings>) => (st.wind.laermGrenze = { ...lg, ...p })}
	<div class="lgrenze">
		<div class="lgt">Lärmgrenzen (Optimierer)</div>
		{#each [['siedlungAn', 'siedlung', 'Siedlung'], ['higAn', 'hig', 'Häuser im Grünen']] as const as [an, k, label] (k)}
			<div class="lrow2">
				<label class="chk"><input type="checkbox" checked={lg[an]} onchange={(e) => setLg({ [an]: (e.currentTarget as HTMLInputElement).checked })} /> {label} höchstens</label>
				<input class="num" type="number" min="25" max="60" step="1" value={lg[k]} disabled={!lg[an]} aria-label="{label}: Grenze in dB(A)" onchange={(e) => setLg({ [k]: Math.min(60, Math.max(25, +(e.currentTarget as HTMLInputElement).value || 40)) })} /> dB(A)
			</div>
		{/each}
		<small>Gerechnet wie im Reiter „Lärm“ auf den Quellzellen (Wind {nz.ws} m/s, Gelände {nz.gelaende ? 'an' : 'aus'}, Bestand {nz.bestand ? 'eingerechnet' : 'nicht eingerechnet'}). Der Optimierer nimmt nur Belegungen, die die Grenzen einhalten; wo fixierte Anlagen oder der Bestand sie schon überschreiten, darf es dort nicht lauter werden.</small>
	</div>
{/snippet}

{#snippet secNoiseRows()}
	{#if ev?.noise}
		{@const nz = ev.noise}
		{#each [['Siedlung', nz.siedlung, nz.limS, nz.bindS, nz.overS], ['Häuser im Grünen', nz.hig, nz.limH, nz.bindH, nz.overH]] as const as [label, v, lim, bind, over] (label)}
			<tr class:bind={bind} class:over={over > 0 && lim != null}>
				<td title="höchster Pegel auf den Quellzellen (wie Reiter „Lärm“)">Lärm max. {label}</td>
				<td>{v == null ? '–' : `${fmt(v, 1)} dB(A)`}{#if lim != null}<br /><small>Grenze {lim}{over > 0 ? ' · überschritten' : bind ? ' · bindet' : ''}</small>{/if}</td>
			</tr>
		{/each}
	{/if}
{/snippet}

{#snippet secMuster()}
	{@const p = { ...DEFAULT_PATTERN, ...(st.wind.muster ?? {}) }}
	{@const u = p.unit ?? 'D'}
	{@const shown = (m: number) => (u === 'D' ? fmt(m / D, 1) : fmt(m, 0))}
	<details class="sub">
		<summary>Muster: {shown(p.along ?? patDef.along)} × {shown(p.across ?? patDef.across)} {u === 'D' ? 'D' : 'm'} · {p.angle == null ? `nach Windrose (${Math.round(patDef.angle)}°)` : `${p.angle}°`}{p.stagger ? ' · versetzt' : ''}</summary>
		<div class="mrow">
			<span>Einheit</span>
			<span class="seg">
				{#each ['D', 'm'] as k (k)}<button class:on={u === k} onclick={() => setMuster({ unit: k as 'D' | 'm' })}>{k}</button>{/each}
			</span>
		</div>
		{#each [['along', 'längs zum Wind (Reihenabstand)'], ['across', 'quer (in der Reihe)']] as const as [k, label] (k)}
			<label class="mrow">
				<span>{label}</span>
				<input
					class="num"
					type="number"
					min={u === 'D' ? 1 : 100}
					step={u === 'D' ? 0.1 : 10}
					value={u === 'D' ? +((p[k] ?? patDef[k]) / D).toFixed(2) : Math.round(p[k] ?? patDef[k])}
					onchange={(e) => {
						const v = +(e.currentTarget as HTMLInputElement).value;
						if (v > 0) setMuster({ [k]: u === 'D' ? v * D : v });
					}}
				/>
				{u}
			</label>
		{/each}
		<label class="mrow">
			<span>Ausrichtung</span>
			<select value={p.angle == null ? 'auto' : 'winkel'} onchange={(e) => setMuster({ angle: (e.currentTarget as HTMLSelectElement).value === 'auto' ? null : Math.round(patDef.angle) })}>
				<option value="auto">nach Windrose ({Math.round(patDef.angle)}°)</option>
				<option value="winkel">Winkel</option>
			</select>
			{#if p.angle != null}<input class="num" type="number" min="0" max="359" step="5" value={p.angle} onchange={(e) => setMuster({ angle: ((+(e.currentTarget as HTMLInputElement).value % 360) + 360) % 360 })} />°{/if}
		</label>
		<label class="chk"><input type="checkbox" checked={p.stagger} onchange={(e) => setMuster({ stagger: (e.currentTarget as HTMLInputElement).checked })} /> versetzte Reihen</label>
		<div class="btns small">
			<button onclick={() => setMuster({ along: null, across: null, angle: null })} title="Abstände und Richtung aus der Abstandsregel und der Windrose">aus der Abstandsregel</button>
		</div>
		<small>Füllt alle zulässigen Stellen (Fläche, Randabstand, Zonen, Suchflächen, Windschwelle, Abstand zu fixierten Anlagen und Bestand, Lärmgrenzen) mit einem regelmäßigen Raster; der Ursprung wird so verschoben, dass möglichst viele Anlagen passen. Fixierte Anlagen bleiben, freie werden ersetzt. Enger als die Abstandsregel: einzelne Punkte fallen weg.</small>
	</details>
{/snippet}

{#snippet secVarianten()}
	<section class="vars">
		<h3>Varianten</h3>
		{#if st.variants.length}
			<div class="vtbl">
				<table>
					<thead>
						<tr>
							<th>Name</th><th title="Anlagen">n</th><th title="Jahresertrag netto">GWh</th><th title="Überschuss in Anlagen-Äquivalenten (Kostendeckung)">Übersch.</th><th title="Nachlaufverlust">Verl.</th><th title="höchster Lärm an Siedlung, dB(A)">Siedl.</th><th title="höchster Lärm an Häusern im Grünen, dB(A)">HiG</th><th>Einstellungen</th><th></th>
						</tr>
					</thead>
					<tbody>
						{#each st.variants as v (v.id)}
							{@const m = v.metrics}
							<tr class:act={v.id === st.activeVariant} onclick={() => loadVariant(v)} title="Variante {v.name} auf die Karte laden">
								<td>
									<input class="vname" value={v.name} aria-label="Name der Variante" onclick={(e) => e.stopPropagation()} onchange={(e) => renameVariant(v, (e.currentTarget as HTMLInputElement).value)} />{#if v.id === st.activeVariant && activeChanged}<span class="chg" title="seit dem Laden geändert">*</span>{/if}
								</td>
								<td>{m ? m.n : '…'}</td>
								<td>{m ? fmt(m.netGWh, 0) : ''}</td>
								<td>{m?.surplus != null ? fmt(m.surplus, 1) : '–'}{#if m?.coverage != null}<small> ({fmt(m.coverage, 2)})</small>{/if}</td>
								<td>{m ? `${fmt(m.lossPct, 1)} %` : ''}</td>
								<td>{m?.noiseS != null ? fmt(m.noiseS, 1) : '–'}</td>
								<td>{m?.noiseH != null ? fmt(m.noiseH, 1) : '–'}</td>
								<td class="vset">{v.source === 'hand' ? '✋ ' : v.source === 'muster' ? '▦ ' : ''}{v.settings}</td>
								<td><button class="ib" title="Variante löschen" aria-label="Variante {v.name} löschen" onclick={(e) => (e.stopPropagation(), removeVariant(v))}>✕</button></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="small muted">Klick auf eine Zeile lädt die Variante auf die Karte; Name anklicken zum Umbenennen. Überschuss in Anlagen-Äquivalenten, in Klammern die Kostendeckung.</p>
		{:else}
			<p class="small muted">Jeder Optimierungslauf wird hier als Variante (A, B, C …) gespeichert; die Handbelegung auf Wunsch.</p>
		{/if}
		<div class="btns small">
			<button onclick={saveHand} disabled={!ev || optimizing}>＋ aktuelle Belegung speichern</button>
		</div>
		<label class="chk"><input type="checkbox" bind:checked={altRun} disabled={optimizing} /> Optimieren liefert die besten 3 verschiedenen Lösungen</label>
	</section>
{/snippet}

{#snippet secSumme()}
	{#if ev}
	<section>
		<h3>Summe</h3>
		<div class="big">{ev.count} {ev.count === 1 ? 'Windrad' : 'Windräder'} · {fmt(ev.mw, 1)} MW</div>
		<table class="kv">
			<tbody>
				<tr><td>Jahresertrag netto</td><td>{fmt(ev.netGWh, 1)} GWh</td></tr>
				<tr><td>brutto (ohne Nachlauf)</td><td>{fmt(ev.grossGWh, 1)} GWh</td></tr>
				<tr><td>Nachlaufverlust</td><td>{fmt(ev.lossPct)} %</td></tr>
				<tr><td>Volllaststunden netto</td><td>{fmt(ev.flh, 0)} h</td></tr>
				<tr><td>Dichte</td><td>{fmt(ev.mwPerKm2)} MW/km²</td></tr>
				{#if ev.economy}<tr><td>Kostendeckung</td><td>{fmt(ev.economy.coverage, 2)}</td></tr>
					<tr><td title="Ertragswert minus Kosten, in Anlagen-Äquivalenten">Überschuss</td><td>{fmt(ev.economy.surplus, 1)} Anlagen</td></tr>{/if}
					{@render secNoiseRows()}
			</tbody>
		</table>
		<p class="small muted">
			Zum Vergleich: europäische Windparks an Land im Mittel 19,8 MW/km² (6,2–46,9; Enevoldsen & Jacobson 2021). Erträge ohne
			Verfügbarkeits- und elektrische Verluste.
		</p>
	</section>
	{/if}
{/snippet}

{#snippet secTabelle()}
	{#if ev}
	<section class="tbl">
		<h3>Anlagen</h3>
		<table>
			<thead><tr><th>#</th><th>GWh</th><th title="Anteil des Ertrags, den der Standort ohne Nachlauf hätte">% max.</th>{#if !device.narrow}<th>h</th><th></th>{/if}</tr></thead>
			<tbody>
				{#each st.turbines as t, i (t.id)}
					{@const r = res.get(t.id)}
					<tr
						class:sel={t.id === selectedId}
						class:bad={r && !r.valid}
						onclick={() => {
							selectedId = t.id;
							drawTurbines();
						}}
					>
						<td>{i + 1}</td>
						<td>{r ? fmt(r.netMWh / 1000, 1) : '…'}</td>
						<td>{r ? fmt(100 - r.lossPct, 0) : ''} %</td>
							{#if !device.narrow}
							<td>{r ? fmt(r.flh, 0) : ''}</td>
							<td>
							<button
								class="lock"
								title={t.locked ? 'fixiert' : 'frei'}
								onclick={(e) => {
									e.stopPropagation();
									toggleLock(t.id);
								}}>{t.locked ? '🔒' : '·'}</button
							>
							</td>
							{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</section>
	{/if}
{/snippet}

{#if device.narrow}
	<Sheet tabs={[['anlagen', 'Windräder'], ['regeln', 'Regeln'], ['ergebnis', 'Ergebnis'], ['laerm', 'Lärm'], ['schatten', 'Schatten']]} bind:tab={wTab} bind:level={wLevel}>
		{#snippet summary()}
			<span class="sum1">
				{#if ev}<b>{ev.count} {ev.count === 1 ? 'Windrad' : 'Windräder'}</b> · {fmt(ev.netGWh, 1)} GWh{#if optimizing}<br /><small>{optPhase}</small>{/if}{:else}{status || 'Lade …'}{/if}
			</span>
			<span class="sp"></span>
			<button class="sbtn" aria-label="Rückgängig" disabled={!undo2.length || optimizing} onclick={() => restore2('undo')}>↶</button>
			<button class="sbtn" aria-label="Wiederholen" disabled={!redo2.length || optimizing} onclick={() => restore2('redo')}>↷</button>
			{#if info}
				{#if optimizing}
					<button class="primary sgo" onclick={stop}>Stopp</button>
				{:else}
					<button class="primary sgo" onclick={() => optimize()}>Optimieren</button>
				{/if}
			{/if}
		{/snippet}
		{#if wTab === 'anlagen'}
			{@render secTop()}
			{#if info}
				{@render secPlatz()}
				{@render secFlaechen()}
				{@render secZusatz()}
				{@render secAnlage()}
			{/if}
		{:else if wTab === 'regeln'}
			{#if info}
				{@render secRegeln()}
				{@render secWind()}
				{@render secRose()}
				{@render secEco()}
			{/if}
		{:else if wTab === 'laerm'}
			{#if info}<NoisePanel {map} {client} turbines={st.turbines} existing={impactExisting} noise={st.wind.noise} onChange={(n) => (st.wind.noise = n)} paused={optimizing} />{/if}
		{:else if wTab === 'schatten'}
			{#if info}<ShadowPanel {map} {client} turbines={st.turbines} existing={impactExisting} shadow={st.wind.shadow} onChange={(v) => (st.wind.shadow = v)} paused={optimizing} />{/if}
		{:else if ev}
			{@render secSumme()}
			{@render secVarianten()}
			{@render secTabelle()}
		{/if}
	</Sheet>
{:else}
	{#if wLeft}
	<aside class="left">
		{@render secTop()}
		{#if info}
			{@render secFlaechen()}
		{/if}
		{#if info}
			{@render secAnlage()}
			{@render secPlatz()}
			{@render secRegeln()}
			{@render secWind()}
			{@render secRose()}
			{@render secZusatz()}
			{@render secEco()}
		{/if}
	</aside>

	{:else}
		<button class="reopen left" onclick={() => (wLeft = true)} aria-label="Windradlabor-Leiste ausklappen">Windräder ›</button>
	{/if}

	{#if ev}
		{#if wRight}
			<aside class="right" class:wide={rTab === 'varianten'}>
				<button class="fold rfold" onclick={() => (wRight = false)} title="Leiste einklappen" aria-label="Ergebnis einklappen">›</button>
				<div class="rtabs" role="tablist" aria-label="Rechte Leiste">
					{#each [['ergebnis', 'Ergebnis'], ['varianten', 'Varianten'], ['laerm', 'Lärm'], ['schatten', 'Schatten']] as [k, l] (k)}
						<button role="tab" aria-selected={rTab === k} class:on={rTab === k} onclick={() => (rTab = k as typeof rTab)}>{l}</button>
					{/each}
				</div>
				{#if rTab === 'varianten'}
					{@render secVarianten()}
				{:else if rTab === 'laerm'}
					<NoisePanel {map} {client} turbines={st.turbines} existing={impactExisting} noise={st.wind.noise} onChange={(n) => (st.wind.noise = n)} paused={optimizing} />
				{:else if rTab === 'schatten'}
					<ShadowPanel {map} {client} turbines={st.turbines} existing={impactExisting} shadow={st.wind.shadow} onChange={(v) => (st.wind.shadow = v)} paused={optimizing} />
				{:else}
					{@render secSumme()}
					{@render secTabelle()}
				{/if}
			</aside>
		{:else}
			<button class="reopen right" onclick={() => (wRight = true)} aria-label="Ergebnis ausklappen">‹ {ev.count} {ev.count === 1 ? 'Windrad' : 'Windräder'} · {fmt(ev.netGWh, 1)} GWh</button>
		{/if}
	{/if}
{/if}

{#if info}
	<!-- Windrose auch auf der Karte, damit sie ohne Scrollen sichtbar ist -->
	{#if device.narrow}
		<button class="compass" aria-label="Windrose zeigen" aria-expanded={roseOpen} title="Hauptwindrichtung" onclick={() => (roseOpen = !roseOpen)}>
			<span style:transform="rotate({mainDeg + 180}deg)">↑</span>
		</button>
	{/if}
	<div class="maprose" class:rshift={!device.narrow && wRight && !!ev} class:hidden={device.narrow && !roseOpen} title="Windrose (ERA5) — Regler links unter „Windrose“">
		<WindRose freq={info.freq} ratio={info.ratio} rotate={st.wind.roseRotate} sharpen={st.wind.roseSharpen} {mainDeg} onChange={evaluate} compact />
	</div>
{/if}

{#if windLegend}
	<div class="windleg" class:thin={device.narrow} class:lshift={!device.narrow && wLeft}>
		<div class="t">Wind 150 m · {windLegend.mode === 'ms' ? 'm/s' : 'Volllaststunden brutto'}</div>
		<div class="bar" style:background={rampCss}></div>
		<div class="ticks">
			{#each windTicks(windLegend) as v (v)}
				<span style:left="{((v - windLegend.min) / (windLegend.max - windLegend.min)) * 100}%">{windLegend.mode === 'ms' ? v : v.toLocaleString('de-AT')}</span>
			{/each}
		</div>
	</div>
{/if}
{#if turbTip}
	<div class="windtip turbtip" style:left="{turbTip.px + 14}px" style:top="{turbTip.py + 14}px">
		{#each turbTip.lines as l, i (i)}<div>{l}</div>{/each}
	</div>
{/if}

{#if windHover}
	<div class="windtip" style:left="{windHover.px + 14}px" style:top="{windHover.py + 14}px">
		{fmt(windHover.ws)} m/s · {fmt(windHover.flh, 0)} h brutto
	</div>
{/if}

{#if info && (!device.touch || impactTab || measuring)}
	<!-- Werkzeug „Messen“ (am Finger sonst in der Leiste „Tippen auf der Karte“) -->
	<button class="measbtn" class:on={measuring} aria-pressed={measuring} title="Messen (Lineal)" aria-label="Messen" onclick={toggleMeasure}>
		<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"
			><path d="M3 17 17 3l4 4L7 21z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" /><path
				d="M7 13l2 2M10 10l1.5 1.5M13 7l2 2M16 4l1.5 1.5"
				stroke="currentColor"
				stroke-width="1.6"
				stroke-linecap="round"
			/></svg
		>
	</button>
{/if}
{#if measuring || measInfo?.n}
	<div class="measbar" class:touch={device.touch} role="region" aria-label="Messen">
		<span class="mt">
			{#if measInfo && measInfo.n > 1}
				<b>{fmtLen(measuring ? measInfo.live : measInfo.total)}</b>{measInfo.n > 2 ? ` · ${measInfo.n - 1} Abschnitte` : ''}
			{:else if measuring}
				{device.touch ? 'Punkte antippen' : 'Punkte klicken'} – fängt an Windrädern und Kanten
			{:else}
				Messung
			{/if}
		</span>
		{#if measuring}
			<button class="mb" disabled={!measInfo?.n} onclick={() => meas?.back()} aria-label="letzten Punkt entfernen" title="letzten Punkt entfernen">↶</button>
			<button class="mb primary" onclick={() => finishMeasure()}>Fertig</button>
		{/if}
		<button class="mb" onclick={() => (clearMeasure(), measuring && finishMeasure())} aria-label="Messung löschen" title="Messung löschen (Entf)">×</button>
	</div>
	{#if measuring && !device.touch}<div class="meashint">Klick setzt Punkte · Doppelklick oder Enter beendet · Entf löscht · Esc beendet</div>{/if}
{/if}

{#if toast}<div class="toast" class:top={!!sel && device.narrow}>{toast}</div>{/if}

{#if sel && device.narrow}
	<div class="selcard" role="region" aria-label="Ausgewählte Anlage">
		<div class="sc-row">
			{#if selRes}
				<b>{fmt(selRes.netMWh / 1000, 2)} GWh</b>
				<span>{fmt(100 - selRes.lossPct, 0)} % max.</span>
				<span>Verlust {fmt(selRes.lossPct)} %</span>
			{:else}<span>…</span>{/if}
			<span class="sp"></span>
			<button class="x" aria-label="Auswahl aufheben" onclick={() => ((selectedId = null), drawTurbines())}>✕</button>
		</div>
		{#if selRes && !selRes.valid}<div class="warn">{selRes.reason}{#if selRes.details?.length}<ul class="viol">{#each selRes.details as d, i (i)}<li>{d}</li>{/each}</ul>{/if}</div>{/if}
		{#if selMore && selRes}
			<div class="muted">{fmt(selRes.flh, 0)} h · Wind {fmt(selRes.meanWs)} m/s · Geländewinkel {fmt(selRes.shelterDeg)}°</div>
		{/if}
		<div class="sc-btns">
			<button onclick={() => toggleLock(sel.id)}>{sel.locked ? '🔓 lösen' : '🔒 fixieren'}</button>
			<button onclick={removeSelected}>🗑 löschen</button>
			<button onclick={() => (selMore = !selMore)}>{selMore ? 'weniger' : 'mehr'}</button>
		</div>
	</div>
{/if}

{#if drawingKind && device.touch && drawCtl}
	{@const c = drawCtl}
	<DrawBar
		label={drawingKind === 'blocked' ? 'Eigener Ausschluss' : 'Suchfläche'}
		points={drawN}
		onFinish={() => c.finish()}
		onBack={() => c.back()}
		onCancel={() => c.cancel()}
	/>
{:else if device.touch && info && !impactTab}
	<!-- Am Finger: was Tippen auf der Karte tut -->
	<div class="tmodes" role="radiogroup" aria-label="Tippen auf der Karte">
		{#each TMODES as [k, l] (k)}
			<button role="radio" aria-checked={tmode === k} class:on={tmode === k} disabled={optimizing} onclick={() => setTmode(k)}>{l}</button>
		{/each}
	</div>
{/if}

<style>
	details.sub {
		margin: 0.4rem 0;
		border: 1px solid #e2e8f0;
		border-radius: 8px;
		padding: 0.25rem 0.5rem;
		font-size: 12px;
	}
	details.sub summary {
		cursor: pointer;
		color: #1e3689;
	}
	.mrow {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		margin: 0.2rem 0;
	}
	.mrow > span:first-child {
		flex: 1;
	}
	.mrow .num {
		width: 4.2rem;
		padding: 0.05rem 0.25rem;
		border: 1px solid #cbd5e1;
		border-radius: 6px;
		font-size: 12px;
	}
	.seg button {
		border: 1px solid #cbd5e1;
		background: #fff;
		padding: 0 0.45rem;
		font-size: 11px;
	}
	.seg button.on {
		background: #1e3689;
		color: #fff;
	}
	.turbtip {
		border-left: 3px solid #f28c00;
		max-width: 340px;
		white-space: normal;
	}
	.viol {
		margin: 0.2rem 0 0;
		padding-left: 1rem;
		font-weight: 400;
	}
	.vtbl {
		overflow-x: auto;
	}
	/* Vergleichstabelle braucht Breite: rechte Leiste breiter, solange der Reiter offen ist */
	:global(.body aside.right.wide) {
		width: min(680px, calc(100vw - 420px)) !important;
	}
	.vars table {
		border-collapse: collapse;
		font-size: 11px;
		white-space: nowrap;
	}
	.vars th,
	.vars td {
		padding: 0.15rem 0.3rem;
		text-align: right;
		border-bottom: 1px solid #eef2f7;
	}
	.vars th:first-child,
	.vars td:first-child,
	.vars td.vset {
		text-align: left;
	}
	.vars td.vset {
		white-space: normal;
		min-width: 11rem;
		color: #64748b;
	}
	.vars tbody tr {
		cursor: pointer;
	}
	.vars tr.act td {
		background: #eef2ff;
		font-weight: 600;
	}
	.vname {
		width: 6.5rem;
		border: 1px solid transparent;
		background: transparent;
		font: inherit;
		padding: 0 0.15rem;
	}
	.vname:hover,
	.vname:focus {
		border-color: #cbd5e1;
		background: #fff;
	}
	.chg {
		color: #b45309;
	}
	.lgrenze {
		margin: 0.5rem 0;
		padding: 0.4rem 0.5rem;
		border: 1px solid #e2e8f0;
		border-radius: 8px;
	}
	.lgt {
		font-size: 12px;
		font-weight: 600;
		color: #1e3689;
		margin-bottom: 0.2rem;
	}
	.lrow2 {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 12px;
	}
	.lrow2 .chk {
		flex: 1;
	}
	.lrow2 .num {
		width: 3.6rem;
		padding: 0.05rem 0.25rem;
		border: 1px solid #cbd5e1;
		border-radius: 6px;
		font-size: 12px;
	}
	tr.bind td {
		color: #92400e;
	}
	tr.over td {
		color: #b91c1c;
	}
	/* Lage und Kartenstil kommen aus LaborApp (.body :global(aside)) */
	/* Desktop: Leisten einklappbar wie im Flächenlabor (Breiten aus LaborApp) */
	.fold {
		border: 1px solid #e2e8f0;
		background: #fff;
		border-radius: 8px;
		padding: 0.1rem 0.45rem;
		cursor: pointer;
		font-size: 15px;
		line-height: 1.2;
		color: #64748b;
	}
	.rtabs {
		display: flex;
		gap: 0.25rem;
		padding: 0.5rem 2.6rem 0.1rem 0.8rem;
	}
	.rtabs button {
		border: 1px solid #c5c9d6;
		background: #fff;
		border-radius: 9999px;
		padding: 0.2rem 0.6rem;
		font-size: 0.76rem;
		cursor: pointer;
		color: #374151;
	}
	.rtabs button.on {
		background: var(--blue-dark, #1e3689);
		border-color: var(--blue-dark, #1e3689);
		color: #fff;
	}
	.rfold {
		position: absolute;
		top: 0.45rem;
		right: 0.5rem;
		z-index: 1;
	}
	.reopen {
		position: absolute;
		top: 12px;
		z-index: 3;
		max-width: calc(50% - 40px);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 9999px;
		box-shadow: 0 2px 18px rgba(0, 0, 0, 0.08);
		padding: 0.35rem 0.8rem;
		font-size: 12px;
		font-weight: 600;
		color: var(--blue-dark, #1e3689);
		cursor: pointer;
	}
	.reopen.left {
		left: 12px;
	}
	.reopen.right {
		right: 56px;
	}
	:global(.labor.touch) .fold,
	:global(.labor.touch) .reopen {
		min-height: 36px;
		min-width: 36px;
	}
	section {
		padding: 0.6rem 0.8rem;
		border-bottom: 1px solid #eceef3;
	}
	h3 {
		margin: 0 0 0.45rem;
		font-size: 0.75rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #5b6070;
	}
	.small {
		font-size: 0.76rem;
		margin: 0.25rem 0;
	}
	.muted {
		color: #6b7080;
	}
	.warn {
		color: #b3261e;
	}
	.btns {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.btns button:not(.primary) {
		border: 1px solid #c5c9d6;
		background: #fff;
		border-radius: 5px;
		padding: 0.25rem 0.5rem;
		cursor: pointer;
		font-size: 0.8rem;
	}
	.btns button.on {
		background: var(--blue-dark, #1e3689);
		color: #fff;
	}
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.4rem;
		margin-top: 0.4rem;
		font-size: 0.8rem;
	}
	.sl {
		display: grid;
		margin-bottom: 0.45rem;
		font-size: 0.8rem;
	}
	.sl span {
		display: flex;
		justify-content: space-between;
		gap: 0.4rem;
	}
	small {
		color: #7a7f90;
		font-size: 0.7rem;
	}
	.chk {
		display: flex;
		gap: 0.35rem;
		font-size: 0.8rem;
		margin-bottom: 0.3rem;
	}
	.chk.zon {
		margin-top: 0.5rem;
		font-size: 11.5px;
		color: #1f2937;
	}
	.selbox {
		margin-top: 0.5rem;
		background: #fbf0f6;
		border-radius: 6px;
		padding: 0.4rem 0.5rem;
		font-size: 0.78rem;
		display: grid;
		gap: 0.2rem;
	}
	.big {
		font-size: 1.15rem;
		font-weight: 700;
	}
	.kv td:last-child {
		text-align: right;
		font-variant-numeric: tabular-nums;
		padding-left: 0.8rem;
	}
	.kv {
		font-size: 0.8rem;
		width: 100%;
	}
	.tbl table {
		width: 100%;
		font-size: 0.78rem;
		border-collapse: collapse;
		font-variant-numeric: tabular-nums;
	}
	.tbl th,
	.tbl td {
		text-align: right;
		padding: 0.1rem 0.25rem;
	}
	.tbl tr {
		cursor: pointer;
	}
	.tbl tr.sel {
		background: #fbe7f1;
	}
	.tbl tr.bad td {
		color: #c8102e;
	}
	.lock {
		background: none;
		border: 0;
		cursor: pointer;
	}
	.link {
		background: none;
		border: 0;
		color: var(--blue-sky-ink, #0075a8);
		cursor: pointer;
		padding: 0;
		font-size: 0.85rem;
	}
	.maprose {
		position: absolute;
		right: 56px;
		bottom: 52px;
		background: rgba(255, 255, 255, 0.92);
		border-radius: 10px;
		box-shadow: 0 2px 10px rgba(0, 0, 0, 0.15);
		padding: 0.3rem;
		z-index: 15;
	}
	.lrow {
		border-radius: 6px;
	}
	.lrow.active {
		background: #eff6ff;
		box-shadow: 0 0 0 3px #eff6ff;
	}
	.ctl {
		display: flex;
		gap: 2px;
		opacity: 0;
		transition: opacity 0.15s;
	}
	.lrow:hover .ctl,
	.ctl.show,
	.ctl:focus-within {
		opacity: 1;
	}
	.ib {
		width: 18px;
		height: 18px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 1px solid #e2e8f0;
		border-radius: 5px;
		background: #fff;
		color: #334155;
		font-size: 11px;
		line-height: 1;
		padding: 0;
		cursor: pointer;
	}
	.ib:hover {
		background: #f1f5f9;
	}
	.ib.on {
		background: var(--blue-dark, #1e3689);
		border-color: var(--blue-dark, #1e3689);
		color: #fff;
	}
	.hint {
		font-size: 11px;
		color: #1e3689;
		margin: 0.15rem 0 0.25rem;
	}
	.plist {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding-left: 1.25rem;
		font-size: 11px;
		color: #64748b;
	}
	.toprow {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.ur {
		display: flex;
		gap: 3px;
	}
	.ib:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.optlog {
		margin: 4px 0 2px;
		padding-left: 18px;
		font-size: 11px;
		line-height: 1.35;
	}
	.maprose.rshift {
		/* links neben der rechten Leiste (LaborApp: clamp(200px, 21vw, 260px) ab right 56px) */
		right: calc(56px + clamp(200px, 21vw, 260px) + 12px);
	}
	.windleg {
		position: absolute;
		left: 12px;
		bottom: 52px;
		max-width: calc(100% - 24px);
		z-index: 5;
		background: rgba(255, 255, 255, 0.92);
		border-radius: 4px;
		padding: 5px 10px 16px;
		font-size: 11px;
		width: 240px;
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
	}
	.windleg.lshift {
		left: calc(12px + clamp(230px, 24vw, 290px) + 12px);
	}
	.windleg .bar {
		height: 10px;
		border-radius: 2px;
		margin: 3px 12px 0;
		opacity: 0.85;
	}
	.windleg .ticks {
		position: relative;
		margin: 0 12px;
	}
	.windleg .ticks span {
		position: absolute;
		top: 1px;
		transform: translateX(-50%);
	}
	.windtip {
		position: absolute;
		z-index: 6;
		pointer-events: none;
		background: rgba(20, 20, 20, 0.85);
		color: #fff;
		font-size: 11px;
		padding: 2px 6px;
		border-radius: 3px;
		white-space: nowrap;
	}
	.tmodes {
		position: absolute;
		top: 10px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 20;
		display: flex;
		background: rgba(255, 255, 255, 0.96);
		border-radius: 9999px;
		box-shadow: 0 2px 12px rgba(0, 0, 0, 0.18);
		padding: 3px;
		gap: 2px;
	}
	.tmodes button {
		min-height: 40px;
		padding: 0 12px;
		border: 0;
		border-radius: 9999px;
		background: transparent;
		font-size: 13px;
		font-weight: 600;
		color: #334155;
	}
	.tmodes button.on {
		background: var(--blue-dark, #1e3689);
		color: #fff;
	}
	/* ---- schmal ---- */
	.sum1 {
		font-size: 13px;
		color: #334155;
		line-height: 1.2;
	}
	.sp {
		flex: 1;
	}
	.sbtn {
		width: 42px;
		height: 40px;
		border: 1px solid #e2e8f0;
		border-radius: 10px;
		background: #fff;
		font-size: 18px;
		color: #1e3689;
	}
	.sbtn:disabled {
		opacity: 0.35;
	}
	.sgo {
		min-height: 40px;
	}
	.maprose.hidden {
		display: none;
	}
	:global(.labor.narrow) .maprose {
		position: fixed;
		right: auto;
		left: 10px;
		top: calc(env(safe-area-inset-top) + 104px);
		bottom: auto;
	}
	.compass {
		position: fixed;
		left: 10px;
		top: calc(env(safe-area-inset-top) + 56px);
		z-index: 16;
		width: 44px;
		height: 44px;
		border-radius: 50%;
		border: 1px solid #e2e8f0;
		background: rgba(255, 255, 255, 0.95);
		box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
		font-size: 20px;
		font-weight: 700;
		color: #1e3689;
	}
	.compass span {
		display: inline-block;
	}
	.windleg.thin {
		position: fixed;
		left: 62px;
		right: 52px;
		top: calc(env(safe-area-inset-top) + 58px);
		bottom: auto;
		width: auto;
		padding: 2px 6px 12px;
		font-size: 9px;
	}
	.windleg.thin .t {
		display: none;
	}
	.windleg.thin .bar {
		height: 6px;
		margin: 2px 8px 0;
	}
	.windleg.thin .ticks {
		margin: 0 8px;
	}
	:global(.labor.narrow) .tmodes {
		position: fixed;
		top: auto;
		bottom: calc(var(--sheet-h, 0px) + 10px);
		max-width: calc(100vw - 12px);
	}
	:global(.labor.narrow) .tmodes button {
		padding: 0 9px;
		font-size: 12.5px;
	}
	:global(.labor.narrow) .ur {
		display: none;
	}
	/* über der Karte der ausgewählten Anlage statt darauf */
	:global(.labor.narrow) .toast.top {
		top: calc(env(safe-area-inset-top) + 110px);
		bottom: auto;
	}
	:global(.labor.narrow) .toast {
		bottom: calc(var(--sheet-h, 0px) + 66px);
		max-width: calc(100vw - 24px);
	}
	.selcard {
		position: fixed;
		left: 8px;
		right: 8px;
		bottom: calc(var(--sheet-h, 0px) + 62px);
		z-index: 21;
		background: #fff;
		border-radius: 14px;
		box-shadow: 0 4px 18px rgba(0, 0, 0, 0.18);
		padding: 6px 10px 8px;
		font-size: 12px;
		display: grid;
		gap: 4px;
	}
	.sc-row {
		display: flex;
		gap: 10px;
		align-items: center;
	}
	.sc-row .x {
		width: 36px;
		height: 36px;
		border: 0;
		background: none;
		color: #64748b;
		font-size: 16px;
	}
	.sc-btns {
		display: flex;
		gap: 6px;
	}
	.sc-btns button {
		flex: 1;
		min-height: 40px;
		border: 1px solid #c5c9d6;
		border-radius: 8px;
		background: #fff;
		font-size: 13px;
	}
	:global(.labor.touch) .btns button:not(.primary),
	:global(.labor.touch) .btns .primary {
		min-height: 40px;
		font-size: 13px;
	}
	:global(.labor.touch) select {
		min-height: 36px;
	}
	.measbtn {
		position: absolute;
		top: 80px;
		right: 10px;
		z-index: 4;
		width: 29px;
		height: 29px;
		display: grid;
		place-items: center;
		background: #fff;
		border: 0;
		border-radius: 4px;
		box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.1);
		color: #333;
		cursor: pointer;
	}
	.measbtn.on {
		background: #b45309;
		color: #fff;
	}
	:global(.labor.touch) .measbtn {
		width: 40px;
		height: 40px;
		top: 92px;
	}
	.measbar {
		position: absolute;
		left: 50%;
		bottom: 3.4rem;
		transform: translateX(-50%);
		z-index: 22;
		display: flex;
		align-items: center;
		gap: 6px;
		background: #fff;
		border-radius: 9999px;
		box-shadow: 0 2px 14px rgba(0, 0, 0, 0.18);
		padding: 4px 6px 4px 14px;
		font-size: 13px;
		color: #334155;
		max-width: calc(100% - 24px);
		white-space: nowrap;
	}
	.measbar .mt {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.measbar b {
		color: #7c2d12;
		font-variant-numeric: tabular-nums;
	}
	.measbar .mb {
		min-width: 32px;
		height: 30px;
		border: 1px solid #e2e8f0;
		border-radius: 9999px;
		background: #fff;
		font-size: 14px;
		color: #334155;
		cursor: pointer;
		padding: 0 10px;
	}
	.measbar .mb.primary {
		background: var(--blue-dark, #1e3689);
		border-color: var(--blue-dark, #1e3689);
		color: #fff;
		font-weight: 600;
	}
	.measbar .mb:disabled {
		opacity: 0.4;
	}
	.measbar.touch .mb {
		height: 40px;
		min-width: 44px;
	}
	:global(.labor.narrow) .measbar {
		position: fixed;
		bottom: calc(var(--sheet-h, 0px) + 62px);
	}
	.meashint {
		position: absolute;
		left: 50%;
		bottom: 1.2rem;
		transform: translateX(-50%);
		z-index: 22;
		background: rgba(20, 20, 20, 0.75);
		color: #fff;
		font-size: 11px;
		padding: 2px 8px;
		border-radius: 4px;
		white-space: nowrap;
	}
	.toast {
		position: fixed;
		bottom: 2.5rem;
		left: 50%;
		transform: translateX(-50%);
		background: #b3261e;
		color: #fff;
		padding: 0.4rem 0.9rem;
		border-radius: 6px;
		font-size: 0.85rem;
		z-index: 30;
		max-width: calc(100vw - 24px);
	}
</style>
