<script lang="ts">
	/** Reiter „Schatten“: astronomisch möglicher Schattenwurf je Zelle (Worst Case). */
	import type { Map as MlMap } from 'maplibre-gl';
	import type { LaborClient } from '../worker/client';
	import { DEFAULT_NOISE, DEFAULT_SHADOW, type ImpactStats, type ShadowSettings, type Turbine, type ExistingSel } from '../wind/types';
	import ImpactPanel from './ImpactPanel.svelte';
	import { EXISTING, legend, SHADOW_CLASSES_H, SHADOW_CLASSES_MIN } from '../wind/impact/field';

	let {
		map,
		client,
		turbines,
		shadow,
		existing,
		onChange,
		paused = false
	}: {
		map: MlMap;
		client: LaborClient;
		turbines: Turbine[];
		existing: ExistingSel;
		shadow: ShadowSettings | undefined;
		onChange: (s: ShadowSettings) => void;
		paused?: boolean;
	} = $props();

	const s = $derived(shadow ?? DEFAULT_SHADOW);
	let stats = $state<ImpactStats | null>(null);
	const noEx = $derived(existing.mode === 'keine' || stats?.exAvail === 0);
	const exHint = $derived(existing.mode === 'keine' ? 'Bestand ist abgeschaltet' : stats?.exAvail === 0 ? 'kein Bestand bis 4 km' : '');
	const classes = $derived(legend(s.anzeige === 'stunden' ? SHADOW_CLASSES_H : SHADOW_CLASSES_MIN));
</script>

<section>
	<h3>Schatten</h3>
	<ImpactPanel kind="schatten" {map} {client} {turbines} {existing} noise={DEFAULT_NOISE} shadow={s} {paused} {classes} unit={s.anzeige === 'stunden' ? 'h' : 'min'} bind:stats rxView={s.ansicht ?? 'feld'} rxOutline={s.umrisse !== false} onRx={(p) => onChange({ ...s, ...p })}>
		<div class="btns">
			<button class:on={s.anzeige === 'stunden'} onclick={() => onChange({ ...s, anzeige: 'stunden' })}>Stunden im Jahr</button>
			<button class:on={s.anzeige === 'minTag'} onclick={() => onChange({ ...s, anzeige: 'minTag' })}>längster Tag (min)</button>
		</div>
		<label class="chk" class:off={noEx}
			><input type="checkbox" checked={!!s.bestand && !noEx} disabled={noEx} onchange={(e) => onChange({ ...s, bestand: (e.currentTarget as HTMLInputElement).checked })} />
			Bestand einrechnen{exHint ? ` (${exHint})` : ''}</label
		>
	</ImpactPanel>
	<p class="small muted">
		Astronomisch möglich (Worst Case): Sonne immer da, Rotor dreht immer und steht quer zur Sonne. Sonnenstand nach NOAA für die Gebietsmitte, ein Jahr
		in 5-min-Schritten ab 3° Sonnenhöhe; Empfänger 2 m über Grund, Rotor 172 m, Nabe 150 m, Reichweite 2 km. Gelände zwischen Empfänger und Rotor
		verdeckt die Sonne (Höhenmodell 100 m). Gleichzeitiger Schatten mehrerer Anlagen zählt einmal{s.bestand && existing.mode !== 'keine'
			? `; Bestand (Typ unbekannt) mit Rotor ${EXISTING.rotorM} m, Nabe ${EXISTING.hubM} m, nur dort gerechnet, wo auch die eigenen Windräder Schatten werfen können`
			: ''}. Isolinien {s.anzeige === 'stunden' ? '10/30/60 h, 30 h gestrichelt (Orientierungswert)' : '30 min, gestrichelt (Orientierungswert)'}.
	</p>
	<p class="small muted">
		Modellrechnung, kein Gutachten. Der wirkliche Schatten ist wegen Wolken, Windrichtung und Stillstand meist viel kürzer. Wirkt (noch) nicht auf die
		Platzierung.
	</p>
</section>

<style>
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
		font-size: 0.72rem;
		margin: 0.3rem 0;
	}
	.muted {
		color: #6b7080;
	}
	.chk {
		display: flex;
		gap: 0.35rem;
		font-size: 0.8rem;
		margin: 0.4rem 0 0.2rem;
	}
	.chk.off {
		color: #9aa0ad;
	}
	.btns {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.btns button {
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
</style>
