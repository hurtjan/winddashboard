<script lang="ts">
	import './layout.css';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import DonationBanner from '$lib/components/DonationBanner.svelte';
	import { page } from '$app/stores';
	import { dev } from '$app/environment';
	import { RYBBIT_SITE_ID } from '$lib/analytics';
	import { STATIC_BUILD, WATERMARK } from '$lib/config/staticBuild';
	import { base } from '$app/paths';

	let { children } = $props();

	// Grundangaben für jede Seite. Einzelseiten setzen eigene Tags über eine
	// zweite <SeoHead>-Instanz; steht derselbe Tag zweimal im Head, gewinnt der
	// zuletzt gerenderte — also der der Seite.
	const isRoot = $derived($page.url.pathname === base + '/' || $page.url.pathname === '/');
</script>

<svelte:head>
	<!-- Rybbit wie in klimadashboard-core; lokal aus, damit Entwicklung die Zahlen nicht verfälscht. -->
	{#if !dev && !STATIC_BUILD}
		<script src="https://analytics.klimadashboard.org/api/script.js" data-site-id={RYBBIT_SITE_ID} defer></script>
	{/if}
</svelte:head>

{#if isRoot}
	<SeoHead
		title="Windkraft in Österreich: Wo Windräder möglich sind"
		description="Interaktive Karte für ganz Österreich: Wo Windräder gebaut werden können, welche Abstände gelten und was in deiner Gemeinde geplant ist. Für alle 2.116 Gemeinden."
	/>
{/if}

<div class="min-h-screen w-full" style="background: var(--off-white);">
	{@render children()}
</div>

{#if !STATIC_BUILD && !$page.url.pathname.startsWith('/flaechenlabor')}
	<DonationBanner />
{/if}

{#if STATIC_BUILD}
	<!-- Statische Testversion: Entwurfs-Wasserzeichen wie LaTeX draftwatermark. -->
	<div class="draft-watermark" class:long={WATERMARK.length > 12} aria-hidden="true">{WATERMARK}</div>
	<div class="draft-note">Entwurf – keine amtliche Auswertung, Daten Stand 12/2026</div>
{/if}

<style>
	.draft-watermark {
		position: fixed;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%) rotate(-45deg);
		font: 700 min(22vw, 22vh) / 1 system-ui, sans-serif;
		letter-spacing: 0.05em;
		color: #6b7280;
		opacity: 0.15;
		white-space: nowrap;
		pointer-events: none;
		user-select: none;
		z-index: 9999;
	}
	.draft-watermark.long {
		font-size: min(9vw, 9vh);
	}
	.draft-note {
		position: fixed;
		left: 8px;
		bottom: 8px;
		z-index: 10000;
		pointer-events: none;
		background: rgba(255, 255, 255, 0.9);
		border: 1px solid #d1d5db;
		border-radius: 6px;
		padding: 3px 8px;
		font: 12px/1.3 system-ui, sans-serif;
		color: #374151;
	}
	/* Schmal: unten liegen Bedienelemente (Schublade), daher klein am oberen Rand */
	@media (max-width: 899.98px) {
		.draft-note {
			left: 50%;
			transform: translateX(-50%);
			top: 1px;
			bottom: auto;
			white-space: nowrap;
			padding: 0 6px;
			font-size: 9px;
		}
	}
</style>
