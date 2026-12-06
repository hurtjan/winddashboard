<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { dev } from '$app/environment';
	import { replaceState } from '$app/navigation';
	import { laborReturnView } from '$lib/stores/laborSelect';
	import { storyComplete } from '$lib/stores/windStore';
	import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl';
	import { LaborClient } from '../worker/client';
	import type { LaborMeta, CellRect } from '../core/grid';
	import { toLambert, toLonLat } from '../core/grid';
	import type { ComputeResult, Edit, EditKind, FamilyKey } from '../core/model';
	import { LaborState, MARGIN_M, type Scenario } from '../state.svelte';
	import { loadStyle, type BaseStyle } from './styles';
	import { drawPolygon, drawRectangle, clearDraw, type DrawCtl } from './draw';
	import { device, maxAreaKm2 } from './device.svelte';
	import DrawBar from './DrawBar.svelte';
	import Sheet, { type Level } from './Sheet.svelte';
	import ShareDialog from './ShareDialog.svelte';
	import { bandForFamily, srcRgbaForFamily, swatch } from './palette';
	import { decodeShare, sameSource, ShareError, type Shared } from '../share';
	import * as L from './mapLayers';
	import * as R from './areaRect';
	import { MIN_SELECT_ZOOM } from './areaRect';
	import { addDashboardLayers, setDashboardVisible } from './dashboardLayers';
	import AreaTools from './AreaTools.svelte';
	import type { ToolSpec } from './tools';
	import AreaResults from './AreaResults.svelte';
	import ExportMenu from './ExportMenu.svelte';
	import WindStage from './WindStage.svelte';
	import { findLaborData } from '../data';
	import type { ZoneInfo } from '../wind/types';
	import { zoneText } from './zoneText';


	const st = new LaborState();
	let mapEl: HTMLDivElement;
	let map = $state<MlMap | null>(null);
	let client: LaborClient | null = null;
	let meta = $state<LaborMeta | null>(null);
	let base = $state<BaseStyle>('karte');
	let status = $state('Lade …');
	let busy = $state(false);
	let error = $state<string | null>(null);
	/** Labordaten fehlen oder sind nicht erreichbar */
	let noData = $state(false);
	let result = $state<ComputeResult | null>(null);
	let loadMs = $state(0);
	let draftKm2 = $state<number | null>(null);
	let draft = $state<CellRect | null>(null);
	let tool = $state<ToolSpec | null>(null);
	let toolBuffer = $state(0);
	let minHa = $state(0);
	let hoverId = $state<number | null>(null);
	/** Schmal: Bottom Sheet statt Seitenleisten */
	let sheetLevel = $state<Level>(device.short ? 'min' : 'half');
	let sheetTab = $state('kriterien');
	let menuOpen = $state(false);
	/** Desktop: Seitenleisten einklappbar (mehr Platz für die Karte) */
	let leftOpen = $state(true);
	let rightOpen = $state(true);
	/** Restflächen-Beschriftung am Telefon nur für größere Flächen */
	const labelMinHa = () => (device.narrow ? Math.max(minHa, 10) : minHa);
	let stopDraw: (() => void) | null = null;
	/** Laufendes Polygon (Zeichenleiste am Finger) */
	let drawCtl = $state<DrawCtl | null>(null);
	let drawN = $state(0);
	let zoom = $state(0);
	let autoStart = $state(false);
	let zoomMsg = $state<string | null>(null);
	const tooFar = $derived(zoom < MIN_SELECT_ZOOM);
	const zoomText = () => R.zoomHint(zoom);

	/** am Finger oder mit wenig Speicher 200 km², sonst 400 */
	const MAX_AREA = $derived(maxAreaKm2());
	const cellKm2 = $derived(meta ? (meta.pixel_m * meta.pixel_m) / 1e6 : 0);

	onMount(() => {
		// Aus der Dashboard-Karte: ?area=c0,r0,c1,r1&center=lon,lat&zoom=z → Gebiet sofort festlegen
		const q = new URLSearchParams(location.search);
		const ar = q.get('area')?.split(',').map(Number);
		const ce = q.get('center')?.split(',').map(Number);
		const start =
			ar?.length === 4 && ar.every(Number.isFinite)
				? {
						area: { c0: ar[0], r0: ar[1], c1: ar[2], r1: ar[3] } as CellRect,
						center: (ce?.length === 2 && ce.every(Number.isFinite) ? ce : [16.4, 48.2]) as [number, number],
						zoom: Number(q.get('zoom')) || 10
					}
				: null;
		// Geteilter Link: /flaechenlabor#s=…
		const shareCode = location.hash.startsWith('#s=') ? location.hash.slice(3) : null;
		autoStart = !!start || !!shareCode; // keine Gebietswahl zeigen
		let destroyed = false;
		(async () => {
			const maplibregl = (await import('maplibre-gl')).default;
			await import('maplibre-gl/dist/maplibre-gl.css');
			if (destroyed) return;
			const m = new maplibregl.Map({
				container: mapEl,
				style: await loadStyle(base),
				...(start
					? { center: start.center, zoom: start.zoom }
					: {
							bounds: [
								[9.53, 46.37],
								[17.16, 49.02]
							] as [[number, number], [number, number]]
						}),
				attributionControl: { compact: device.narrow }
			});
			m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
			m.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
			m.on('load', () => {
				map = m;
				zoom = m.getZoom();
				addDashboardLayers(m, true);
				// Schmal: Quellenangabe nur als „ⓘ“, nicht aufgeklappt
				if (device.narrow) mapEl.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
				m.on('zoom', () => {
					zoom = m.getZoom();
					if (st.stage === 'select' && zoom < MIN_SELECT_ZOOM && stopDraw) {
						stopDraw();
						stopDraw = null;
						clearDraw(m);
						draft = null;
						draftKm2 = null;
						zoomMsg = zoomText();
					} else if (zoomMsg && zoom >= MIN_SELECT_ZOOM) zoomMsg = null;
				});
				// Nur im Entwicklungsserver: Zugriff für Tests im Browser
				if (dev) (window as unknown as { __labor: unknown }).__labor = { map: m, st, get result() { return result; } };
				status = '';
			});
			client = new LaborClient();
			client.on((msg) => {
				if (msg.type === 'error') {
					error = msg.message;
					busy = false;
				}
			});
			const urls = await findLaborData();
			if (!urls) {
				noData = true;
				return;
			}
			let ready;
			try {
				ready = await client.request({ type: 'init', tifUrl: urls.tifUrl, metaUrl: urls.metaUrl }, 'ready');
			} catch {
				error = null;
				noData = true;
				return;
			}
			meta = ready.meta;
			client.on((msg) => {
				if (msg.type === 'result') onResult(msg.result);
			});
			if (shareCode) {
				if (!map) await new Promise<void>((res) => m.once('load', () => res()));
				await openShared(shareCode);
				autoStart = false;
			} else if (start) {
				if (!map) await new Promise<void>((res) => m.once('load', () => res()));
				await confirmArea(start.area);
				autoStart = false;
			}
		})().catch((e) => (error = String(e)));
		return () => {
			destroyed = true;
		};
	});

	onDestroy(() => {
		stopDraw?.();
		client?.terminate();
		map?.remove();
	});

	// --- Zurück zur Dashboard-Karte im selben Ausschnitt -----------------
	function backToMap() {
		if (map) {
			const c = map.getCenter();
			laborReturnView.set({ center: [c.lng, c.lat], zoom: map.getZoom() });
		}
		// Ohne Einführungs-Story direkt zur Karte
		storyComplete.set(true);
	}

	// --- Grundkarte wechseln: Labor-Ebenen danach neu aufbauen ------------
	async function setBase(kind: BaseStyle) {
		if (!map || kind === base) return;
		base = kind;
		map.setStyle(await loadStyle(kind));
		map.once('style.load', () => redrawAll());
	}

	function redrawAll() {
		if (!map) return;
		addDashboardLayers(map, st.stage === 'select');
		if (st.area && meta) L.setAreaMask(map, areaRing(st.area));
		if (result) drawResult(result);
		L.setEdits(map, st.edits);
		windStage?.redraw();
	}

	// --- Stufe 0: Gebiet wählen -------------------------------------------
	const rectFromLonLat = (a: [number, number], b: [number, number]) => (meta ? R.rectFromLonLat(meta, a, b) : null);
	const rectKm2 = (r: CellRect) => (meta ? R.rectKm2(meta, r) : 0);

	function areaRing(r: CellRect) {
		const p = meta!.pixel_m;
		const [ox, oy] = meta!.origin;
		return L.lambertRing(ox + r.c0 * p, oy - r.r1 * p, ox + r.c1 * p, oy - r.r0 * p);
	}

	function startSelect() {
		if (!map) return;
		if (zoom < MIN_SELECT_ZOOM) {
			zoomMsg = zoomText();
			return;
		}
		zoomMsg = null;
		stopDraw?.();
		draft = null;
		draftKm2 = null;
		stopDraw = drawRectangle(
			map,
			(a, b) => {
				const r = rectFromLonLat(a, b);
				draftKm2 = r ? rectKm2(r) : null;
			},
			(a, b) => {
				const r = rectFromLonLat(a, b);
				if (!r || R.rectTooSmall(r)) {
					draft = null;
					return;
				}
				draft = r;
				draftKm2 = rectKm2(r);
			}
		);
	}

	async function confirmArea(rect: CellRect) {
		if (!client || !meta || !map) return;
		const r = { c0: rect.c0, r0: rect.r0, c1: rect.c1, r1: rect.r1 }; // kein Proxy an den Worker
		stopDraw?.();
		stopDraw = null;
		clearDraw(map);
		st.area = r;
		st.stage = 'area';
		draft = null;
		setDashboardVisible(map, false);
		L.setAreaMask(map, areaRing(r));
		const p = meta.pixel_m;
		const [ox, oy] = meta.origin;
		const sw = toLonLat(ox + r.c0 * p, oy - r.r1 * p);
		const ne = toLonLat(ox + r.c1 * p, oy - r.r0 * p);
		// Schmal: Karte über dem halb offenen Sheet freihalten
		const pad = device.narrow ? { top: 16, left: 16, right: 16, bottom: (device.short ? 76 : Math.round(window.innerHeight * 0.46)) + 16 } : 40;
		map.fitBounds([sw, ne], { padding: pad, duration: 600 });
		const m = Math.ceil(MARGIN_M / p);
		const win = { c0: r.c0 - m, r0: r.r0 - m, c1: r.c1 + m, r1: r.r1 + m };
		busy = true;
		status = 'Lade Rasterausschnitt …';
		const loaded = await client.request({ type: 'area', win, area: r }, 'loaded');
		loadMs = loaded.ms;
		status = '';
		compute();
	}

	function leaveArea() {
		if (!map) return;
		picking = false;
		closePick();
		st.stage = 'select';
		st.area = null;
		st.edits = [];
		st.selected = [];
		st.clearHistory();
		result = null;
		L.setAreaMask(map, null);
		setDashboardVisible(map, true);
		L.removePieces(map, 'labor-res');
		L.setRestPolys(map, [], false);
		L.setEdits(map, []);
		L.setAreaLabels(map, [], 0, []);
		L.setOutline(map, 'labor-hover', [], '#000');
		L.setOutline(map, 'labor-sel', [], '#000');
	}

	// --- Rechnen ------------------------------------------------------------
	let pending = false;
	function compute() {
		if (!client || !st.area || st.stage !== 'area') return;
		if (pending) return;
		pending = true;
		// gedrosselt: höchstens ein Auftrag je Bildschirmbild
		requestAnimationFrame(() => {
			pending = false;
			busy = true;
			client!.send({
				type: 'compute',
				params: $state.snapshot(st.params),
				edits: $state.snapshot(st.edits) as Edit[]
			});
		});
	}

	$effect(() => {
		// Abhängigkeiten: Edits und Parameter
		JSON.stringify(st.params);
		JSON.stringify(st.edits);
		if (st.stage === 'area') compute();
	});

	let drawing = false;
	let nextRes: ComputeResult | null = null;
	async function drawResult(res: ComputeResult) {
		if (!map) return;
		// Kommt während des Zeichnens ein neueres Ergebnis, folgt es danach.
		if (drawing) {
			nextRes = res;
			return;
		}
		drawing = true;
		try {
			const [, all] = await Promise.all([
				L.setPieces(map, 'labor-res', res.pieces),
				client!.request({ type: 'polygons' }, 'polygons')
			]);
			if (!map) return;
			// Die Stufe kann sich während des Wartens geändert haben (z. B. geteilter
			// Link direkt ins Windradlabor): Ebenen der Stufe 1 dann verborgen halten.
			const inArea = st.stage === 'area';
			L.setRestPolys(map, all.polys, inArea);
			L.setRestVisible(map, inArea);
			L.setPiecesVisible(map, 'labor-res', inArea);
			L.setEdits(map, st.edits, inArea);
			L.setAreaLabels(map, inArea ? res.areas : [], inArea ? labelMinHa() : 0, st.selected);
		} finally {
			drawing = false;
			const n = nextRes;
			nextRes = null;
			if (n) drawResult(n);
		}
	}

	function onResult(res: ComputeResult) {
		busy = false;
		// Auswahl über Beschriftungspunkte nachführen (Nummern ändern sich)
		if (st.selected.length && result) {
			const old = new Map(result.areas.map((a) => [a.id, a]));
			const pts = st.selected.map((id) => old.get(id)).filter(Boolean);
			Promise.all(pts.map((a) => client!.request({ type: 'pick', x: a!.x, y: a!.y }, 'pick'))).then((ps) => {
				st.selected = [...new Set(ps.map((p) => p.id).filter((id) => id > 0))];
				updateSelectionOutline();
			});
		}
		result = res;
		drawResult(res);
	}

	$effect(() => {
		if (map && result && st.stage === 'area') L.setAreaLabels(map, result.areas, labelMinHa(), st.selected);
	});

	// --- Werkzeuge ----------------------------------------------------------
	function setTool(t: ToolSpec | null) {
		if (t && picking) return; // während der Flächenwahl kein Zeichnen
		if (t) closePick();
		stopDraw?.();
		stopDraw = null;
		drawCtl = null;
		drawN = 0;
		tool = t;
		if (!t || !map) return;
		if (device.narrow) sheetLevel = 'min';
		stopDraw = drawCtl = drawPolygon(
			map,
			(ring) => {
				const lam = ring.map(([lon, lat]) => toLambert(lon, lat));
				st.checkpoint();
				st.edits = [
					...st.edits,
					{
						id: Math.random().toString(36).slice(2, 10),
						kind: t.kind,
						family: t.kind === 'add' || t.kind === 'remove' ? t.family : undefined,
						buffer_m: t.kind === 'exclude' ? toolBuffer : undefined,
						fest: t.kind === 'release' ? t.fest : undefined,
						rings: [lam]
					}
				];
				showToast('Fläche hinzugefügt');
				// Werkzeug bleibt aktiv für die nächste Fläche
				setTool(t);
			},
			() => {
				tool = null;
				stopDraw = null;
				drawCtl = null;
			},
			(n) => (drawN = n)
		);
	}

	// --- Rückgängig: Hinweis nach jeder Fläche, Tastenkürzel ------------------
	let toast = $state<string | null>(null);
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	function showToast(text: string) {
		toast = text;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = null), device.narrow ? 3500 : 5000);
	}
	function undo() {
		st.undo();
		closePick();
		toast = null;
	}
	function redo() {
		st.redo();
		closePick();
	}
	function onKey(e: KeyboardEvent) {
		if (st.stage !== 'area') return;
		const el = e.target as HTMLElement | null;
		if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && (el as HTMLInputElement).type !== 'range' && (el as HTMLInputElement).type !== 'checkbox')) return;
		const mod = e.metaKey || e.ctrlKey;
		if (!mod) return;
		const k = e.key.toLowerCase();
		if (k === 'z' && !e.shiftKey) {
			e.preventDefault();
			undo();
		} else if ((k === 'z' && e.shiftKey) || k === 'y') {
			e.preventDefault();
			redo();
		}
	}

	function deleteEdit(id: string) {
		st.checkpoint();
		st.edits = st.edits.filter((e) => e.id !== id);
	}

	// --- Auswahl der Restflächen -------------------------------------------
	async function updateSelectionOutline() {
		if (!client || !map) return;
		if (!st.selected.length) return L.setOutline(map, 'labor-sel', [], '#b00060');
		const r = await client.request({ type: 'polygons', ids: $state.snapshot(st.selected) }, 'polygons');
		L.setOutline(map!, 'labor-sel', r.polys.map((p) => p.polys), '#1e3689', 3);
	}

	function toggleSelect(id: number) {
		st.selected = st.selected.includes(id) ? st.selected.filter((x) => x !== id) : [...st.selected, id];
		updateSelectionOutline();
	}

	let hoverReq = 0;
	async function hover(id: number | null) {
		hoverId = id;
		if (!client || !map) return;
		L.setRestHover(map, id);
		const mine = ++hoverReq;
		if (id === null) return L.setOutline(map, 'labor-hover', [], '#000');
		const r = await client.request({ type: 'polygons', ids: [id] }, 'polygons');
		if (mine === hoverReq) L.setOutline(map!, 'labor-hover', r.polys.map((p) => p.polys), '#000000', 2);
	}

	$effect(() => {
		if (!map) return;
		const m = map;
		const click = async (e: MapMouseEvent) => {
			if (st.stage !== 'area' || tool || !client) return;
			const [x, y] = toLambert(e.lngLat.lng, e.lngLat.lat);
			// Auswahlschritt fürs Windradlabor: Klick wählt Restflächen, sonst nichts
			if (picking) {
				const r = await client.request({ type: 'pick', x, y }, 'pick');
				if (r.id > 0) toggleSelect(r.id);
				return;
			}
			// Zuerst: Quelle oder fester Ausschluss unter dem Klick?
			const ps = await client.request({ type: 'pick-source', x, y }, 'pick-source');
			if (ps.hit) {
				pickCard = { hit: ps.hit as PickHit, px: e.point.x, py: e.point.y };
				pickFam = ps.hit.family === 'gebaeude' ? 'nichtwohn' : 'gebaeude';
				L.setOutline(m, 'labor-pick', [ps.hit.polys], '#db2777', 3);
				return;
			}
			closePick();
		};
		const esc = (e: KeyboardEvent) => {
			if (e.key === 'Escape' && pickCard) closePick();
		};
		m.on('click', click);
		window.addEventListener('keydown', esc);
		return () => {
			m.off('click', click);
			window.removeEventListener('keydown', esc);
		};
	});

	// --- Quelle / Ausschluss per Klick bearbeiten ---------------------------
	type PickHit = {
		family?: FamilyKey;
		fest?: string;
		label: string;
		cells: number;
		ha: number;
		polys: [number, number][][][];
	};
	let pickCard = $state<{ hit: PickHit; px: number; py: number } | null>(null);
	let pickFam = $state<FamilyKey>('gebaeude');
	const FAM_LABEL: Record<FamilyKey, string> = {
		siedlung: 'Siedlung (Wohnbauland)',
		hig: 'Häuser im Grünen',
		nichtwohn: 'Nicht-Wohn-Hüllen',
		seilbahn_geb: 'Seilbahn-Gebäude',
		gebaeude: 'Sonstige Gebäude'
	};
	const newId = () => Math.random().toString(36).slice(2, 10);

	function closePick() {
		pickCard = null;
		if (map) L.setOutline(map, 'labor-pick', [], '#db2777', 3);
	}
	function pickEdits(kind: EditKind, family?: FamilyKey): Edit[] {
		const polys = pickCard!.hit.polys;
		return polys.map((rings) => ({ id: newId(), kind, family, rings: $state.snapshot(rings) as [number, number][][] }));
	}
	function pickRemove() {
		const h = pickCard?.hit;
		if (!h?.family) return;
		st.checkpoint();
		st.edits = [...st.edits, ...pickEdits('remove', h.family)];
		closePick();
		showToast('Quelle entfernt');
	}
	function pickChange() {
		const h = pickCard?.hit;
		if (!h?.family || pickFam === h.family) return;
		st.checkpoint();
		st.edits = [...st.edits, ...pickEdits('remove', h.family), ...pickEdits('add', pickFam)];
		closePick();
		showToast('Art geändert');
	}
	function pickRelease() {
		if (!pickCard?.hit.fest) return;
		st.checkpoint();
		st.edits = [...st.edits, ...pickEdits('release').map((e) => ({ ...e, fest: pickCard!.hit.fest }))];
		closePick();
		showToast('Ausschluss aufgehoben');
	}

	// --- Stufe 2 ----------------------------------------------------------
	let windStage = $state<WindStage | null>(null);
	/** „→ Windradlabor“: erst Flächen wählen (Auswahl von vorher bleibt), dann OK. */
	let picking = $state(false);
	/** Anteil der Auswahl in gewidmeten Zonen (nur während der Auswahl mit Zuschnitt) */
	let zoneInfo = $state<ZoneInfo | null>(null);
	$effect(() => {
		const ids = [...st.selected];
		if (!picking || !st.wind.zonen || !client || !ids.length) return;
		client.request({ type: 'zone-info', ids }, 'zone-info').then((r) => (zoneInfo = r.zone)).catch(() => (zoneInfo = null));
	});
	function startPicking() {
		setTool(null);
		closePick();
		picking = true;
		if (device.narrow) sheetLevel = 'min';
		updateSelectionOutline();
	}
	function toWind() {
		if (!st.selected.length || !map) return;
		picking = false;
		setTool(null);
		closePick();
		st.stage = 'wind';
		L.setPiecesVisible(map, 'labor-res', false);
		L.setRestVisible(map, false);
		L.setEdits(map, st.edits, false);
		L.setAreaLabels(map, [], 0, []);
		L.setOutline(map, 'labor-hover', [], '#000');
	}
	function backToArea() {
		if (!map) return;
		windStage?.teardown();
		st.stage = 'area';
		L.setPiecesVisible(map, 'labor-res', true);
		L.setRestVisible(map, true);
		L.setEdits(map, st.edits);
		if (result) L.setAreaLabels(map, result.areas, labelMinHa(), st.selected);
	}

	// --- Szenario speichern / öffnen ----------------------------------------
	function scenario(): Scenario {
		const areas = new Map((result?.areas ?? []).map((a) => [a.id, a]));
		return {
			format: 'winddashboard-labor',
			version: 1,
			saved: new Date().toISOString(),
			area: $state.snapshot(st.area)!,
			edits: $state.snapshot(st.edits) as Edit[],
			params: $state.snapshot(st.params),
			selected: [...st.selected],
			selectedPoints: st.selected.map((id) => areas.get(id)).filter(Boolean).map((a) => [a!.x, a!.y]),
			turbines: $state.snapshot(st.turbines),
			wind: $state.snapshot(st.wind),
			variants: $state.snapshot(st.variants) as Scenario['variants'],
			activeVariant: st.activeVariant,
			quelle_sha256: meta?.quelle_sha256 ?? '',
			stage: st.stage === 'wind' ? 'wind' : 'area'
		};
	}

	async function openScenario(s: Scenario) {
		if (s.format !== 'winddashboard-labor') throw new Error('Keine Labor-Datei');
		if (meta && !sameSource(s.quelle_sha256, meta.quelle_sha256))
			alert('Hinweis: Das Szenario wurde mit einem anderen Datenstand gespeichert. Ergebnisse können abweichen.');
		if (st.stage === 'wind') backToArea();
		leaveArea();
		st.edits = s.edits;
		st.params = s.params;
		st.turbines = s.turbines ?? [];
		st.variants = s.variants ?? [];
		st.activeVariant = s.activeVariant ?? null;
		if (s.wind) {
			// „minMarginal“ (Mindest-Grenzertrag) aus alten Dateien wirkt nicht mehr
			const { minMarginal: _mm, ...w } = s.wind as typeof s.wind & { minMarginal?: number };
			st.wind = { ...st.wind, ...w };
		}
		await confirmArea(s.area);
		// Auswahl über Punkte wiederherstellen, sobald im neuen Gebiet gerechnet ist.
		// Nur Ergebnisse von Aufträgen nach dem Laden zählen: War das Labor schon
		// offen (Link per hashchange, z. B. am Handy im selben Tab), kam vorher noch
		// ein Ergebnis aus dem alten Gebiet; die Auswahl ging dann ins Leere.
		const after = client!.lastJob;
		const off = client!.on(async (m) => {
			if (m.type !== 'result' || m.job <= after) return;
			off();
			const ids = await Promise.all(
				(s.selectedPoints ?? []).map(([x, y]) => client!.request({ type: 'pick', x, y }, 'pick'))
			);
			st.selected = [...new Set(ids.map((r) => r.id).filter((id) => id > 0))];
			updateSelectionOutline();
			// Geteilter Stand in Stufe 2: gleich ins Windradlabor
			if (s.stage === 'wind' && st.selected.length) toWind();
		});
	}

	// --- Teilen per Link (nur auf Knopfdruck) -------------------------------
	let shareOpen = $state(false);
	const shared = (): Shared => ({ ...scenario(), stage: st.stage === 'wind' ? 'wind' : 'area' });
	async function openShared(code: string) {
		// Adresse sofort säubern: kein veralteter Stand in der Leiste
		replaceState(location.pathname + location.search, {});
		if (!meta) return;
		try {
			const s = await decodeShare(code, meta.pixel_m);
			await openScenario(s);
		} catch (e) {
			error = e instanceof ShareError ? `Link konnte nicht geöffnet werden: ${e.message}` : `Link konnte nicht geöffnet werden (${e}).`;
			if (st.stage === 'select') autoStart = false;
		}
	}
	// Link eingefügt, während das Labor schon offen ist
	onMount(() => {
		const onHash = () => {
			if (location.hash.startsWith('#s=') && meta && map) openShared(location.hash.slice(3));
		};
		window.addEventListener('hashchange', onHash);
		return () => window.removeEventListener('hashchange', onHash);
	});
