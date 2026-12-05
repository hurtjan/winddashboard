<script lang="ts">
	/** Reiter „Lärm“: Pegel der eigenen Windräder je Zelle (Modellrechnung). */
	import type { Map as MlMap } from 'maplibre-gl';
	import type { LaborClient } from '../worker/client';
	import { DEFAULT_NOISE, DEFAULT_SHADOW, type NoiseSettings, type Turbine, type ExistingSel } from '../wind/types';
	import { LWA_V172, lwaAt, RECEIVER_H } from '../wind/impact/noise';
	import { EXISTING, legend, NOISE_CLASSES } from '../wind/impact/field';
	import ImpactPanel from './ImpactPanel.svelte';

	let {
		map,
		client,
		turbines,
		noise,
		existing,
		onChange,
		paused = false
	}: {
		map: MlMap;
		client: LaborClient;
		turbines: Turbine[];
		existing: ExistingSel;
		noise: NoiseSettings | undefined;
		onChange: (n: NoiseSettings) => void;
		paused?: boolean;
	} = $props();

	const s = $derived(noise ?? DEFAULT_NOISE);
	const set = (p: Partial<NoiseSettings>) => onChange({ ...s, ...p });
	const lw = $derived(lwaAt(s.ws) + (s.zuschlag ? 2 : 0));
	const fmt = (v: number, d = 1) => v.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
	const CLASSES = legend(NOISE_CLASSES);
</script>

<section>
	<h3>Lärm</h3>
	<ImpactPanel kind="laerm" {map} {client} {turbines} {existing} noise={s} shadow={DEFAULT_SHADOW} {paused} classes={CLASSES} unit="dB">
		<label class="row">
			Wind in Nabenhöhe
			<select value={s.ws} onchange={(e) => set({ ws: +(e.currentTarget as HTMLSelectElement).value })}>
				{#each LWA_V172.slice(1) as [ws, l] (ws)}
					<option value={ws}>{ws === 10 ? '≥ 10' : ws} m/s · {fmt(l)} dB</option>
				{/each}
			</select>
		</label>
		<label class="chk"><input type="checkbox" checked={s.zuschlag} onchange={(e) => set({ zuschlag: (e.currentTarget as HTMLInputElement).checked })} /> Sicherheitszuschlag +2 dB</label>
		<label class="chk"
			><input type="checkbox" checked={s.bestand !== false} disabled={existing.mode === 'keine'} onchange={(e) => set({ bestand: (e.currentTarget as HTMLInputElement).checked })} />
			Bestand einrechnen{existing.mode === 'keine' ? ' (Bestand ist abgeschaltet)' : ''}</label
		>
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
		Rechnung wie in Schallprognosen nach dem Interimsverfahren (DIN ISO 9613-2 in Oktaven 63 Hz – 4 kHz, Bodendämpfung A<sub>gr</sub> = −3 dB, Luftdämpfung
		bei 10 °C / 70 %, C<sub>met</sub> = 0{s.gelaende ? ', Abschirmung durch Gelände' : ', ohne Abschirmung'}); Oktavspektrum: LAI-Referenzspektrum.
		Schallleistung {fmt(lw)} dB(A) je Anlage (V172, Mode PO7200{s.zuschlag ? ', +2 dB' : ''}), Nabe 150 m; Pegel {RECEIVER_H} m über Grund. Isolinien
		35/40/45 dB(A).
	</p>
	{#if s.bestand !== false && existing.mode !== 'keine'}
		<p class="small muted">
			Bestand (grau auf der Karte, ohne die rot umrandeten ignorierten): Typ unbekannt, angenommen {fmt(EXISTING.lwa)} dB(A), Nabe {EXISTING.hubM} m.
		</p>
	{/if}
	<p class="small muted">
		Modellrechnung, kein Gutachten. Ohne Hintergrund. Wirkt (noch) nicht auf die Platzierung.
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
