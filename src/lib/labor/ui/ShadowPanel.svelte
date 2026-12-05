<script lang="ts">
	/** Reiter „Schatten“: astronomisch möglicher Schattenwurf je Zelle (Worst Case). */
	import type { Map as MlMap } from 'maplibre-gl';
	import type { LaborClient } from '../worker/client';
	import { DEFAULT_NOISE, DEFAULT_SHADOW, type ShadowSettings, type Turbine } from '../wind/types';
	import ImpactPanel from './ImpactPanel.svelte';

	let {
		map,
		client,
		turbines,
		shadow,
		onChange,
		paused = false
	}: {
		map: MlMap;
		client: LaborClient;
		turbines: Turbine[];
		shadow: ShadowSettings | undefined;
		onChange: (s: ShadowSettings) => void;
		paused?: boolean;
	} = $props();

	const s = $derived(shadow ?? DEFAULT_SHADOW);
	const css = (c: number[]) => `rgba(${c[0]},${c[1]},${c[2]},${(c[3] / 255).toFixed(2)})`;
	const C = [
		[218, 218, 235, 120],
		[158, 154, 200, 150],
		[117, 107, 177, 170],
		[74, 20, 134, 185]
	].map(css);
	const classes = $derived(
		s.anzeige === 'stunden'
			? [
					{ color: C[0], label: 'bis 10' },
					{ color: C[1], label: '10–30' },
					{ color: C[2], label: '30–100' },
					{ color: C[3], label: '≥ 100 h/Jahr' }
				]
			: [
					{ color: C[0], label: 'bis 15' },
					{ color: C[1], label: '15–30' },
					{ color: C[2], label: '30–60' },
					{ color: C[3], label: '≥ 60 min/Tag' }
				]
	);
</script>

<section>
	<h3>Schatten</h3>
	<ImpactPanel kind="schatten" {map} {client} {turbines} noise={DEFAULT_NOISE} shadow={s} {paused} {classes} unit={s.anzeige === 'stunden' ? 'h' : 'min'}>
		<div class="btns">
			<button class:on={s.anzeige === 'stunden'} onclick={() => onChange({ anzeige: 'stunden' })}>Stunden im Jahr</button>
			<button class:on={s.anzeige === 'minTag'} onclick={() => onChange({ anzeige: 'minTag' })}>längster Tag (min)</button>
		</div>
	</ImpactPanel>
	<p class="small muted">
		Astronomisch möglich (Worst Case): Sonne immer da, Rotor dreht immer und steht quer zur Sonne. Sonnenstand nach NOAA für die Gebietsmitte, ein Jahr
		in 5-min-Schritten ab 3° Sonnenhöhe; Empfänger 2 m über Grund, Rotor 172 m, Nabe 150 m, Reichweite 2 km. Gleichzeitiger Schatten mehrerer
		Anlagen zählt einmal. Isolinien {s.anzeige === 'stunden' ? '10/30/100 h' : '30 min'}.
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