</script>

<svelte:window onkeydown={onKey} />

<div class="labor" class:touch={device.touch} class:narrow={device.narrow} style:--sheet-h="{device.sheetPx}px">
	<header>
		<a href="/" class="back" onclick={backToMap}>← Karte</a>
		{#if device.narrow}
			<strong class="stg">{st.stage === 'wind' ? 'Windradlabor' : 'Flächenlabor'}</strong>
			{#if st.area}<span class="muted">{rectKm2(st.area).toFixed(0)} km²</span>{/if}
			<span class="spacer"></span>
			<button class="dots" aria-label="Menü" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>⋯</button>
		{:else}
		<strong>{st.stage === 'wind' ? 'WINDRADLABOR' : 'FLÄCHENLABOR'}</strong>
		{#if st.stage === 'select'}
			<span class="muted">Arbeitsgebiet wählen (höchstens {MAX_AREA} km²)</span>
		{:else if st.area}
			<span class="muted">Gebiet {rectKm2(st.area).toFixed(0)} km²</span>
		{/if}
		<span class="spacer"></span>
		<div class="seg" role="group" aria-label="Grundkarte">
			{#each [['karte', 'Karte'], ['luftbild', 'Luftbild']] as [k, label] (k)}
				<button class:on={base === k} onclick={() => setBase(k as BaseStyle)}>{label}</button>
			{/each}
		</div>
		{#if st.stage !== 'select' && st.area}
			<button class="sharebtn" onclick={() => (shareOpen = true)}>Teilen</button>
		{/if}
		{#if st.stage !== 'select' && map && client && meta}
			<ExportMenu {st} {client} {map} {meta} {result} getScenario={scenario} onOpen={openScenario} />
		{:else if meta}
			<ExportMenu {st} client={client!} map={map!} {meta} {result} getScenario={scenario} onOpen={openScenario} openOnly />
		{/if}
		{/if}
	</header>

	{#if shareOpen}
		<ShareDialog getShared={shared} onClose={() => (shareOpen = false)} />
	{/if}

	{#if device.narrow && menuOpen}
		<button class="scrim" aria-label="Menü schließen" onclick={() => (menuOpen = false)}></button>
		<div class="menupop" role="menu">
			<div class="mh">Kartenstil</div>
			<div class="seg wide" role="group" aria-label="Grundkarte">
				{#each [['karte', 'Karte'], ['luftbild', 'Luftbild']] as [k, label] (k)}
					<button class:on={base === k} onclick={() => ((menuOpen = false), setBase(k as BaseStyle))}>{label}</button>
				{/each}
			</div>
			{#if st.stage !== 'select' && st.area}
				<button class="menuitem" onclick={() => ((menuOpen = false), (shareOpen = true))}>Teilen (Link) …</button>
			{/if}
			<div class="mh">Export und Szenario</div>
			{#if st.stage !== 'select' && map && client && meta}
				<ExportMenu {st} {client} {map} {meta} {result} getScenario={scenario} onOpen={openScenario} inline />
			{:else if meta}
				<ExportMenu {st} client={client!} map={map!} {meta} {result} getScenario={scenario} onOpen={openScenario} openOnly inline />
			{/if}
		</div>
	{/if}

	<div class="body">
		{#if st.stage === 'area' && meta && device.narrow}
			<Sheet tabs={[['kriterien', 'Kriterien'], ['bilanz', 'Bilanz'], ['export', 'Export']]} bind:tab={sheetTab} bind:level={sheetLevel}>
				{#snippet summary()}
					{#if result}
						{@const d = result.restKm2 - result.refKm2}
						<span class="sum1"><b>{result.restKm2.toLocaleString('de-AT', { maximumFractionDigits: 2 })} km²</b> Restfläche
							<span class:pos={d > 0.005} class:neg={d < -0.005}>({d >= 0 ? '+' : ''}{d.toLocaleString('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</span></span>
					{:else}
						<span class="sum1">{status || 'Rechne …'}</span>
					{/if}
					<span class="spacer"></span>
					<button class="sbtn" aria-label="Rückgängig" disabled={!st.canUndo} onclick={undo}>↶</button>
					<button class="sbtn" aria-label="Wiederholen" disabled={!st.canRedo} onclick={redo}>↷</button>
				{/snippet}
				{#if sheetTab === 'kriterien'}
					<AreaTools {st} {meta} {tool} bind:toolBuffer onTool={setTool} onDelete={deleteEdit} onLeave={leaveArea} />
				{:else if sheetTab === 'bilanz'}
					{#if result}
						<AreaResults {st} {result} {loadMs} {picking} zone={zoneInfo} onWind={startPicking} onOk={toWind} onCancel={() => (picking = false)} />
					{:else}<p class="pad">Rechne …</p>{/if}
				{:else if map && client}
					<ExportMenu {st} {client} {map} {meta} {result} getScenario={scenario} onOpen={openScenario} inline />
				{/if}
			</Sheet>
		{:else if st.stage === 'area' && meta}
			{#if leftOpen}
				<aside class="left">
					<AreaTools
						{st}
						{meta}
						{tool}
						bind:toolBuffer
						onTool={setTool}
						onDelete={deleteEdit}
						onLeave={leaveArea}
						onCollapse={() => (leftOpen = false)}
					/>
				</aside>
			{:else}
				<button class="reopen left" onclick={() => (leftOpen = true)} aria-label="Kriterien ausklappen">Kriterien ›</button>
			{/if}
		{:else if st.stage === 'wind' && map && client && meta}
			<WindStage bind:this={windStage} {st} {map} {client} {meta} onBack={backToArea} />
		{/if}

		<main class="mapwrap">
			<div class="map" bind:this={mapEl}></div>
			{#if busy}<div class="progress"></div>{/if}
			{#if status && !noData && (st.stage !== 'select' || autoStart)}
				<div class="loading" role="status"><span class="spin"></span>{status}</div>
			{/if}
			{#if noData}
				<div class="selectbox nodata" class:docked={device.narrow} role="alert">
					<div class="sel-k">Flächenlabor</div>
					<p><b>Labordaten nicht verfügbar.</b></p>
					<p>Die Rasterdaten für das Flächenlabor konnten nicht geladen werden. Die übrige Karte ist davon nicht betroffen.</p>
					<a class="primary" href="/" onclick={backToMap}>Zurück zur Karte</a>
				</div>
			{:else if st.stage === 'select' && !autoStart}
				<div class="selectbox" class:docked={device.narrow}>
					{#if !meta || !map}
						<p>{status || 'Lade …'}</p>
					{:else}
						<div class="sel-k">Flächenlabor</div>
						<p>Zoome in das Gebiet, das du untersuchen willst, und ziehe ein Rechteck auf (höchstens {MAX_AREA} km²).</p>
						<button class="primary" disabled={tooFar} onclick={startSelect}>{draftKm2 !== null ? 'Neues Rechteck aufziehen' : 'Rechteck aufziehen'}</button>
						{#if tooFar || zoomMsg}<p class="zoommsg">{tooFar ? zoomText() : zoomMsg}</p>{/if}
						{#if draftKm2 !== null && !tooFar}<p class="small">Rechteck verschieben: innen ziehen · Größe ändern: Ecken ziehen</p>{/if}
						{#if draftKm2 !== null}
							<p class="size" class:bad={draftKm2 > MAX_AREA}>
								{draftKm2.toFixed(0)} km² {draftKm2 > MAX_AREA ? `– zu groß (höchstens ${MAX_AREA})` : ''}
							</p>
						{/if}
						{#if draftKm2 !== null}
							<button class="primary" disabled={!draft || draftKm2 > MAX_AREA} onclick={() => confirmArea(draft!)}>Gebiet festlegen</button>
						{/if}
					{/if}
				</div>
			{/if}
			{#if picking && device.narrow && result}
				{@const ha = result.areas.filter((a) => st.selected.includes(a.id)).reduce((s, a) => s + a.ha, 0)}
				<div class="actionbar" role="region" aria-label="Flächen fürs Windradlabor">
					<div class="ab-t">
						<b>Flächen fürs Windradlabor</b>
						<span>{st.selected.length ? `${st.selected.length} Fläche${st.selected.length > 1 ? 'n' : ''} · ${Math.round(ha).toLocaleString('de-AT')} ha` : 'Restflächen auf der Karte antippen'}</span>
						<label class="abz"
							><input type="checkbox" checked={!!st.wind.zonen} onchange={(e) => (st.wind.zonen = (e.currentTarget as HTMLInputElement).checked)} /> Auf gewidmete Zonen zuschneiden</label
						>
						{#if st.wind.zonen && zoneInfo && st.selected.length}
							{@const zt = zoneText(zoneInfo)}
							<span class="abzi">{zt.cut}</span>
							{#if zt.warn || zt.hint}<span class="abzi warn">{zt.warn ?? zt.hint}</span>{/if}
						{/if}
					</div>
					<button class="primary" disabled={!st.selected.length} onclick={toWind}>OK</button>
					<button class="sec" onclick={() => (picking = false)}>Abbrechen</button>
				</div>
			{/if}
			{#if pickCard}
				{@const h = pickCard.hit}
				<div
					class="pick"
					class:docked={device.narrow}
					style={device.narrow ? '' : `left:${Math.max(8, Math.min(pickCard.px + 14, (mapEl?.clientWidth ?? 9999) - 262))}px;top:${Math.max(8, Math.min(pickCard.py + 14, (mapEl?.clientHeight ?? 9999) - 210))}px`}
				>
					<div class="pick-head">
						<span class="pick-k">{h.family ? 'Quelle' : 'Ausschluss'}</span>
						<button class="x" aria-label="schließen" onclick={closePick}>✕</button>
					</div>
					<div class="pick-l">
						{#if h.family}<span class="pick-sw" style="background:{swatch(bandForFamily(h.family))};"><span style="background:{swatch(srcRgbaForFamily(h.family))};"></span></span>{/if}
						{h.family ? FAM_LABEL[h.family] : h.label}
					</div>
					{#if h.family && h.label && h.label !== FAM_LABEL[h.family]}<div class="pick-s">{h.label}</div>{/if}
					<div class="pick-s">{h.ha.toLocaleString('de-AT', { maximumFractionDigits: h.ha < 10 ? 2 : 1 })} ha · {h.polys.length} Fläche{h.polys.length === 1 ? '' : 'n'}</div>
					{#if h.family}
						<button class="primary" onclick={pickRemove}>als Quelle entfernen</button>
						<div class="pick-row">
							<select bind:value={pickFam} aria-label="Neue Art">
								{#each Object.entries(FAM_LABEL) as [k, l] (k)}
									{#if k !== h.family}<option value={k}>{l}</option>{/if}
								{/each}
							</select>
							<button class="sec" onclick={pickChange}>Art ändern …</button>
						</div>
					{:else}
						<button class="primary" onclick={pickRelease}>Ausschluss aufheben</button>
					{/if}
				</div>
			{/if}
			{#if tool && device.touch && drawCtl}
				{@const c = drawCtl}
				<DrawBar label="Fläche zeichnen" points={drawN} onFinish={() => c.finish()} onBack={() => c.back()} onCancel={() => c.cancel()} />
			{:else if tool}
				<div class="hint">
					Maus gedrückt halten und umfahren (Lasso) · oder Punkte klicken, Doppelklick/Enter schließt ab · Esc beendet
				</div>
			{/if}
			{#if toast && st.stage === 'area'}
				<div class="toast" role="status">
					{toast} · <button onclick={undo}>Rückgängig</button>{#if !device.touch}&nbsp;<span class="kbd">(⌘Z)</span>{/if}
				</div>
			{/if}
			{#if error}
				<div class="error">
					<strong>Fehler</strong>
					<pre>{error}</pre>
					<button onclick={() => (error = null)}>schließen</button>
				</div>
			{/if}
		</main>

		{#if st.stage === 'area' && result && !device.narrow}
			{#if rightOpen}
				<aside class="right">
					<button class="fold" onclick={() => (rightOpen = false)} title="Leiste einklappen" aria-label="Bilanz einklappen">›</button>
					<AreaResults {st} {result} {loadMs} {picking} zone={zoneInfo} onWind={startPicking} onOk={toWind} onCancel={() => (picking = false)} />
				</aside>
			{:else}
				{@const d = result.restKm2 - result.refKm2}
				<button class="reopen right" onclick={() => (rightOpen = true)} aria-label="Bilanz ausklappen"
					>‹ Bilanz {d >= 0 ? '+' : ''}{d.toLocaleString('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km²</button
				>
			{/if}
		{/if}
	</div>
</div>

<style>
	.labor {
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		font-family: var(--font-sans, system-ui);
		color: var(--text-dark, #1a1a2e);
		background: #fff;
		z-index: 10;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.9rem;
		padding: 0.5rem 1rem;
		border-bottom: 1px solid #e2e8f0;
		font-size: 13px;
		background: #fff;
		z-index: 4;
	}
	header strong {
		color: var(--blue-dark, #1e3689);
		letter-spacing: 0.12em;
	}
	.back {
		color: var(--blue-sky-ink, #0075a8);
		text-decoration: none;
	}
	.muted {
		color: #64748b;
	}
	.spacer {
		flex: 1;
	}
	.seg {
		display: inline-flex;
		border: 1px solid #e2e8f0;
		border-radius: 9999px;
		overflow: hidden;
		padding: 2px;
		background: #f8fafc;
	}
	.seg button {
		padding: 0.2rem 0.75rem;
		background: transparent;
		border: 0;
		border-radius: 9999px;
		cursor: pointer;
		font-size: 12px;
		color: #475569;
	}
	.seg button.on {
		background: var(--blue-dark, #1e3689);
		color: #fff;
	}
	.body {
		flex: 1;
		position: relative;
		min-height: 0;
	}
	/* Karten-Karten wie MapControlPanel im Dashboard: weiß, rund, Schatten */
	.body :global(aside) {
		position: absolute;
		top: 12px;
		/* unten Platz für Maßstab/Quellenangabe lassen; Inhalt scrollt in der Leiste */
		max-height: calc(100% - 52px);
		overflow-y: auto;
		overscroll-behavior: contain;
		background: #fff;
		border: 1px solid #e2e8f0 !important;
		border-radius: 16px;
		box-shadow: 0 2px 18px rgba(0, 0, 0, 0.08);
		font-size: 12px;
		z-index: 3;
	}
	.body :global(aside.left) {
		left: 12px;
		width: clamp(230px, 24vw, 290px);
	}
	.body :global(aside.right) {
		right: 56px;
		width: clamp(200px, 21vw, 260px);
	}
	.body aside.right .fold {
		position: absolute;
		top: 0.45rem;
		right: 0.5rem;
		z-index: 1;
	}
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
	.reopen {
		position: absolute;
		top: 12px;
		z-index: 3;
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
	.labor.touch .fold,
	.labor.touch .reopen {
		min-height: 36px;
		min-width: 36px;
	}
	.mapwrap {
		position: absolute;
		inset: 0;
	}
	.pick {
		position: absolute;
		z-index: 6;
		width: 250px;
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 16px;
		box-shadow: 0 2px 18px rgba(0, 0, 0, 0.12);
		padding: 0.6rem 0.75rem 0.7rem;
		font-size: 12px;
		display: grid;
		gap: 0.35rem;
	}
	.pick-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.pick-k {
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--blue-sky-ink, #0075a8);
	}
	.pick-l {
		font-weight: 600;
		color: var(--text-dark, #1a1a2e);
		font-size: 13px;
	}
	.pick-sw {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 14px;
		height: 14px;
		border-radius: 3px;
		border: 1px solid rgba(0, 0, 0, 0.1);
		vertical-align: -2px;
		margin-right: 4px;
	}
	.pick-sw span {
		width: 7px;
		height: 7px;
		border-radius: 1px;
	}
	.pick-s {
		color: #64748b;
	}
	.pick-row {
		display: flex;
		gap: 0.3rem;
	}
	.pick-row select {
		flex: 1;
		min-width: 0;
		border: 1px solid #e2e8f0;
		border-radius: 6px;
		font-size: 11px;
		padding: 0.2rem;
	}
	.pick .sec {
		border: 1px solid #e2e8f0;
		background: #fff;
		border-radius: 8px;
		padding: 0.2rem 0.5rem;
		cursor: pointer;
		font-size: 12px;
		color: #334155;
	}
	.pick .x {
		background: none;
		border: 0;
		cursor: pointer;
		color: #94a3b8;
	}
	.map {
		position: absolute;
		inset: 0;
	}
	.progress {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		height: 3px;
		background: linear-gradient(90deg, transparent, var(--blue-sky, #0087c2), transparent);
		background-size: 50% 100%;
		animation: slide 0.9s linear infinite;
		z-index: 5;
	}
	@keyframes slide {
		from {
			background-position: -50% 0;
		}
		to {
			background-position: 150% 0;
		}
	}
	.selectbox {
		position: absolute;
		top: 1rem;
		left: 1rem;
		background: #fff;
		padding: 0.8rem 1rem;
		border-radius: 16px;
		border: 1px solid #e2e8f0;
		box-shadow: 0 2px 18px rgba(0, 0, 0, 0.08);
		max-width: min(320px, calc(100% - 2rem));
		max-height: calc(100% - 2rem);
		overflow-y: auto;
		font-size: 0.9rem;
		display: grid;
		gap: 0.5rem;
	}
	.selectbox p {
		margin: 0;
		color: #4b5563;
		font-size: 12px;
	}
	.selectbox .sel-k {
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--blue-sky-ink, #0075a8);
	}
	.selectbox .zoommsg {
		color: #b45309;
	}
	.selectbox .small {
		color: #64748b;
		font-size: 11px;
	}
	.selectbox .size {
		font-weight: 600;
		color: var(--text-dark, #1a1a2e);
	}
	.selectbox .bad {
		color: #c8102e;
		font-weight: 600;
	}
	.hint {
		position: absolute;
		bottom: 2.2rem;
		left: 50%;
		transform: translateX(-50%);
		background: rgba(20, 20, 30, 0.85);
		color: #fff;
		padding: 0.35rem 0.8rem;
		border-radius: 6px;
		font-size: 0.8rem;
		max-width: calc(100% - 24px);
		text-align: center;
		z-index: 6;
	}
	.toast {
		position: absolute;
		bottom: 4.6rem;
		left: 50%;
		transform: translateX(-50%);
		max-width: calc(100% - 24px);
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 9999px;
		box-shadow: 0 2px 18px rgba(0, 0, 0, 0.12);
		padding: 0.35rem 0.9rem;
		font-size: 12px;
		color: var(--text-dark, #1a1a2e);
		z-index: 6;
	}
	.toast button {
		background: none;
		border: 0;
		padding: 0;
		cursor: pointer;
		font-weight: 600;
		color: var(--blue-sky-ink, #0075a8);
	}
	.toast .kbd {
		color: #94a3b8;
	}
	.error {
		position: absolute;
		bottom: 1rem;
		right: 1rem;
		max-width: min(480px, calc(100% - 2rem));
		background: #fff3f3;
		border: 1px solid #c8102e;
		border-radius: 6px;
		padding: 0.6rem;
		font-size: 0.8rem;
		z-index: 6;
	}
	.error pre {
		white-space: pre-wrap;
		max-height: 200px;
		overflow: auto;
	}
	/* ---- schmal (Telefon, Tablet hochkant) ---- */
	.labor {
		height: 100dvh;
	}
	.labor.narrow header {
		gap: 0.6rem;
		padding: calc(0.45rem + env(safe-area-inset-top)) max(0.75rem, env(safe-area-inset-right)) 0.45rem max(0.75rem, env(safe-area-inset-left));
		min-height: 44px;
	}
	.labor.narrow .back {
		padding: 0.4rem 0.2rem;
	}
	.sharebtn {
		border: 1px solid #c5c9d6;
		background: #fff;
		border-radius: 6px;
		padding: 0.2rem 0.6rem;
		cursor: pointer;
		font-size: 0.85rem;
	}
	.menuitem {
		display: block;
		width: 100%;
		text-align: left;
		background: none;
		border: 0;
		border-bottom: 1px solid #f1f5f9;
		min-height: 44px;
		padding: 0.5rem 0.9rem;
		font-size: 14px;
		color: var(--blue-dark, #1e3689);
		font-weight: 600;
	}
	.stg {
		font-size: 13px;
		letter-spacing: 0.04em !important;
	}
	.dots {
		width: 44px;
		height: 36px;
		border: 1px solid #e2e8f0;
		border-radius: 10px;
		background: #fff;
		font-size: 20px;
		line-height: 1;
		color: #334155;
	}
	.scrim {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.15);
		border: 0;
		z-index: 40;
	}
	.menupop {
		position: fixed;
		top: calc(50px + env(safe-area-inset-top));
		right: 8px;
		width: min(320px, calc(100vw - 16px));
		max-height: calc(100dvh - 70px);
		overflow-y: auto;
		background: #fff;
		border-radius: 14px;
		box-shadow: 0 6px 24px rgba(0, 0, 0, 0.2);
		z-index: 41;
		padding: 0.4rem 0 0.6rem;
	}
	.mh {
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--blue-sky-ink, #0075a8);
		padding: 0.6rem 0.9rem 0.3rem;
	}
	.seg.wide {
		margin: 0 0.9rem;
		display: flex;
	}
	.seg.wide button {
		flex: 1;
		min-height: 36px;
		font-size: 13px;
	}
	.sum1 {
		font-size: 13px;
		color: #334155;
	}
	.sum1 .pos {
		color: #0a8a3a;
	}
	.sum1 .neg {
		color: #c8102e;
	}
	.sbtn {
		width: 44px;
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
	.pad {
		padding: 0.8rem;
	}
	.actionbar {
		position: fixed;
		left: 8px;
		right: 8px;
		bottom: calc(var(--sheet-h, 0px) + 10px);
		z-index: 30;
		display: flex;
		align-items: center;
		gap: 8px;
		background: #eff6ff;
		border: 1px solid #bfdbfe;
		border-radius: 14px;
		padding: 8px 10px;
		box-shadow: 0 4px 18px rgba(0, 0, 0, 0.15);
	}
	.ab-t {
		flex: 1;
		display: grid;
		font-size: 12px;
		color: #4b5563;
	}
	.abz {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		color: #1f2937;
	}
	.abz input {
		width: 18px;
		height: 18px;
	}
	.abzi {
		font-size: 11px;
	}
	.abzi.warn {
		color: #b3261e;
	}
	.ab-t b {
		color: var(--text-dark, #1a1a2e);
	}
	.actionbar button {
		min-height: 44px;
		padding: 0 14px;
	}
	.actionbar .sec {
		border: 1px solid #cbd5e1;
		background: #fff;
		border-radius: 8px;
		font-size: 13px;
		color: #334155;
	}
	.pick.docked {
		position: fixed;
		left: 8px;
		right: 8px;
		width: auto;
		bottom: calc(var(--sheet-h, 0px) + 10px);
		z-index: 30;
	}
	.pick.docked button,
	.pick.docked select {
		min-height: 40px;
	}
	.selectbox.docked {
		top: auto;
		left: 8px;
		right: 8px;
		max-width: none;
		bottom: calc(12px + env(safe-area-inset-bottom));
	}
	.selectbox.docked button.primary {
		min-height: 44px;
	}
	.loading {
		position: absolute;
		top: 40%;
		left: 50%;
		transform: translate(-50%, -50%);
		z-index: 8;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		background: rgba(255, 255, 255, 0.96);
		border-radius: 9999px;
		padding: 0.55rem 1rem;
		box-shadow: 0 2px 14px rgba(0, 0, 0, 0.18);
		font-size: 13px;
		color: #334155;
	}
	.spin {
		width: 16px;
		height: 16px;
		border-radius: 50%;
		border: 2.5px solid #cbd5e1;
		border-top-color: var(--blue-dark, #1e3689);
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.labor.narrow .toast {
		bottom: calc(var(--sheet-h, 0px) + 12px);
		max-width: calc(100vw - 24px);
		white-space: nowrap;
	}
	.labor.narrow .hint {
		bottom: calc(var(--sheet-h, 0px) + 12px);
	}
	/* Maßstab/Attribution über dem Sheet */
	.labor.narrow :global(.maplibregl-ctrl-bottom-left),
	.labor.narrow :global(.maplibregl-ctrl-bottom-right) {
		bottom: var(--sheet-h, 0px);
		transition: bottom 0.22s ease;
	}
	.labor.narrow .error {
		left: 8px;
		right: 8px;
		bottom: calc(var(--sheet-h, 0px) + 10px);
	}
	:global(.labor button.primary) {
		background: var(--blue-dark, #1e3689);
		color: #fff;
		border: 0;
		border-radius: 8px;
		padding: 0.4rem 0.8rem;
		cursor: pointer;
		font-size: 12px;
		font-weight: 600;
	}
	/* ---- Finger: größere Ziele, Steuerknöpfe immer sichtbar, Regler nur waagrecht ---- */
	:global(.labor.touch .ctl) {
		opacity: 1 !important;
		gap: 4px !important;
	}
	:global(.labor.touch .ib) {
		width: 36px !important;
		height: 36px !important;
		font-size: 15px !important;
		border-radius: 8px !important;
	}
	:global(.labor.touch .lrow) {
		align-items: center !important;
		min-height: 40px;
	}
	:global(.labor.touch input[type='range']) {
		/* senkrechtes Wischen scrollt das Sheet, nur waagrechtes Ziehen stellt ein */
		touch-action: pan-y;
		-webkit-appearance: none;
		appearance: none;
		background: transparent;
		height: 36px !important;
		margin: 2px 0;
	}
	:global(.labor.touch input[type='range']::-webkit-slider-runnable-track) {
		height: 6px;
		border-radius: 3px;
		background: #cbd5e1;
	}
	:global(.labor.touch input[type='range']::-webkit-slider-thumb) {
		-webkit-appearance: none;
		width: 26px;
		height: 26px;
		margin-top: -10px;
		border-radius: 50%;
		background: var(--blue-dark, #1e3689);
		border: 3px solid #fff;
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
	}
	:global(.labor.touch input[type='range']::-moz-range-track) {
		height: 6px;
		border-radius: 3px;
		background: #cbd5e1;
	}
	:global(.labor.touch input[type='range']::-moz-range-thumb) {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--blue-dark, #1e3689);
		border: 3px solid #fff;
	}
	:global(.labor.touch button.primary) {
		min-height: 40px;
		font-size: 13px;
	}
	:global(.labor button.primary:disabled) {
		opacity: 0.45;
		cursor: default;
	}
</style>
