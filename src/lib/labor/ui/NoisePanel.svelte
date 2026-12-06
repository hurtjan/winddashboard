<script lang="ts">
	/** Reiter „Lärm“: Pegel der eigenen Windräder je Zelle (Modellrechnung). */
	import type { Map as MlMap } from 'maplibre-gl';
	import type { LaborClient } from '../worker/client';
	import { DEFAULT_NOISE, DEFAULT_SHADOW, type ImpactStats, type NoiseSettings, type Turbine, type ExistingSel } from '../wind/types';
	import { LWA_V172, lwaAt, RECEIVER_H } from '../wind/impact/noise';
	import { BG_CLASSES, EX_NOISE_DMAX, EXISTING, GAIN_CLASSES, GAIN_MIN_TOTAL, legend, LOUD_CLASSES, NOISE_CLASSES } from '../wind/impact/field';
	import { BG_FILE, bgBandIndex, type BgMeta } from '../wind/impact/background';
	import { laborFile } from '../data';
	import { onMount } from 'svelte';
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
	const set = (p: Partial<NoiseSettings>) => {
		const n = { ...s, ...p };
		// Zuwachs gibt es nur mit Bestand
		if (!n.bestand && n.anzeige === 'zuwachs') n.anzeige = 'pegel';
		onChange(n);
	};
	let stats = $state<ImpactStats | null>(null);
	/** kein Bestand in Reichweite (erst nach der ersten Rechnung bekannt) */
	const noEx = $derived(existing.mode === 'keine' || stats?.exAvail === 0);
	const exHint = $derived(existing.mode === 'keine' ? 'Bestand ist abgeschaltet' : stats?.exAvail === 0 ? 'kein Bestand in Reichweite' : '');
	const gain = $derived(stats?.anzeige === 'zuwachs');
	const lw = $derived(lwaAt(s.ws));
	const fmt = (v: number, d = 1) => v.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
	const CLASSES = legend(NOISE_CLASSES);
	const GAIN = legend(GAIN_CLASSES);
	const BG = legend(BG_CLASSES);
	const LOUD = legend(LOUD_CLASSES);
	const shown = $derived(stats?.anzeige ?? s.anzeige);
	const classes = $derived(shown === 'zuwachs' ? GAIN : shown === 'zusatz' ? LOUD : shown === 'hintergrund' ? BG : CLASSES);

	/** Hintergrunddatei (nur die kleine JSON hier; das Raster liest der Worker per Range) */
	let bg = $state<BgMeta | null | undefined>(undefined);
	onMount(async () => {
		try {
			const r = await fetch(laborFile(`${BG_FILE}.json`));
			bg = r.ok ? ((await r.json()) as BgMeta) : null;
		} catch {
			bg = null;
		}
	});
	const bgOff = $derived(bg === null);
	const bgBand = $derived(bg ? bgBandIndex(s.ws, bg.windfaelle_m_s_nabe_150m) : 0);
	const bgWind = $derived(bg?.windfaelle_m_s_nabe_150m?.[bgBand]);
</script>

