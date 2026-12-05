<script lang="ts">
	/** Reiter „Lärm“: Pegel der eigenen Windräder je Zelle (Modellrechnung). */
	import type { Map as MlMap } from 'maplibre-gl';
	import type { LaborClient } from '../worker/client';
	import { DEFAULT_NOISE, DEFAULT_SHADOW, type NoiseSettings, type Turbine } from '../wind/types';
	import { LWA_V172, lwaAt, NOISE_ALPHA } from '../wind/impact/noise';
	import ImpactPanel from './ImpactPanel.svelte';

	let {
		map,
		client,
		turbines,
		noise,
		onChange,
		paused = false
	}: {
		map: MlMap;
		client: LaborClient;
		turbines: Turbine[];
		noise: NoiseSettings | undefined;
		onChange: (n: NoiseSettings) => void;
		paused?: boolean;
	} = $props();

	const s = $derived(noise ?? DEFAULT_NOISE);
	const set = (p: Partial<NoiseSettings>) => onChange({ ...s, ...p });
	const lw = $derived(lwaAt(s.ws) + (s.zuschlag ? 2 : 0));
	const fmt = (v: number, d = 1) => v.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
	const css = (c: number[]) => `rgba(${c[0]},${c[1]},${c[2]},${(c[3] / 255).toFixed(2)})`;
	const CLASSES = [
		{ color: css([255, 255, 178, 120]), label: '30–35' },
		{ color: css([254, 204, 92, 150]), label: '35–40' },
		{ color: css([253, 141, 60, 165]), label: '40–45' },
		{ color: css([240, 59, 32, 175]), label: '45–50' },
		{ color: css([189, 0, 38, 185]), label: '≥ 50 dB(A)' }
	];
</script>

<section>
	<h3>Lärm</h3>
	<ImpactPanel kind="laerm" {map} {client} {turbines} noise={s} shadow={DEFAULT_SHADOW} {paused} classes={CLASSES} unit="dB">
		<label class="row">
			Wind in Nabenhöhe
			<select value={s.ws} onchange={(e) => set({ ws: +(e.currentTarget as HTMLSelectElement).value })}>
				{#each LWA_V172.slice(1) as [ws, l] (ws)}
					<option value={ws}>{ws === 10 ? '≥ 10' : ws} m/s · {fmt(l)} dB</option>
				{/each}
			</select>
		</label>
		<label class="chk"><input type="checkbox" checked={s.zuschlag} onchange={(e) => set({ zuschlag: (e.currentTarget as HTMLInputElement).checked })} /> Sicherheitszuschlag +2 dB</label>
		<label class="chk"><input type="checkbox" checked={s.gelaende} onchange={(e) => set({ gelaende: (e.currentTarget as HTMLInputElement).checked })} /> Geländeabschirmung</label>
		<label class="row">
			Anzeige
			<select value={s.anzeige} onchange={(e) => set({ anzeige: (e.currentTarget as HTMLSelectElement).value as NoiseSettings['anzeige'] })}>
				<option value="pegel">Pegel der Windräder</option>
				<option value="zusatz" disabled>Zusatz zum Hintergrund (Daten fehlen noch)</option>
			</select>
		</label>
	</ImpactPanel>
	<p class="small muted">
		Schallleistung {fmt(lw)} dB(A) je Anlage (V172, Mode PO7200{s.zuschlag ? ', +2 dB' : ''}). Pegel 4 m über Grund, Nabe 150 m über dem Fuß; Ausbreitung
		L = L<sub>WA</sub> − 20·lg d − 11 − {fmt(NOISE_ALPHA * 1000, 0)} dB/km·d{s.gelaende ? ' − Abschirmung durch Gelände' : ', ohne Abschirmung'}, energetisch summiert. Isolinien 35/40/45 dB(A).
	</p>
	<p class="small muted">
		Modellrechnung, kein Gutachten. Nur die eigenen Windräder, ohne Bestand und Hintergrund. Wirkt (noch) nicht auf die Platzierung.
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
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.4rem;
		margin: 0.2rem 0 0.4rem;
		font-size: 0.8rem;
	}
	.row select {
		max-width: 62%;
		font-size: 0.78rem;
	}
	.chk {
		display: flex;
		gap: 0.35rem;
		font-size: 0.8rem;
		margin-bottom: 0.3rem;
	}
</style>
