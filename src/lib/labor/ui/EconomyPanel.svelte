<script lang="ts">
	import type { Economy, EconomyResult } from '../wind/types';
	import { device } from './device.svelte';

	/** Voreinstellungen, gleich wie im Worker (windmodel.ts ECONOMY_PRESETS). */
	const PRESETS: Record<string, Economy> = {
		niedrig: { minFlh: 1800, fixShare: 1.0, parkDistM: 1500 },
		mittel: { minFlh: 2050, fixShare: 1.5, parkDistM: 1500 },
		hoch: { minFlh: 2500, fixShare: 2.5, parkDistM: 1500 }
	};

	let {
		economy = $bindable(),
		freeSpacing = $bindable(),
		result,
		onChange,
		onClose
	}: {
		economy: Economy;
		freeSpacing: boolean;
		result: EconomyResult | null;
		onChange: () => void;
		onClose: () => void;
	} = $props();

	function preset(k: string) {
		economy = { ...PRESETS[k], parkDistM: economy.parkDistM };
		onChange();
	}
	const W = 250;
	const H = 130;
	const curve = $derived(result?.curve ?? []);
	const maxN = $derived(Math.max(2, ...curve.map((c) => c.n)));
	const maxC = $derived(Math.max(1.2, ...curve.flatMap((c) => c.coverage)));
	const sx = (n: number) => 28 + ((n - 1) / Math.max(1, maxN - 1)) * (W - 36);
	const sy = (v: number) => H - 18 - (v / maxC) * (H - 28);
	const line = (k: number) => curve.map((c, i) => `${i ? 'L' : 'M'}${sx(c.n).toFixed(1)},${sy(c.coverage[k]).toFixed(1)}`).join(' ');
	const fmt = (v: number, d = 2) => v.toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
</script>

<div class="eco">
	<div class="head">
		<strong>Ökonomische Berechnung</strong>
		<button class="link" onclick={onClose}>schließen</button>
	</div>
	<p class="note">
		Ohne Euro: alles in <b>Anlagen-Äquivalenten</b> (Kosten einer Anlage = 1). Vergleich zwischen Varianten, keine
		Projektkalkulation. Kostendeckung = Σ Nettoertrag / ((Anlagen + Fixkostenanteil · Parks) · Mindestertrag · Nennleistung).
		Die Optimierung sucht den größten <b>Überschuss</b>: Ertragswert minus Kosten in Anlagen-Äquivalenten; jede Fläche, die
		sich selbst trägt, bleibt drin.
	</p>
	<div class="presets">
		Voreinstellung:
		{#each Object.keys(PRESETS) as k (k)}<button onclick={() => preset(k)}>{k}</button>{/each}
	</div>
	<label>
		<span>Mindestertrag <b>{economy.minFlh.toLocaleString('de-AT')} h</b></span>
		<input type="range" min="1400" max="3000" step="50" bind:value={economy.minFlh} onchange={onChange} />
		<small>Volllaststunden, die eine Anlage braucht, um sich zu tragen</small>
	</label>
	<label>
		<span>Fixkostenanteil je Park <b>{fmt(economy.fixShare, 1)}</b></span>
		<input type="range" min="0" max="5" step="0.1" bind:value={economy.fixShare} onchange={onChange} />
		<small>Netzanschluss, Planung, Umspannwerk … in Anlagen</small>
	</label>
	<label>
		<span>Park-Abstand <b>{(economy.parkDistM / 1000).toLocaleString('de-AT')} km</b></span>
		<input type="range" min="500" max="5000" step="100" bind:value={economy.parkDistM} onchange={onChange} />
		<small>näher beieinander = teilen sich die Fixkosten</small>
	</label>
	<label class="chk">
		<input type="checkbox" bind:checked={freeSpacing} onchange={onChange} /> Abstände frei (nur technisches Minimum statt der Abstandsform; der Verlust ergibt sich aus dem Modell)
	</label>
	{#if result}
		<div class="kpi">
			Kostendeckung <b class:ok={result.coverage >= 1} class:bad={result.coverage < 1}>{fmt(result.coverage)}</b>
			· Überschuss {fmt(result.surplus, 1)} Anlagen
			· {result.parks} Park{result.parks === 1 ? '' : 's'}
		</div>
		{#if curve.length > 1}
			<svg width={device.narrow ? '100%' : W} height={device.narrow ? undefined : H} viewBox="0 0 {W} {H}" role="img" aria-label="Kostendeckung nach Anzahl">
				<line x1="28" x2={W - 8} y1={sy(1)} y2={sy(1)} stroke="#999" stroke-dasharray="3 3" />
				<text x="2" y={sy(1) + 3} font-size="9">1,0</text>
				<path d={line(0)} fill="none" stroke="#7fb27f" stroke-width="1.5" />
				<path d={line(1)} fill="none" stroke="#1e3689" stroke-width="2" />
				<path d={line(2)} fill="none" stroke="#d07a7a" stroke-width="1.5" />
				<rect
					x={sx(result.bestRange[0]) - 3}
					y="6"
					width={Math.max(6, sx(result.bestRange[1]) - sx(result.bestRange[0]) + 6)}
					height={H - 24}
					fill="#1e3689"
					opacity="0.08"
				/>
				<text x={W / 2} y={H - 3} font-size="9" text-anchor="middle">Anzahl Anlagen (1–{maxN})</text>
			</svg>
			<div class="leg">
				<span style="color:#7fb27f">niedrig</span> · <span style="color:#1e3689">mittel</span> ·
				<span style="color:#d07a7a">hoch</span> (Kosten-Voreinstellungen)
			</div>
			<p class="range">
				Optimum: <b>{result.bestRange[0] === result.bestRange[1] ? result.bestRange[0] : `${result.bestRange[0]} bis ${result.bestRange[1]}`} Anlagen</b>
				(größter Überschuss über die drei Voreinstellungen, aus der jetzigen Anordnung durch schrittweises Weglassen)
			</p>
		{/if}
	{/if}
	<p class="note">Voreinstellungen sind Annahmen. Mindestertrag „mittel" 2.050 h ≈ unterste Stufe der EAG-Korrekturtabelle (Gutachten 2025), „hoch" 2.500 h ≈ EAG-Normstandort.</p>
</div>

<style>
	.eco {
		display: grid;
		gap: 0.45rem;
		font-size: 0.8rem;
	}
	.head {
		display: flex;
		justify-content: space-between;
	}
	.note {
		font-size: 0.72rem;
		color: #666b7a;
		margin: 0;
	}
	label {
		display: grid;
	}
	label span {
		display: flex;
		justify-content: space-between;
	}
	small {
		color: #7a7f90;
		font-size: 0.7rem;
	}
	.presets button {
		border: 1px solid #c5c9d6;
		background: #fff;
		border-radius: 4px;
		padding: 0 0.4rem;
		cursor: pointer;
		font-size: 0.75rem;
	}
	.obj {
		display: grid;
		gap: 0.1rem;
	}
	.r {
		display: flex;
		gap: 0.3rem;
	}
	.kpi .ok {
		color: #0a8a3a;
	}
	.kpi .bad {
		color: #c8102e;
	}
	.leg {
		font-size: 0.7rem;
	}
	.range {
		margin: 0;
	}
	.link {
		background: none;
		border: 0;
		color: var(--blue-sky-ink, #0075a8);
		cursor: pointer;
		font-size: 0.78rem;
	}
</style>
