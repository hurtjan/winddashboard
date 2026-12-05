<script lang="ts">
	import { base } from "$app/paths";
	/**
	 * Fußzeile mit Datenhinweis — gleicher Wortlaut wie in der Presseaussendung
	 * vom 25.11.2026 ("Datenhinweis & Methodik"). Auf der Kartenseite und auf
	 * /methodik und /changelog; dort jeweils ohne den Link auf sich selbst.
	 */
	let {
		showMethodikLink = true,
		showChangelogLink = true,
	}: { showMethodikLink?: boolean; showChangelogLink?: boolean } = $props();
</script>

<div class="space-y-4">
	<div class="text-sm leading-relaxed text-slate-600 max-w-2xl space-y-2">
		<p>
			<strong class="font-semibold text-slate-800">Datenhinweis:</strong>
			Die Karte auf winddashboard.at zeigt, welchen Einfluss die Kriterien auf die Standortwahl
			für Windräder haben. Sie soll und kann keine einzelnen Standorte bewerten oder prüfen und ist
			keine rechtsverbindliche Auskunft darüber, wo Windräder gebaut werden dürfen. Sie soll als
			Grundlage für die Diskussion über Kriterien und deren Einfluss dienen, und nicht konkrete
			Projekte und Standorte bewerten.
		</p>
		<p>
			<strong class="font-semibold text-slate-800">Daten:</strong>
			J. Hurt, „Wind power exclusion and suitability areas for Austria on a 25&nbsp;m grid
			(Abschichtung Windkraft Österreich)“,
			<a
				href="https://doi.org/10.5281/zenodo.24267882"
				target="_blank"
				rel="noopener"
				class="underline underline-offset-2 hover:text-slate-900">doi:10.5281/zenodo.24267882</a
			>
		</p>
	</div>

	<div class="flex flex-wrap items-center gap-x-6 gap-y-2">
		<span class="text-sm text-slate-600">© Klimadashboard.org</span>
		<a
			href="https://klimadashboard.org/impressum"
			target="_blank"
			rel="noopener"
			class="text-sm text-slate-600 underline-offset-2 hover:underline hover:text-slate-900 transition-colors">Impressum</a
		>
		{#if showMethodikLink}
			<a
				href="{base}/methodik"
				class="text-sm font-semibold transition-colors inline-flex items-center gap-1 underline-offset-2 hover:underline"
				style="color: var(--blue-sky-ink);"
			>
				Methodik
			</a>
		{/if}
		{#if showChangelogLink}
			<a
				href="{base}/changelog"
				class="text-sm font-semibold transition-colors inline-flex items-center gap-1 underline-offset-2 hover:underline"
				style="color: var(--blue-sky-ink);"
			>
				Changelog
			</a>
		{/if}
	</div>
</div>
