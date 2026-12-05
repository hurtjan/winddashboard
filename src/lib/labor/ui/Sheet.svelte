<script lang="ts">
	/**
	 * Bottom Sheet für schmale Bildschirme: drei Höhen (zu = eine
	 * Zusammenfassungszeile, halb, ganz), Reiter, Inhalt scrollt. Griff ziehen
	 * oder antippen. Meldet die Höhe an device.sheetPx (Kartenränder, Hinweise).
	 */
	import { onDestroy, type Snippet } from 'svelte';
	import { device } from './device.svelte';

	export type Level = 'min' | 'half' | 'full';
	let {
		tabs,
		tab = $bindable(),
		level = $bindable('half'),
		summary,
		children
	}: { tabs: [string, string][]; tab: string; level?: Level; summary: Snippet; children: Snippet } = $props();

	let el: HTMLDivElement;
	let dragH = $state<number | null>(null);
	let start: { y: number; h: number; t: number } | null = null;

	const heightCss = (l: Level) =>
		l === 'min'
			? 'calc(76px + env(safe-area-inset-bottom))'
			: l === 'half'
				? '46dvh'
				: 'calc(100dvh - 52px - env(safe-area-inset-top))';

	function down(e: PointerEvent) {
		if ((e.target as HTMLElement).closest('button:not(.grab)')) return;
		start = { y: e.clientY, h: el.offsetHeight, t: performance.now() };
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (!start) return;
		const h = Math.max(60, Math.min(window.innerHeight - 52, start.h + (start.y - e.clientY)));
		if (Math.abs(start.y - e.clientY) > 6) dragH = h;
	}
	function up(e: PointerEvent) {
		if (!start) return;
		const s = start;
		start = null;
		const dy = s.y - e.clientY;
		if (dragH === null) {
			// Antippen: zu → halb → zu, ganz → halb
			level = level === 'min' ? 'half' : level === 'half' ? 'min' : 'half';
			return;
		}
		const h = dragH;
		dragH = null;
		const vh = window.innerHeight;
		const fast = Math.abs(dy) / Math.max(1, performance.now() - s.t) > 0.6;
		const cands: [Level, number][] = [
			['min', 76],
			['half', vh * 0.46],
			['full', vh - 52]
		];
		if (fast) {
			const i = cands.findIndex(([l]) => l === level);
			level = cands[Math.max(0, Math.min(2, i + (dy > 0 ? 1 : -1)))][0];
		} else level = cands.reduce((a, b) => (Math.abs(b[1] - h) < Math.abs(a[1] - h) ? b : a))[0];
	}
	function pickTab(k: string) {
		tab = k;
		if (level === 'min') level = 'half';
	}

	$effect(() => {
		if (!el) return;
		const ro = new ResizeObserver(() => (device.sheetPx = el.offsetHeight));
		ro.observe(el);
		return () => ro.disconnect();
	});
	onDestroy(() => (device.sheetPx = 0));
</script>

<div
	class="sheet"
	class:dragging={dragH !== null}
	bind:this={el}
	style:height={dragH !== null ? `${dragH}px` : heightCss(level)}
	data-level={level}
>
	<div class="head" role="presentation" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => ((start = null), (dragH = null))}>
		<button class="grab" aria-label={level === 'min' ? 'Bereich aufziehen' : 'Bereich verkleinern'} onclick={(e) => e.preventDefault()}><span></span></button>
		<div class="sum">{@render summary()}</div>
	</div>
	{#if level !== 'min' || dragH !== null}
		<div class="tabs" role="tablist">
			{#each tabs as [k, l] (k)}
				<button role="tab" aria-selected={tab === k} class:on={tab === k} onclick={() => pickTab(k)}>{l}</button>
			{/each}
		</div>
		<div class="content">{@render children()}</div>
	{/if}
</div>

<style>
	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 25;
		background: #fff;
		border-radius: 16px 16px 0 0;
		box-shadow: 0 -4px 22px rgba(0, 0, 0, 0.16);
		display: flex;
		flex-direction: column;
		padding-bottom: env(safe-area-inset-bottom);
		padding-left: env(safe-area-inset-left);
		padding-right: env(safe-area-inset-right);
		transition: height 0.22s ease;
		font-size: 12px;
		max-height: calc(100dvh - 52px);
	}
	.sheet.dragging {
		transition: none;
	}
	.head {
		touch-action: none;
		cursor: grab;
		padding: 0 12px 6px;
		flex-shrink: 0;
	}
	.grab {
		display: flex;
		justify-content: center;
		width: 100%;
		padding: 8px 0 6px;
		background: none;
		border: 0;
	}
	.grab span {
		width: 40px;
		height: 5px;
		border-radius: 3px;
		background: #cbd5e1;
	}
	.sum {
		min-height: 40px;
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.tabs {
		display: flex;
		border-bottom: 1px solid #e2e8f0;
		flex-shrink: 0;
		padding: 0 6px;
	}
	.tabs button {
		flex: 1;
		min-height: 42px;
		background: none;
		border: 0;
		border-bottom: 3px solid transparent;
		font-size: 13px;
		font-weight: 600;
		color: #64748b;
	}
	.tabs button.on {
		color: var(--blue-dark, #1e3689);
		border-bottom-color: var(--blue-dark, #1e3689);
	}
	.content {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
	}
</style>
