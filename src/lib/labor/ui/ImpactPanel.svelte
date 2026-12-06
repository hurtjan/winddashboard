<script lang="ts">
	/**
	 * Gemeinsamer Teil der Reiter „Lärm“ und „Schatten“: rechnet im Worker,
	 * sobald der Reiter offen ist und wenn sich Anlagen oder Einstellungen
	 * ändern (entprellt), zeigt Farbfeld + Isolinien auf der Karte und den Wert
	 * unter der Maus. Beim Schließen des Reiters verschwindet die Ebene.
	 */
	import { onDestroy, onMount, untrack, type Snippet } from 'svelte';
	import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl';
	import { toLambert } from '../core/grid';
	import type { LaborClient } from '../worker/client';
	import type { ExistingSel, ImpactAt, ImpactKind, ImpactStats, NoiseSettings, ShadowSettings, Turbine, RxAnsicht } from '../wind/types';
	import { hideImpact, showImpact } from './impactLayer';
	import { hideRx, hideRxLabels, showRx, showRxLabels, type RxOutlines } from './rxLayer';
	import { hideRoads, showRoads } from './roadLayer';

	let {
		kind,
		map,
		client,
		turbines,
		noise,
		shadow,
		existing,
		paused = false,
		classes,
		unit,
		stats = $bindable(null),
		rxView = 'feld',
		rxOutline = true,
		onRx,
		children
	}: {
		kind: ImpactKind;
		map: MlMap;
		client: LaborClient;
		turbines: Turbine[];
		noise: NoiseSettings;
		shadow: ShadowSettings;
		/** geltende Bestandsanlagen (wie bei Abstand und Nachlauf) */
		existing: ExistingSel;
		/** z. B. während der Optimierung: nicht rechnen */
		paused?: boolean;
		/** Legende: Farbe und Beschriftung je Klasse */
		classes: { color: string; label: string }[];
		unit: string;
		/** letzte Kennzahlen (für die Bedienung im Reiter) */
		stats?: ImpactStats | null;
		/** Feld überall oder nur auf Siedlung/Häusern im Grünen */
		rxView?: RxAnsicht;
		/** Umrisse von Siedlung/HiG zeigen */
		rxOutline?: boolean;
		onRx?: (p: { ansicht?: RxAnsicht; umrisse?: boolean }) => void;
		children?: Snippet;
	} = $props();

	// --- Siedlung und Häuser im Grünen ---------------------------------------
	let rxO = $state<RxOutlines | null>(null);
	const QUELLE = { siedlung: 'Siedlung', hig: 'Haus im Grünen' } as const;
	async function loadRx() {
		try {
			const r = await client.request({ type: 'rx-outlines' }, 'rx-outlines');
			if (alive) rxO = { siedlung: r.siedlung, hig: r.hig };
		} catch {
			rxO = { siedlung: [], hig: [] };
		}
	}
	$effect(() => {
		if (!rxO) return;
		if (rxOutline && (rxO.siedlung.length || rxO.hig.length)) showRx(map, rxO);
		else hideRx(map);
	});
	// Beschriftung der Umrisse mit der Klasse ihres höchsten Werts (mit den Umrissen an/aus)
	$effect(() => {
		const labels = stats?.rx?.labels;
		if (rxOutline && fieldOn && labels?.length) showRxLabels(map, labels);
		else hideRxLabels(map);
	});
	/** Straßen über dem Feld (Schalter im Reiter, Vorgabe an) */
	let roads = $state(true);
	let fieldOn = $state(false);
	$effect(() => {
		if (roads && fieldOn) showRoads(map);
		else hideRoads(map);
	});
	function zoomTo(b: [[number, number], [number, number]]) {
		map.fitBounds(b, { padding: 90, maxZoom: 15, duration: 600 });
	}
	const ha = (km2: number) => fmt(km2 * 100, km2 * 100 < 10 ? 1 : 0);

	let busy = $state(false);
	/** Schatten: grobes Ergebnis steht, 25 m wird nachgerechnet */
	let refining = $state(false);
	let lastFineMs = 0;
	let coarseMs = 0;
	const coarsePointer = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
	let error = $state('');
	let tip = $state<{ x: number; y: number; at: ImpactAt } | null>(null);
	let alive = true;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let seq = 0;

	const own = $derived(turbines.filter((t) => !t.existing));
	/** Hintergrund (ohne Windräder) braucht keine eigenen Anlagen */
	const bgOnly = $derived(kind === 'laerm' && noise.anzeige === 'hintergrund');
	/** Zwischenstand aus dem Worker (z. B. Hintergrundkarte wird geladen) */
	let busyText = $state('');
	const num = $derived(new Map(turbines.map((t, i) => [t.id, i + 1])));
	const unitOf = (k: ImpactKind) => (k === 'laerm' ? 'dB' : 'h');
	const fmt = (v: number, d = 1) => v.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });

	async function run() {
		const my = ++seq;
		if (!own.length && !bgOnly) {
			hideImpact(map);
			fieldOn = false;
			stats = null;
			busy = false;
			return;
		}
		busy = true;
		busyText = '';
		refining = false;
		error = '';
		try {
			// Schatten ist teuer: erst grob (50 m) zeigen, dann 25 m nachreichen. Nur wenn die letzte
			// Rechnung lang war (> 1,5 s) oder auf dem Handy noch keine bekannt ist.
			const slow = lastFineMs > 0 ? lastFineMs > 1500 : coarsePointer();
			let coarse = kind === 'schatten' && slow;
			for (;;) {
				const r = await client.request(
					{
						type: 'impact-field',
						kind,
						turbines: $state.snapshot(own) as Turbine[],
						noise: $state.snapshot(noise) as NoiseSettings,
						shadow: $state.snapshot(shadow) as ShadowSettings,
						existing: $state.snapshot(existing) as ExistingSel,
						coarse
					},
					'impact-field'
				);
				if (!alive || my !== seq || !r.field) return;
				await showImpact(map, r.field);
				fieldOn = true;
				if (roads) showRoads(map); // Reihenfolge nach neuen Ebenen auffrischen
				if (!alive || my !== seq) {
					if (!alive) hideImpact(map);
					return;
				}
				stats = r.field.stats;
				tip = null;
				if (kind === 'schatten' && r.field.stats.cs === 25) lastFineMs = Math.max(r.field.stats.ms, 1) + (coarse ? coarseMs : 0);
				if (!coarse || r.field.stats.cs === 25) break;
				coarseMs = r.field.stats.ms;
				refining = true;
				coarse = false;
				await new Promise((res) => setTimeout(res, 30)); // Seite zeichnen lassen
			}
		} catch (e) {
			if (my === seq) error = String((e as Error).message ?? e).split('\n')[0];
		} finally {
			if (my === seq) busy = refining = false;
		}
	}

	// Neu rechnen bei Änderungen an Anlagen oder Einstellungen (entprellt 150 ms)
	$effect(() => {
		const key = JSON.stringify([own.map((t) => [Math.round(t.x), Math.round(t.y)]), noise, shadow, existing]);
		if (paused) return;
		void key;
		if (timer) clearTimeout(timer);
		timer = setTimeout(run, untrack(() => stats) ? 150 : 0);
	});

	let hoverBusy = false;
	let hoverNext: MapMouseEvent | null = null;
	async function hover(e: MapMouseEvent) {
		if (!stats) return;
		if (hoverBusy) {
			hoverNext = e;
			return;
		}
		hoverBusy = true;
		try {
			const [x, y] = toLambert(e.lngLat.lng, e.lngLat.lat);
			const r = await client.request({ type: 'impact-at', kind, x, y }, 'impact-at');
			const oe = e.originalEvent as MouseEvent;
			const min = kind === 'schatten' ? 0 : r.at.anzeige === 'zuwachs' ? 0.05 : r.at.anzeige === 'zusatz' || r.at.anzeige === 'hintergrund' ? -1 : 20;
			tip = alive && r.at.value != null && r.at.value > min ? { x: oe.clientX, y: oe.clientY, at: r.at } : null;
			if (!tip && touchTap) tipMsg = 'Hier kein Wert (unter der Schwelle)';
		} finally {
			hoverBusy = false;
		}
		const nx = hoverNext;
		hoverNext = null;
		if (nx) hover(nx);
	}
	const out = () => (tip = null);
	let touchTap = false;
	let tipMsg = $state('');
	/** Finger: Antippen zeigt den Wert (WindStage feuert 'impacttap'), bleibt bis zum nächsten Tippen oder Verschieben */
	async function tap(e: MapMouseEvent) {
		touchTap = true;
		tipMsg = '';
		await hover(e);
		touchTap = false;
		if (tipMsg) {
			const oe = e.originalEvent as MouseEvent;
			tipX = oe.clientX;
			tipY = oe.clientY;
		}
	}
	let tipX = 0;
	let tipY = 0;
	const clear = () => ((tip = null), (tipMsg = ''));
	const isTouch = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
	/**
	 * Tooltip an <body> hängen (sonst liegt er im Stapel des Seitenpanels bzw. Sheets
	 * unter der Karte) und ganz im Fenster halten: an der Maus rechts unterhalb (am
	 * Rand gespiegelt), am Finger darüber (oben am Rand darunter).
	 */
	function tipAt(node: HTMLElement, p: { x: number; y: number; key?: unknown }) {
		document.body.appendChild(node);
		const upd = (q: { x: number; y: number }) => {
			const W = window.innerWidth, H = window.innerHeight;
			const r = node.getBoundingClientRect();
			let left: number, top: number;
			if (isTouch()) {
				left = q.x - r.width / 2;
				top = q.y - 28 - r.height;
				if (top < 6) top = q.y + 28;
			} else {
				left = q.x + 14;
				if (left + r.width > W - 6) left = q.x - 14 - r.width;
				top = q.y + 14;
				if (top + r.height > H - 6) top = q.y - 14 - r.height;
			}
			node.style.left = `${Math.max(6, Math.min(W - r.width - 6, left))}px`;
			node.style.top = `${Math.max(6, Math.min(H - r.height - 6, top))}px`;
		};
		upd(p);
		return { update: upd, destroy: () => node.remove() };
	}

	onMount(() => {
		loadRx();
		offStatus = client.on((m) => {
			if (m.type === 'impact-status' && busy) busyText = m.text;
		});
		map.on('mousemove', hover);
		map.on('click', hover);
		map.on('mouseout', out);
		map.on('impacttap' as never, tap as never);
		map.on('movestart', clear);
	});
	let offStatus: (() => void) | null = null;
	onDestroy(() => {
		alive = false;
		offStatus?.();
		if (timer) clearTimeout(timer);
		map.off('mousemove', hover);
		map.off('click', hover);
		map.off('mouseout', out);
		map.off('impacttap' as never, tap as never);
		map.off('movestart', clear);
		hideImpact(map);
		hideRx(map);
		hideRxLabels(map);
		hideRoads(map);
	});
