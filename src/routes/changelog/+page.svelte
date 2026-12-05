<script lang="ts">
	import { base } from "$app/paths";
	// Änderungsprotokoll der Daten. Zeigt nur die jeweils aktuelle Lieferung (Entscheidung 3.12.2026), frühere stehen in PIPELINE.md; die Zahlen
	// stammen aus dem Band-für-Band-Vergleich gegen die Vorlieferung und aus
	// geodata/zone_stats.json bzw. region_stats.json (siehe PIPELINE.md).
	import SeoHead from "$lib/components/SeoHead.svelte";
	import SiteFooter from "$lib/components/SiteFooter.svelte";
	import { fmtNumber } from "$lib/format";

	const fmt = (n: number) => fmtNumber(n);
	const diff = (a: number, b: number) => {
		const d = b - a;
		return d === 0 ? "±0" : (d > 0 ? "+" : "−") + fmt(Math.abs(d));
	};

	// Lieferung vom 3.12.2026
	const KENNZAHLEN = [
		{ label: "Potenzialflächen (Anzahl)", alt: 4_032, neu: 4_036, unit: "" },
		{ label: "Potenzialfläche", alt: 355_105, neu: 355_772, unit: "ha" },
		{ label: "Ausschluss Siedlungsabstand", alt: 4_633_045, neu: 4_626_025, unit: "ha" },
	];
	const BUNDESLAENDER = [
		{ name: "Steiermark", alt: 48_254, neu: 48_483 },
		{ name: "Burgenland", alt: 55_252, neu: 55_458 },
		{ name: "Niederösterreich", alt: 143_657, neu: 143_782 },
		{ name: "Oberösterreich", alt: 37_162, neu: 37_228 },
		{ name: "Wien", alt: 253, neu: 295 },
	];
	const GEMEINDEN = [
		{ name: "Parndorf", bl: "Bgld", plus: 92.1 },
		{ name: "Mariazell", bl: "Stmk", plus: 63.3 },
		{ name: "Rohr bei Hartberg", bl: "Stmk", plus: 55.0 },
		{ name: "Sankt Johann in der Haide", bl: "Stmk", plus: 37.9 },
		{ name: "Sommerein", bl: "NÖ", plus: 35.5 },
		{ name: "St. Georgen am Walde", bl: "OÖ", plus: 34.6 },
		{ name: "Prellenkirchen", bl: "NÖ", plus: 26.4 },
		{ name: "Markt Sankt Martin", bl: "Bgld", plus: 24.7 },
		{ name: "Lafnitz", bl: "Stmk", plus: 23.5 },
		{ name: "Potzneusiedl", bl: "Bgld", plus: 22.6 },
	];
	const VARIANTEN = [
		{ label: "Gesetzliche Abstände", count: 4_036, ha: 355_772, note: "geändert" },
		{ label: "800 m überall", count: 4_842, ha: 504_115, note: "neu" },
		{ label: "1 km überall", count: 4_311, ha: 416_353, note: "unverändert" },
		{ label: "1,2 km überall", count: 3_821, ha: 341_685, note: "unverändert" },
	];

	const DATASET_DOI = "https://doi.org/10.5281/zenodo.24267882";
</script>

<SeoHead
	title="Changelog: Änderungen an den Windkraft-Potenzialflächen"
	description="Was sich mit der letzten Datenaktualisierung an den Windkraft-Potenzialflächen für Österreich geändert hat: Regeln, Flächen und Zahlen."
/>

<nav class="border-b border-slate-200 bg-white sticky top-0 z-10">
	<div class="max-w-4xl mx-auto px-4 sm:px-6 py-4 flex items-center gap-4">
		<a
			href="{base}/"
			class="flex items-center gap-2 text-sm font-semibold transition-colors rounded focus-visible:ring-2 focus-visible:ring-blue-400"
			style="color: var(--blue-dark);"
		>
			<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
				<path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
			</svg>
			Zur Karte
		</a>
		<span class="text-slate-300" aria-hidden="true">|</span>
		<span class="text-sm text-slate-500">Changelog</span>
	</div>
</nav>

