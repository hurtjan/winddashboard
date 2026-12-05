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
	import type { ExistingSel, ImpactAt, ImpactKind, ImpactStats, NoiseSettings, ShadowSettings, Turbine } from '../wind/types';
	import { hideImpact, showImpact } from './impactLayer';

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
		children?: Snippet;
	} = $props();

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
	const num = $derived(new Map(turbines.map((t, i) => [t.id, i + 1])));
	const unitOf = (k: ImpactKind) => (k === 'laerm' ? 'dB' : 'h');
	const fmt = (v: number, d = 1) => v.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });

	async function run() {
		const my = ++seq;
		if (!own.length) {
			hideImpact(map);
			stats = null;
			busy = false;
			return;
		}
		busy = true;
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
			const min = kind === 'schatten' ? 0 : r.at.anzeige === 'zuwachs' ? 0.05 : 20;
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
	/** Tooltip im Fenster halten, am Finger über dem Finger */
	const place = (x: number, y: number) => {
		const w = typeof window === 'undefined' ? 390 : window.innerWidth;
		const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
		return { left: touch ? Math.max(Math.min(150, w / 2), Math.min(w - Math.min(150, w / 2), x)) : Math.max(6, Math.min(w - 6, x + 14)), top: touch ? Math.max(6, y - 24) : y + 14, flip: touch };
	};

	onMount(() => {
		map.on('mousemove', hover);
		map.on('click', hover);
		map.on('mouseout', out);
		map.on('impacttap' as never, tap as never);
		map.on('movestart', clear);
	});
	onDestroy(() => {
		alive = false;
		if (timer) clearTimeout(timer);
		map.off('mousemove', hover);
		map.off('click', hover);
		map.off('mouseout', out);
		map.off('impacttap' as never, tap as never);
		map.off('movestart', clear);
		hideImpact(map);
	});
</script>

{@render children?.()}

<div class="status small muted">
	{#if !own.length}
		Noch keine Windräder gesetzt.
	{:else if busy}
		<span class="spin" aria-hidden="true"></span> {refining ? 'Grob (50 m) gezeigt, verfeinere auf 25 m' : `Rechne für ${own.length} ${own.length === 1 ? 'Windrad' : 'Windräder'}`} …
	{:else if error}
		<span class="warn">Fehler: {error}</span>
	{:else if stats}
		{own.length} {own.length === 1 ? 'Windrad' : 'Windräder'}{stats.exN ? ` + ${stats.exN} Bestand` : ''} · Raster {stats.cs} m · {fmt(stats.ms / 1000, 2)} s · höchstens {fmt(stats.max, kind === 'laerm' ? 1 : 0)} {unit}
	{/if}
</div>
{#if stats?.note}<p class="small warn">{stats.note}</p>{/if}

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

{#if tipMsg}
	{@const q = place(tipX, tipY)}
	<div class="tip" class:flip={q.flip} style:left="{q.left}px" style:top="{q.top}px">{tipMsg}</div>
{/if}
{#if tip}
	{@const q = place(tip.x, tip.y)}
	<div class="tip" class:flip={q.flip} style:left="{q.left}px" style:top="{q.top}px">
		{#if tip.at.kind === 'laerm' && tip.at.anzeige === 'zuwachs'}
			<b>+{fmt(tip.at.value ?? 0)} dB</b> durch eigene · gesamt {fmt(tip.at.total ?? 0)} dB(A)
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
		z-index: 50;
		pointer-events: none;
		background: rgba(20, 20, 20, 0.88);
		color: #fff;
		font-size: 11px;
		padding: 3px 7px;
		border-radius: 3px;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.tip.flip {
		transform: translate(-50%, -100%);
		font-size: 12px;
		padding: 4px 8px;
		line-height: 1.3;
		white-space: normal;
		max-width: min(300px, calc(100vw - 12px));
	}
	.part {
		opacity: 0.85;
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