</script>

{@render children?.()}

<div class="status small muted">
	{#if !own.length && !bgOnly}
		Noch keine Windräder gesetzt.
	{:else if busy}
		<span class="spin" aria-hidden="true"></span> {busyText ? busyText : refining ? 'Grob (50 m) gezeigt, verfeinere auf 25 m' : own.length ? `Rechne für ${own.length} ${own.length === 1 ? 'Windrad' : 'Windräder'}` : 'Rechne'} …
	{:else if error}
		<span class="warn">Fehler: {error}</span>
	{:else if stats}
		{own.length ? `${own.length} ${own.length === 1 ? 'Windrad' : 'Windräder'}` : 'ohne eigene Windräder'}{stats.exN ? ` + ${stats.exN} Bestand` : ''} · Raster {stats.cs} m · {fmt(stats.ms / 1000, 2)} s · {kind === 'laerm' && stats.anzeige === 'hintergrund' ? 'Hintergrund höchstens' : kind === 'laerm' && stats.anzeige === 'zusatz' ? 'Zusatz höchstens +' : 'höchstens'} {fmt(stats.max, kind === 'laerm' ? 1 : 0)} {kind === 'laerm' && stats.anzeige === 'hintergrund' ? 'dB(A)' : unit}
	{/if}
</div>
{#if stats?.note}<p class="small warn">{stats.note}</p>{/if}

<label class="chk"><input type="checkbox" bind:checked={roads} /> Straßen zeigen (Autobahn, Haupt-/Landesstraßen)</label>
<div class="legend">
	{#each classes as c (c.label)}
		<span class="cls"><i style:background={c.color}></i>{c.label}</span>
	{/each}
</div>
{#if stats}
	<table class="kv">
		<tbody>
			{#each stats.areaKm2 as a (a.level)}
				<tr><td>Fläche ab {a.level} {unit}</td><td>{fmt(a.km2, 2)} km²</td></tr>
			{/each}
		</tbody>
	</table>
{/if}

{#if stats?.rx || (rxO && (rxO.siedlung.length || rxO.hig.length))}
	<div class="rx">
		<div class="rxh">Siedlung und Häuser im Grünen</div>
		<label class="chk"><input type="checkbox" checked={rxOutline} onchange={(e) => onRx?.({ umrisse: (e.currentTarget as HTMLInputElement).checked })} /> Umrisse zeigen</label>
		<div class="seg" role="radiogroup" aria-label="Ansicht">
			<button role="radio" aria-checked={rxView !== 'quellen'} class:on={rxView !== 'quellen'} onclick={() => onRx?.({ ansicht: 'feld' })}>ganzes Feld</button>
			<button role="radio" aria-checked={rxView === 'quellen'} class:on={rxView === 'quellen'} onclick={() => onRx?.({ ansicht: 'quellen' })}>nur Siedlung/HiG</button>
		</div>
		{#if stats?.rx}
			{@const rx = stats.rx}
			<table class="kv rxt">
				<thead><tr><th></th><th>Siedlung</th><th>HiG-Cluster</th></tr></thead>
				<tbody>
					{#each rx.rows as r (r.label)}
						<tr><td>{r.label}</td><td>{ha(r.siedlungKm2)} ha</td><td>{r.higN}</td></tr>
					{/each}
					<tr class="muted"><td>im Gebiet + 2 km</td><td>{ha(rx.siedlungKm2)} ha</td><td>{rx.higN}</td></tr>
				</tbody>
			</table>
			{#if rx.top.length}
				<div class="rxh2">Am stärksten betroffen (höchster Wert je Fläche)</div>
				<ol class="top">
					{#each rx.top as t, i (i)}
						<li>
							<button onclick={() => zoomTo(t.bbox)} title="hinzoomen">
								<span class="k" class:hig={t.kind === 'hig'}></span>
								<span class="n">{QUELLE[t.kind]}{t.kind === 'siedlung' ? ` · ${fmt(t.ha, t.ha < 10 ? 1 : 0)} ha` : ''}</span>
								<b>{fmt(t.max, kind === 'laerm' ? 1 : 0)} {rx.unit}</b>
							</button>
						</li>
					{/each}
				</ol>
			{:else}
				<p class="small muted">Keine Siedlung und kein Haus im Grünen im Feld.</p>
			{/if}
		{/if}
	</div>
{/if}

{#if tipMsg}
	<div class="tip" class:touch={isTouch()} role="status" use:tipAt={{ x: tipX, y: tipY, key: tipMsg }}>{tipMsg}</div>
{/if}
{#if tip}
	<div class="tip" class:touch={isTouch()} role="status" use:tipAt={{ x: tip.x, y: tip.y, key: tip.at }}>
		{#if tip.at.quelle}<div class="q">{QUELLE[tip.at.quelle]}</div>{/if}
		{#if tip.at.kind === 'laerm' && tip.at.anzeige === 'zuwachs'}
			<b>+{fmt(tip.at.value ?? 0)} dB</b> durch eigene · gesamt {fmt(tip.at.total ?? 0)} dB(A)
		{:else if tip.at.kind === 'laerm' && tip.at.anzeige === 'hintergrund'}
			Hintergrund <b>{fmt(tip.at.bg ?? 0)} dB(A)</b>{#if own.length} · Windräder {tip.at.wea != null ? fmt(tip.at.wea) : '–'} dB · +{fmt(tip.at.delta ?? 0)} dB{/if}
		{:else if tip.at.kind === 'laerm' && tip.at.anzeige === 'zusatz'}
			Windräder <b>{tip.at.wea != null ? fmt(tip.at.wea) : '–'} dB</b> · Hintergrund <b>{fmt(tip.at.bg ?? 0)} dB</b> · <b>+{fmt(tip.at.delta ?? 0)} dB</b>
		{:else if tip.at.kind === 'laerm'}
			<b>{fmt(tip.at.value ?? 0)} dB(A)</b>{tip.at.exN ? ' gesamt' : ''}
		{:else}
			<b>{fmt(tip.at.value ?? 0)} h/Jahr</b>{tip.at.exN ? ' gesamt' : ''} · max. {fmt(tip.at.value2 ?? 0, 0)} min/Tag
		{/if}
		{#if tip.at.exN}
			<div class="part">
				eigene {tip.at.own != null && tip.at.own > 0 ? fmt(tip.at.own) : '–'} {unitOf(tip.at.kind)} · Bestand ({tip.at.exN}) {tip.at.ex != null && tip.at.ex > 0
					? fmt(tip.at.ex)
					: '–'} {unitOf(tip.at.kind)}
			</div>
		{/if}
		{#each tip.at.parts.slice(0, 5) as p (p.id)}
			<div class="part">#{num.get(p.id) ?? '?'} {fmt(p.v, tip.at.kind === 'laerm' ? 1 : 1)} {tip.at.kind === 'laerm' ? 'dB' : 'h'}</div>
		{/each}
		{#if tip.at.parts.length > 5}<div class="part">… {tip.at.parts.length - 5} weitere</div>{/if}
	</div>
{/if}

<style>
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
	.status {
		min-height: 1.1rem;
		margin: 0.45rem 0 0.35rem;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.6rem;
		font-size: 0.72rem;
		color: #4b5563;
		margin: 0.2rem 0 0.35rem;
	}
	.cls {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
	}
	.cls i {
		width: 12px;
		height: 12px;
		border-radius: 2px;
		border: 1px solid rgba(0, 0, 0, 0.12);
	}
	.kv {
		font-size: 0.78rem;
		width: 100%;
	}
	.kv td:last-child {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.tip {
		position: fixed;
		left: -9999px;
		top: 0;
		z-index: 1000;
		pointer-events: none;
		background: rgba(17, 24, 39, 0.94);
		color: #fff;
		font-size: 12px;
		line-height: 1.35;
		padding: 4px 8px;
		border-radius: 4px;
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.tip.touch {
		font-size: 13px;
		padding: 5px 9px;
		white-space: normal;
		max-width: min(300px, calc(100vw - 12px));
	}
	.part {
		opacity: 0.85;
	}
	.q {
		font-weight: 600;
		color: #e5e7eb;
	}
	.rx {
		margin-top: 0.6rem;
		padding-top: 0.45rem;
		border-top: 1px solid #eceef3;
	}
	.rxh {
		font-size: 0.78rem;
		font-weight: 600;
		color: #374151;
		margin-bottom: 0.25rem;
	}
	.rxh2 {
		font-size: 0.72rem;
		color: #5b6070;
		margin: 0.45rem 0 0.15rem;
	}
	.chk {
		display: flex;
		gap: 0.35rem;
		font-size: 0.78rem;
		margin-bottom: 0.3rem;
	}
	.seg {
		display: flex;
		gap: 0.25rem;
		margin-bottom: 0.35rem;
	}
	.seg button {
		border: 1px solid #c5c9d6;
		background: #fff;
		border-radius: 5px;
		padding: 0.2rem 0.45rem;
		cursor: pointer;
		font-size: 0.76rem;
	}
	.seg button.on {
		background: var(--blue-dark, #1e3689);
		color: #fff;
	}
	.rxt th {
		font-weight: 500;
		color: #6b7080;
		text-align: right;
		font-size: 0.7rem;
	}
	.rxt td:nth-child(2) {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.rxt tr.muted td {
		color: #9aa0ad;
	}
	.top {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.top button {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 0.35rem;
		border: 0;
		background: none;
		padding: 0.18rem 0.1rem;
		font-size: 0.76rem;
		cursor: pointer;
		text-align: left;
		color: #1f2937;
		border-radius: 4px;
	}
	.top button:hover {
		background: #f1f3f8;
	}
	.top .n {
		flex: 1;
	}
	.top b {
		font-variant-numeric: tabular-nums;
	}
	.top .k {
		width: 10px;
		height: 10px;
		border: 1.3px solid #374151;
		background: rgba(55, 65, 81, 0.12);
		border-radius: 2px;
	}
	.top .k.hig {
		background: #111827;
	}
	:global(.labor.touch) .top button,
	:global(.labor.touch) .seg button {
		min-height: 36px;
	}
	.spin {
		display: inline-block;
		width: 9px;
		height: 9px;
		border: 2px solid #c5c9d6;
		border-top-color: #1e3689;
		border-radius: 50%;
		animation: sp 0.8s linear infinite;
		vertical-align: -1px;
	}
	@keyframes sp {
		to {
			transform: rotate(360deg);
		}
	}
</style>
