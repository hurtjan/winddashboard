<script lang="ts">
	import { base } from "$app/paths";
	/**
	 * Gebietswahl fürs Labor auf der Dashboard-Karte: Rechteck aufziehen,
	 * verschieben, Haken → /flaechenlabor öffnet sich für genau dieses Gebiet.
	 * Ändert an der Karte nichts außer der eigenen Zeichenebene.
	 */
	import { onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import type { Map as MlMap } from 'maplibre-gl';
	import type { CellRect } from '../core/grid';
	import { drawRectangle, clearDraw } from './draw';
	import { device, maxAreaKm2 } from './device.svelte';
	import { findLaborData } from '../data';
	import { MIN_SELECT_ZOOM, rectFromLonLat, rectKm2, rectTooSmall, zoomHint, type GridConsts } from './areaRect';

	let { map, onClose }: { map: MlMap; onClose: () => void } = $props();

	/** am Finger oder mit wenig Speicher 200 km², sonst 400 */
	const MAX_AREA = $derived(maxAreaKm2());
	let grid = $state<GridConsts | null>(null);
	let zoom = $state(map.getZoom());
	let draft = $state<CellRect | null>(null);
	let km2 = $state<number | null>(null);
	let msg = $state<string | null>(null);
	let stopDraw: (() => void) | null = null;
	const tooFar = $derived(zoom < MIN_SELECT_ZOOM);

	findLaborData()
		.then((d) => {
			if (!d) throw new Error('keine Daten');
			return fetch(d.metaUrl).then((r) => r.json());
		})
		.then((m) => (grid = { pixel_m: m.pixel_m, width: m.width, height: m.height, origin: m.origin }))
		.catch(() => (msg = 'Labordaten nicht verfügbar'));

	function cancelDraw() {
		stopDraw?.();
		stopDraw = null;
		clearDraw(map);
		draft = null;
		km2 = null;
	}
	const onZoom = () => {
		zoom = map.getZoom();
		if (zoom < MIN_SELECT_ZOOM && stopDraw) {
			cancelDraw();
			msg = zoomHint(zoom);
		} else if (zoom >= MIN_SELECT_ZOOM) msg = null;
	};
	map.on('zoom', onZoom);

	function start() {
		if (!grid || tooFar) return;
		cancelDraw();
		const g = grid;
		stopDraw = drawRectangle(
			map,
			(a, b) => {
				const r = rectFromLonLat(g, a, b);
				km2 = r ? rectKm2(g, r) : null;
			},
			(a, b) => {
				const r = rectFromLonLat(g, a, b);
				draft = r && !rectTooSmall(r) ? r : null;
				km2 = r ? rectKm2(g, r) : null;
			}
		);
	}

	// Gleich im Zieh-Modus starten: sobald nah genug gezoomt ist und
	// noch kein Rechteck existiert, ohne extra Klick auf „Rechteck aufziehen".
	let drawing = $state(false);
	$effect(() => {
		if (grid && !tooFar && !draft && !drawing) {
			drawing = true;
			start();
		}
		if (tooFar) drawing = false;
	});

	function confirm() {
		if (!draft || km2 === null || km2 > MAX_AREA) return;
		const c = map.getCenter();
		const q = `area=${draft.c0},${draft.r0},${draft.c1},${draft.r1}&center=${c.lng.toFixed(5)},${c.lat.toFixed(5)}&zoom=${map.getZoom().toFixed(2)}`;
		close();
		goto(`${base}/flaechenlabor?${q}`);
	}
	function close() {
		cancelDraw();
		onClose();
	}
	const key = (e: KeyboardEvent) => {
		if (e.key === 'Escape') close();
	};

	onDestroy(() => {
		map.off('zoom', onZoom);
		stopDraw?.();
		if (map.getStyle()) clearDraw(map);
	});
</script>

<svelte:window onkeydown={key} />

{#if device.narrow}
	<!-- Schmal: schlanke Leiste am unteren Kartenrand -->
	<div class="rounded-2xl text-xs flex items-center gap-2 px-3 py-2" style="background:white;border:1px solid #e2e8f0;box-shadow:0 2px 18px rgba(0,0,0,0.15);">
		<div class="flex-1 min-w-0 leading-tight">
			<div class="font-bold uppercase" style="font-size:10px;letter-spacing:0.12em;color:var(--blue-sky-ink);">Flächenlabor · Gebiet wählen</div>
			{#if tooFar || msg}
				<div style="color:#b45309;">{tooFar ? zoomHint(zoom) : msg}</div>
			{:else if km2 !== null}
				<div class="font-semibold" style="color:{km2 > MAX_AREA ? '#c8102e' : 'var(--text-dark)'};">{km2.toFixed(0)} km²{km2 > MAX_AREA ? ` – höchstens ${MAX_AREA}` : ' · Ecken ziehen ändert die Größe'}</div>
			{:else}
				<div style="color:#4b5563;">Mit einem Finger ein Rechteck aufziehen, zwei Finger bewegen die Karte</div>
			{/if}
		</div>
		<button class="rounded-lg px-3 font-semibold text-white disabled:opacity-45" style="background:#16a34a;min-height:44px;" aria-label="Gebiet übernehmen und Flächenlabor öffnen" disabled={!draft || km2 === null || km2 > MAX_AREA} onclick={confirm}>✓</button>
		<button class="rounded-lg px-3 border border-slate-200" style="color:#334155;min-height:44px;" aria-label="Abbrechen" onclick={close}>✕</button>
	</div>
{:else}
<div
	class="rounded-2xl text-xs flex flex-col gap-2 px-4 py-3"
	style="background:white;border:1px solid #e2e8f0;box-shadow:0 2px 18px rgba(0,0,0,0.08);width:300px;"
>
	<div class="font-bold uppercase" style="font-size:11px;letter-spacing:0.12em;color:var(--blue-sky-ink);">Flächenlabor · Gebiet wählen</div>
	<p style="color:#4b5563;">
		Zoome in das Gebiet, das du untersuchen willst, und ziehe ein Rechteck auf (höchstens {MAX_AREA} km²). Danach lässt es sich verschieben
		und an den Ecken in der Größe ändern.
	</p>
	{#if tooFar || msg}<p style="color:#b45309;">{tooFar ? zoomHint(zoom) : msg}</p>{/if}
	{#if km2 !== null}
		<p class="font-semibold" style="color:{km2 > MAX_AREA ? '#c8102e' : 'var(--text-dark)'};">
			{km2.toFixed(0)} km²{km2 > MAX_AREA ? ` – zu groß (höchstens ${MAX_AREA})` : ''}
		</p>
	{/if}
	<div class="flex gap-2">
		<button
			class="flex-1 rounded-lg px-3 py-1.5 font-semibold text-white disabled:opacity-45"
			style="background:var(--blue-dark);"
			disabled={tooFar || !grid}
			onclick={start}>{km2 !== null ? 'Neu aufziehen' : 'Rechteck aufziehen'}</button
		>
		<button
			class="rounded-lg px-3 py-1.5 font-semibold text-white disabled:opacity-45"
			style="background:#16a34a;"
			title="Gebiet übernehmen und Flächenlabor öffnen"
			aria-label="Gebiet übernehmen und Flächenlabor öffnen"
			disabled={!draft || km2 === null || km2 > MAX_AREA}
			onclick={confirm}>✓</button
		>
		<button class="rounded-lg px-3 py-1.5 border border-slate-200 hover:bg-slate-50" style="color:#334155;" onclick={close}>Abbrechen</button>
	</div>
</div>
{/if}