<section>
	<h3>Lärm</h3>
	<ImpactPanel kind="laerm" {map} {client} {turbines} {existing} noise={s} shadow={DEFAULT_SHADOW} {paused} {classes} unit="dB" bind:stats rxView={s.ansicht ?? 'feld'} rxOutline={s.umrisse !== false} onRx={(p) => set(p)}>
		<label class="row">
			Wind in Nabenhöhe
			<select value={s.ws} onchange={(e) => set({ ws: +(e.currentTarget as HTMLSelectElement).value })}>
				{#each LWA_V172.slice(1) as [ws, l] (ws)}
					<option value={ws}>{ws === 10 ? '≥ 10' : ws} m/s · {fmt(l)} dB</option>
				{/each}
			</select>
		</label>
		<label class="chk" class:off={noEx}
			><input type="checkbox" checked={!!s.bestand && !noEx} disabled={noEx} onchange={(e) => set({ bestand: (e.currentTarget as HTMLInputElement).checked })} />
			Bestand einrechnen{exHint ? ` (${exHint})` : ''}</label
		>
		<label class="chk"><input type="checkbox" checked={s.gelaende} onchange={(e) => set({ gelaende: (e.currentTarget as HTMLInputElement).checked })} /> Geländeabschirmung</label>
		<p class="small muted hint">Gutachten nach dem Interimsverfahren rechnen ohne Abschirmung – zum Vergleich abschalten.</p>
		<label class="row">
			Anzeige
			<select value={s.anzeige} onchange={(e) => set({ anzeige: (e.currentTarget as HTMLSelectElement).value as NoiseSettings['anzeige'] })}>
				<option value="pegel">Pegel der Windräder</option>
				<option value="zuwachs" disabled={!s.bestand || noEx}>Zuwachs durch eigene Windräder{noEx ? ` (${exHint})` : !s.bestand ? ' (nur mit Bestand)' : ''}</option>
				<option value="hintergrund" disabled={bgOff}>Hintergrund ohne Windräder (L95 nachts){bgOff ? ' – Daten fehlen' : ''}</option>
				<option value="zusatz" disabled={bgOff}>Wie viel lauter (Zusatz zum Hintergrund){bgOff ? ' – Daten fehlen' : ''}</option>
			</select>
		</label>
		{#if bgOff}
			<p class="small muted hint">Die Anzeigen „Hintergrund“ und „Wie viel lauter“ brauchen die Hintergrunddatei (hintergrund_l95.tif), die hier nicht verfügbar ist.</p>
		{/if}
		{#if !s.bestand || noEx}
			<p class="small muted hint">„Zuwachs durch eigene Windräder“ {noEx ? `geht hier nicht: ${exHint}.` : 'braucht „Bestand einrechnen“.'}</p>
		{/if}
	</ImpactPanel>
	<p class="small muted">
		Rechnung wie in Schallprognosen nach dem Interimsverfahren (DIN ISO 9613-2 in Oktaven 63 Hz – 4 kHz, Bodendämpfung A<sub>gr</sub> = −3 dB, Luftdämpfung
		bei 10 °C / 70 %, C<sub>met</sub> = 0{s.gelaende ? ', Abschirmung durch Gelände' : ', ohne Abschirmung'}); Oktavspektrum: LAI-Referenzspektrum.
		Schallleistung {fmt(lw)} dB(A) je Anlage (V172, Mode PO7200, ohne Zuschlag), Nabe 150 m; Pegel {RECEIVER_H} m über Grund.{shown !== 'pegel' ? '' : ' Isolinien 35/40/45 dB(A), 40 dB(A) gestrichelt (typischer Nacht-Richtwert).'}
	</p>
	{#if s.bestand && !noEx}
		<p class="small muted">
			Bestand (grau auf der Karte, ohne die rot umrandeten ignorierten): Typ unbekannt, angenommen {fmt(EXISTING.lwa)} dB(A), Nabe {EXISTING.hubM} m; gerechnet
			bis {EX_NOISE_DMAX / 1000} km.
		</p>
	{/if}
	{#if bg && (s.anzeige === 'hintergrund' || s.anzeige === 'zusatz')}
		<p class="small muted">
			{s.anzeige === 'hintergrund' ? 'Hintergrundgeräusch ohne Windräder' : 'Wie viel lauter = ΔL = 10·lg(10^(L_WEA/10) + 10^(L95/10)) − L95 (dB)'}: L95 nachts (22–06 Uhr) aus Straßenverkehr und
			Windgeräusch, Band für {bgWind} m/s in Nabenhöhe (gewählt: {s.ws === 10 ? '≥ 10' : s.ws} m/s; nächstgelegenes der Bänder 6 / 8 / 10 m/s, bei Gleichstand das niedrigere).
			Modellkarte, kalibriert, Unsicherheit ±3–4 dB. {s.anzeige === 'zusatz' ? 'Isolinien +1 / +3 / +10 dB; +3 dB = doppelte Schallenergie. ' : ''}
			Quelle: {bg.quelle ?? 'siehe hintergrund_l95.json'}.
		</p>
	{/if}
	{#if shown === 'zuwachs'}
		<p class="small muted">
			Zuwachs = Pegel mit eigenen Windrädern minus Pegel des Bestands allein (dB). Nur wo es gesamt mindestens {GAIN_MIN_TOTAL} dB(A) hat; +3 dB = doppelte
			Schallenergie, ≥ 10 dB = Bestand dort kaum mehr hörbar. Isolinien +1 / +3 dB.
		</p>
	{/if}
	<p class="small muted">
		Modellrechnung, kein Gutachten. Wirkt (noch) nicht auf die Platzierung.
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
	.chk.off {
		color: #9aa0ad;
	}
	.hint {
		margin-top: -0.1rem;
	}
</style>