<div class="max-w-4xl mx-auto px-4 sm:px-6 py-12">
	<div class="mb-12">
		<p class="text-xs font-bold uppercase tracking-widest mb-3" style="color: var(--blue-sky-ink);">
			Changelog
		</p>
		<h1
			class="font-extrabold text-3xl sm:text-4xl tracking-tight mb-4"
			style="color: var(--text-dark); letter-spacing: -0.03em; text-wrap: balance;"
		>
			Was sich an den Daten geändert hat
		</h1>
		<p class="text-lg text-slate-600 leading-relaxed max-w-2xl">
			Die Karte beruht auf dem Datensatz „Abschichtung Windkraft Österreich“, der laufend verbessert
			wird. Hier steht, was sich mit der letzten Aktualisierung geändert hat. Wie wir grundsätzlich
			rechnen, erklärt die <a href="{base}/methodik" class="underline underline-offset-2 hover:text-slate-900">Methodik</a>.
		</p>
		<p class="text-base text-slate-700 leading-relaxed max-w-2xl mt-4">
			<strong>Datensatz:</strong> J. Hurt, „Wind power exclusion and suitability areas for Austria on a
			25&nbsp;m grid (Abschichtung Windkraft Österreich)“, Zenodo,
			<a href={DATASET_DOI} target="_blank" rel="noopener" class="underline underline-offset-2 break-all hover:text-slate-900"
				>{DATASET_DOI}</a
			>
		</p>
	</div>

	<!-- Aktuelle Lieferung -->
	<article>
		<p class="text-sm font-semibold text-slate-500 mb-1">
			<time datetime="2026-12-03">3. Dezember 2026</time>
		</p>
		<h2 class="font-bold text-2xl mb-4" style="color: var(--text-dark); text-wrap: balance;">
			Siedlungsabstand an Landesgrenzen korrigiert
		</h2>

		<div class="space-y-4 max-w-2xl text-base text-slate-700 leading-relaxed">
			<p>
				In Niederösterreich und im Burgenland gilt ein Siedlungsabstand von 1.200&nbsp;m, in der
				Steiermark und in Oberösterreich 1.000&nbsp;m. In den übrigen Bundesländern wurde pauschal
				1.000&nbsp;m angenommen, da es hier keine gesetzlichen Vorgaben gibt. Bisher reichten die 1.200&nbsp;m um Siedlungen in
				Niederösterreich und im Burgenland auch über die Landesgrenze in die Nachbarländer hinein,
				etwa in die Steiermark, nach Oberösterreich oder nach Wien. Dort gilt aber das jeweilige
				Landesrecht.
			</p>
			<p>
				<strong>Jetzt gelten die 1.200&nbsp;m nur innerhalb der Landesgrenzen von Niederösterreich und
					Burgenland.</strong> Jenseits der
				Landesgrenze rechnen wir mit 1.000&nbsp;m. Dadurch fallen entlang der Grenzen rund
				7.000&nbsp;ha aus dem Siedlungsabstand heraus. Der größte Teil davon ist aus anderen Gründen
				weiterhin ausgeschlossen, etwa wegen Häusern im Grünen, Schutzgebieten oder zu wenig Wind.
				Unterm Strich gewinnt die Karte durch diese Änderung <strong>667&nbsp;ha Potenzialfläche</strong> und
				<strong>vier Flächen</strong> dazu.
			</p>
		</div>

		<h3 class="font-semibold text-lg mt-8 mb-3" style="color: var(--text-dark);">Die Zahlen</h3>
		<div class="overflow-x-auto max-w-2xl">
			<table class="w-full text-sm">
				<thead>
					<tr class="border-b border-slate-200 text-left text-slate-500">
						<th class="py-2 pr-4 font-semibold"></th>
						<th class="py-2 pr-4 font-semibold text-right">vorher</th>
						<th class="py-2 pr-4 font-semibold text-right">jetzt</th>
						<th class="py-2 font-semibold text-right">Änderung</th>
					</tr>
				</thead>
				<tbody>
					{#each KENNZAHLEN as k}
						<tr class="border-b border-slate-100">
							<td class="py-2 pr-4 text-slate-800">{k.label}</td>
							<td class="py-2 pr-4 text-right tabular-nums text-slate-600">{fmt(k.alt)}{k.unit ? ` ${k.unit}` : ""}</td>
							<td class="py-2 pr-4 text-right tabular-nums font-semibold text-slate-900">{fmt(k.neu)}{k.unit ? ` ${k.unit}` : ""}</td>
							<td class="py-2 text-right tabular-nums text-slate-700">{diff(k.alt, k.neu)}{k.unit ? ` ${k.unit}` : ""}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="text-sm text-slate-600 mt-3 max-w-2xl">
			Die Potenzialfläche bleibt bei 4,2&nbsp;% der Landesfläche.
		</p>

		<h3 class="font-semibold text-lg mt-8 mb-3" style="color: var(--text-dark);">Nach Bundesland</h3>
		<p class="text-sm text-slate-600 mb-3 max-w-2xl">
			Mehr Potenzialfläche gibt es nur dort, wo eine Grenze zu Niederösterreich oder zum Burgenland
			verläuft. Kärnten, Salzburg, Tirol und Vorarlberg sind nicht betroffen.
		</p>
		<div class="overflow-x-auto max-w-2xl">
			<table class="w-full text-sm">
				<thead>
					<tr class="border-b border-slate-200 text-left text-slate-500">
						<th class="py-2 pr-4 font-semibold">Bundesland</th>
						<th class="py-2 pr-4 font-semibold text-right">vorher</th>
						<th class="py-2 pr-4 font-semibold text-right">jetzt</th>
						<th class="py-2 font-semibold text-right">Änderung</th>
					</tr>
				</thead>
				<tbody>
					{#each BUNDESLAENDER as b}
						<tr class="border-b border-slate-100">
							<td class="py-2 pr-4 text-slate-800">{b.name}</td>
							<td class="py-2 pr-4 text-right tabular-nums text-slate-600">{fmt(b.alt)}&thinsp;ha</td>
							<td class="py-2 pr-4 text-right tabular-nums font-semibold text-slate-900">{fmt(b.neu)}&thinsp;ha</td>
							<td class="py-2 text-right tabular-nums text-slate-700">{diff(b.alt, b.neu)}&thinsp;ha</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<h3 class="font-semibold text-lg mt-8 mb-3" style="color: var(--text-dark);">Am stärksten betroffene Gemeinden</h3>
		<p class="text-sm text-slate-600 mb-3 max-w-2xl">
			In 35 Gemeinden wächst die Potenzialfläche, in keiner wird sie kleiner. Fünf Flächen sind ganz
			neu: in Wien-Penzing, Berg (NÖ), Edelstal (Bgld), Mariazell und Rohr bei Hartberg (Stmk). Zwei
			bestehende Flächen in der Steiermark sind zu einer zusammengewachsen, daher sind es unterm
			Strich vier Flächen mehr.
		</p>
		<ul class="grid sm:grid-cols-2 gap-x-8 max-w-2xl text-sm">
			{#each GEMEINDEN as g}
				<li class="flex justify-between border-b border-slate-100 py-2">
					<span class="text-slate-800">{g.name} <span class="text-slate-500">({g.bl})</span></span>
					<span class="tabular-nums text-slate-700">+{g.plus.toFixed(1).replace(".", ",")}&thinsp;ha</span>
				</li>
			{/each}
		</ul>

		<h3 class="font-semibold text-lg mt-8 mb-3" style="color: var(--text-dark);">Neue Variante: 800&nbsp;m überall</h3>
		<p class="text-base text-slate-700 leading-relaxed max-w-2xl mb-3">
			In der Detailansicht der Karte lässt sich unter „Siedlungsabstand“ jetzt auch ein einheitlicher
			Abstand von 800&nbsp;m in ganz Österreich wählen. Die übrigen Varianten mit einheitlich
			1&nbsp;km und 1,2&nbsp;km sind von der Korrektur nicht betroffen, weil dort an jeder Grenze
			derselbe Abstand gilt.
		</p>
		<div class="overflow-x-auto max-w-2xl">
			<table class="w-full text-sm">
				<thead>
					<tr class="border-b border-slate-200 text-left text-slate-500">
						<th class="py-2 pr-4 font-semibold">Variante</th>
						<th class="py-2 pr-4 font-semibold text-right">Flächen</th>
						<th class="py-2 pr-4 font-semibold text-right">Potenzialfläche</th>
						<th class="py-2 font-semibold text-right"></th>
					</tr>
				</thead>
				<tbody>
					{#each VARIANTEN as v}
						<tr class="border-b border-slate-100">
							<td class="py-2 pr-4 text-slate-800">{v.label}</td>
							<td class="py-2 pr-4 text-right tabular-nums text-slate-700">{fmt(v.count)}</td>
							<td class="py-2 pr-4 text-right tabular-nums text-slate-700">{fmt(v.ha)}&thinsp;ha</td>
							<td class="py-2 text-right text-slate-500">{v.note}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<h3 class="font-semibold text-lg mt-8 mb-3" style="color: var(--text-dark);">Was gleich bleibt</h3>
		<p class="text-base text-slate-700 leading-relaxed max-w-2xl">
			Alle anderen Kriterien sind Pixel für Pixel unverändert: Häuser im Grünen, Gebäude,
			Verkehrswege, Hochspannungsleitungen, Militär und Luftfahrt, Schutzgebiete, Gelände, Wind und
			Gewässer, ebenso die amtlichen Windkraftzonen und die Flächen um bestehende Windräder.
		</p>
	</article>

	<div class="mt-14 pt-6 border-t border-slate-200">
		<SiteFooter showChangelogLink={false} />
	</div>
</div>
