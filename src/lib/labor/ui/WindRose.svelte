<script lang="ts">
	/**
	 * Windrose des Gebiets (ERA5, 36 Sektoren) mit zwei Reglern (Jan
	 * 2026-12-04): Richtung drehen und Verhältnis der Hauptrichtung
	 * (Exponent auf die Häufigkeiten, neu normiert; 1 = Daten).
	 */
	let {
		freq,
		ratio,
		rotate = $bindable(),
		sharpen = $bindable(),
		mainDeg,
		onChange,
		compact = false
	}: {
		freq: number[];
		ratio: number[];
		rotate: number;
		sharpen: number;
		mainDeg: number;
		onChange: () => void;
		/** Nur das Diagramm (Kartenansicht), ohne Regler */
		compact?: boolean;
	} = $props();

	const shown = $derived.by(() => {
		const n = freq.length;
		const rot = rotate / 10;
		const at = (arr: number[], pos: number) => {
			const p = ((pos % n) + n) % n;
			const i = Math.floor(p);
			const t = p - i;
			return arr[i] * (1 - t) + arr[(i + 1) % n] * t;
		};
		let f = Array.from({ length: n }, (_, k) => Math.pow(Math.max(1e-9, at(freq, k - rot)), sharpen));
		const s = f.reduce((a, b) => a + b, 0);
		f = f.map((v) => v / s);
		const e = f.map((v, k) => v * at(ratio, k - rot) ** 3);
		const es = e.reduce((a, b) => a + b, 0);
		return { f, e: e.map((v) => v / es) };
	});
	const R = 70;
	const maxF = $derived(Math.max(...shown.f, ...shown.e));
	function wedge(k: number, v: number) {
		const a0 = ((k * 10 - 5) * Math.PI) / 180;
		const a1 = ((k * 10 + 5) * Math.PI) / 180;
		const r = (Math.sqrt(v / maxF) || 0) * R;
		const p = (a: number) => `${(Math.sin(a) * r).toFixed(1)},${(-Math.cos(a) * r).toFixed(1)}`;
		return `M0,0 L${p(a0)} A${r.toFixed(1)},${r.toFixed(1)} 0 0 1 ${p(a1)} Z`;
	}
	// Verhältnis-Regler logarithmisch: −1..1 ↦ 0,33..3
	const sliderVal = $derived(Math.log(sharpen) / Math.log(3));
</script>

<div class="rose">
	<svg viewBox="-90 -90 180 180" width={compact ? 130 : 180} height={compact ? 130 : 180} role="img" aria-label="Windrose">
		{#each [0.25, 0.5, 0.75, 1] as g (g)}<circle r={R * Math.sqrt(g)} fill="none" stroke="#e1e4ec" />{/each}
		{#each shown.f as v, k (k)}<path d={wedge(k, v)} fill="#9fb4e6" stroke="#fff" stroke-width="0.5" />{/each}
		{#each shown.e as v, k (k)}<path d={wedge(k, v)} fill="none" stroke="#1e3689" stroke-width="1" />{/each}
		{#each [['N', 0], ['O', 90], ['S', 180], ['W', 270]] as [l, a] (l)}
			<text
				x={Math.sin(((a as number) * Math.PI) / 180) * 82}
				y={-Math.cos(((a as number) * Math.PI) / 180) * 82 + 3}
				text-anchor="middle"
				font-size="9">{l}</text
			>
		{/each}
		<line
			x1={Math.sin((mainDeg * Math.PI) / 180) * (R + 6)}
			y1={-Math.cos((mainDeg * Math.PI) / 180) * (R + 6)}
			x2={Math.sin((mainDeg * Math.PI) / 180) * 12}
			y2={-Math.cos((mainDeg * Math.PI) / 180) * 12}
			stroke="#c8102e"
			stroke-width="2.5"
			marker-end="url(#arr)"
		/>
		<defs>
			<marker id="arr" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
				<path d="M0,0 L10,5 L0,10 z" fill="#c8102e" />
			</marker>
		</defs>
	</svg>
	{#if !compact}
	<div class="leg"><i style="background:#9fb4e6"></i> Häufigkeit <i class="ln"></i> Ertragsanteil <span class="red">→</span> Hauptwind</div>
	<label>
		<span>Richtung drehen <b>{rotate > 0 ? '+' : ''}{rotate}°</b></span>
		<input type="range" min="-180" max="180" step="5" bind:value={rotate} onchange={onChange} />
	</label>
	<label>
		<span>Verhältnis der Hauptrichtung <b>{sharpen === 1 ? 'wie Daten' : `×${sharpen.toFixed(2)}`}</b></span>
		<input
			type="range"
			min="-1"
			max="1"
			step="0.05"
			value={sliderVal}
			oninput={(e) => (sharpen = Math.round(Math.pow(3, +(e.currentTarget as HTMLInputElement).value) * 100) / 100)}
			onchange={onChange}
		/>
		<span class="sub"><span>gleichmäßiger</span><span>konzentrierter</span></span>
	</label>
	{#if rotate !== 0 || sharpen !== 1}
		<button
			class="link"
			onclick={() => {
				rotate = 0;
				sharpen = 1;
				onChange();
			}}>zurück zur Datenrose</button
		>
	{/if}
	{/if}
</div>

<style>
	.rose {
		display: grid;
		justify-items: center;
		gap: 0.3rem;
	}
	label {
		width: 100%;
		display: grid;
		font-size: 0.8rem;
	}
	label span {
		display: flex;
		justify-content: space-between;
	}
	.sub {
		font-size: 0.7rem;
		color: #7a7f90;
	}
	.leg {
		font-size: 0.72rem;
		color: #555;
	}
	.leg i {
		display: inline-block;
		width: 0.8em;
		height: 0.8em;
		vertical-align: -0.05em;
	}
	.leg i.ln {
		border: 1.5px solid #1e3689;
		box-sizing: border-box;
	}
	.red {
		color: #c8102e;
		font-weight: 700;
	}
	.link {
		background: none;
		border: 0;
		color: var(--blue-sky-ink, #0075a8);
		cursor: pointer;
		font-size: 0.78rem;
	}
</style>
