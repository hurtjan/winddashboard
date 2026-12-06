<script lang="ts">
	import type { ComputeResult } from '../core/model';
	import type { LaborState } from '../state.svelte';
	import { DIFF_GAINED, DIFF_LOST, swatch } from './palette';
	import type { ZoneInfo } from '../wind/types';
	import { zoneText } from './zoneText';

	let {
		st,
		result,
		loadMs,
		picking,
		onWind,
		onOk,
		onCancel,
		zone = null
	}: {
		st: LaborState;
		result: ComputeResult;
		loadMs: number;
		/** Auswahlschritt fürs Windradlabor aktiv */
		picking: boolean;
		onWind: () => void;
		onOk: () => void;
		onCancel: () => void;
		/** Anteil der Auswahl in gewidmeten Zonen (für den Schalter) */
		zone?: ZoneInfo | null;
	} = $props();
	const zt = $derived(zone ? zoneText(zone) : null);

	const fmt = (v: number, d = 1) => v.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
	const delta = $derived(result.restKm2 - result.refKm2);
	const selHa = $derived(result.areas.filter((a) => st.selected.includes(a.id)).reduce((s, a) => s + a.ha, 0));
	const t = $derived(result.timings);
	let showTimes = $state(false);
</script>

<section>
	<h3>Bilanz</h3>
	<div class="big">{fmt(result.restKm2, 2)} km²</div>
	<div class="sub">
		Restfläche im Gebiet · Vorgabe {fmt(result.refKm2, 2)} km²
		<span class:pos={delta > 0.005} class:neg={delta < -0.005}>({delta >= 0 ? '+' : ''}{fmt(delta, 2)})</span>
	</div>
	<div class="sub">gewonnen {fmt(result.gainedKm2, 2)} · verloren {fmt(result.lostKm2, 2)} km²</div>
	<label class="chk">
		<input
			type="checkbox"
			checked={st.params.view === 'diff'}
			onchange={(e) => (st.params.view = (e.currentTarget as HTMLInputElement).checked ? 'diff' : 'analyse')}
		/>
		Unterschied zur Vorgabe zeigen
	</label>
	{#if st.params.view === 'diff'}
		<div class="legend">
			<span><i style="background:{swatch(DIFF_GAINED)}"></i>gewonnen</span>
			<span><i style="background:{swatch(DIFF_LOST)}"></i>verloren</span>
		</div>
	{/if}
</section>

<section class="go">
	{#if picking}
		<div class="pick">
			<h3>Flächen fürs Windradlabor</h3>
			<p>Klicke eine oder mehrere Restflächen auf der Karte an.</p>
			<p class="selinfo">
				{st.selected.length
					? `${st.selected.length} Fläche${st.selected.length > 1 ? 'n' : ''} · ${fmt(selHa, 0)} ha`
					: 'Noch keine Fläche gewählt'}
			</p>
			<label class="chk zon">
				<input type="checkbox" checked={!!st.wind.zonen} onchange={(e) => (st.wind.zonen = (e.currentTarget as HTMLInputElement).checked)} />
				Auf gewidmete Zonen zuschneiden
			</label>
			{#if st.wind.zonen && zt && st.selected.length}
				<p class="zinfo">{zt.cut}</p>
				{#if zt.hint}<p class="zinfo">{zt.hint}</p>{/if}
				{#if zt.warn}<p class="zwarn">{zt.warn}</p>{/if}
			{/if}
			<div class="btns">
				<button class="primary" disabled={!st.selected.length} onclick={onOk}>OK</button>
				<button class="sec" onclick={onCancel}>Abbrechen</button>
			</div>
		</div>
	{:else}
		<button class="primary" onclick={onWind}>→ Windradlabor</button>
	{/if}
	<button class="link" onclick={() => (showTimes = !showTimes)}>Rechenzeiten</button>
	{#if showTimes}
		<table>
			<tbody>
				<tr><td>Laden Ausschnitt</td><td>{fmt(loadMs, 0)} ms</td></tr>
				{#each Object.entries(t) as [k, v] (k)}<tr><td>{k}</td><td>{fmt(v, 0)} ms</td></tr>{/each}
			</tbody>
		</table>
	{/if}
</section>

<style>
	section {
		padding: 0.7rem 0.85rem;
		border-bottom: 1px solid #f1f5f9;
		font-size: 12px;
	}
	h3 {
		margin: 0 0 0.4rem;
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--blue-sky-ink, #0075a8);
	}
	.big {
		font-size: 1.5rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.sub {
		font-size: 0.78rem;
		color: #5b6070;
	}
	.pos {
		color: #0a8a3a;
		font-weight: 600;
	}
	.neg {
		color: #c8102e;
		font-weight: 600;
	}
	.chk {
		display: flex;
		gap: 0.35rem;
		margin-top: 0.5rem;
	}
	.legend {
		display: grid;
		gap: 0.2rem;
		font-size: 11px;
		color: #4b5563;
		margin-top: 0.5rem;
	}
	.legend span {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.legend i {
		width: 12px;
		height: 12px;
		border-radius: 3px;
		border: 1px solid rgba(0, 0, 0, 0.1);
		flex-shrink: 0;
	}
	.pick {
		display: grid;
		gap: 0.35rem;
		padding: 0.6rem 0.7rem;
		border: 1px solid #bfdbfe;
		background: #eff6ff;
		border-radius: 12px;
	}
	.pick p {
		margin: 0;
		font-size: 12px;
		color: #4b5563;
	}
	.zon {
		font-size: 12px;
		margin-top: 0.1rem;
	}
	.pick .zinfo {
		font-size: 11px;
	}
	.pick .zwarn {
		font-size: 11px;
		color: #b3261e;
	}
	.pick .selinfo {
		font-weight: 600;
		color: var(--text-dark, #1a1a2e);
	}
	.btns {
		display: flex;
		gap: 0.4rem;
	}
	.sec {
		border: 1px solid #e2e8f0;
		background: #fff;
		border-radius: 8px;
		padding: 0.3rem 0.7rem;
		cursor: pointer;
		font-size: 12px;
		color: #334155;
	}
	.go {
		display: grid;
		gap: 0.4rem;
	}
	.link {
		background: none;
		border: 0;
		color: var(--blue-sky-ink, #0075a8);
		cursor: pointer;
		font-size: 0.78rem;
		text-align: left;
		padding: 0;
	}
	table {
		font-size: 0.75rem;
	}
	td:last-child {
		text-align: right;
		padding-left: 1rem;
		font-variant-numeric: tabular-nums;
	}
</style>
