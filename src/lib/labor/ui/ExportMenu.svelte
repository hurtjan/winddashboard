<script lang="ts">
	import type { Map as MlMap } from 'maplibre-gl';
	import type { LaborMeta } from '../core/grid';
	import type { ComputeResult } from '../core/model';
	import type { LaborClient } from '../worker/client';
	import type { LaborState, Scenario } from '../state.svelte';
	import {
		download,
		jsonBlob,
		pdfFromJpeg,
		pointsToGeoJSON,
		polygonsToGeoJSON,
		shapefilePoints,
		shapefilePolygons,
		zip,
		type PointFeature,
		type PolyFeature
	} from '../export/files';
	import { renderMapImage } from '$lib/mapExport';
	import { css, srcRgbaForFamily } from './palette';

	let {
		st,
		client,
		map,
		meta,
		result,
		getScenario,
		onOpen,
		openOnly = false,
		inline = false
	}: {
		st: LaborState;
		client: LaborClient;
		map: MlMap;
		meta: LaborMeta;
		result: ComputeResult | null;
		getScenario: () => Scenario;
		onOpen: (s: Scenario) => Promise<void>;
		openOnly?: boolean;
		/** Einträge direkt als Liste (Reiter „Export“ bzw. ⋯-Menü am Telefon) */
		inline?: boolean;
	} = $props();

	let open = $state(false);
	let busy = $state('');
	let fileInput: HTMLInputElement;

	const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

	async function restFeatures(): Promise<PolyFeature[]> {
		const r = await client.request({ type: 'polygons' }, 'polygons');
		return r.polys.map((p, i) => ({
			polys: p.polys,
			attrs: { nr: i + 1, flaeche_ha: Math.round(p.ha * 100) / 100, am_rand: p.atEdge ? 1 : 0, ausgewaehlt: st.selected.includes(p.id) ? 1 : 0 }
		}));
	}
	function editFeatures(): PolyFeature[] {
		return st.edits.map((e, i) => ({
			polys: [e.rings as [number, number][][]],
			attrs: { nr: i + 1, art: e.kind, quelle: e.family ?? '', abstand_m: e.buffer_m ?? 0 }
		}));
	}
	function turbineFeatures(): PointFeature[] {
		const ev = lastEval;
		const byId = new Map((ev?.turbines ?? []).map((t) => [t.id, t]));
		return st.turbines
			.filter((t) => !t.existing)
			.map((t, i) => {
				const r = byId.get(t.id);
				return {
					x: t.x,
					y: t.y,
					attrs: {
						nr: i + 1,
						fixiert: t.locked ? 1 : 0,
						brutto_mwh: r ? Math.round(r.grossMWh) : null,
						netto_mwh: r ? Math.round(r.netMWh) : null,
						verlust_pz: r ? Math.round(r.lossPct * 10) / 10 : null,
						vlh: r ? Math.round(r.flh) : null
					}
				};
			});
	}
	// Letzte Bewertung aus Stufe 2 (für Attribute der Standorte)
	let lastEval = $state<import('../wind/types').Evaluation | null>(null);
	$effect(() => {
		const off = client?.on((m) => {
			if (m.type === 'wind-eval') lastEval = m.eval;
			if (m.type === 'wind-progress') lastEval = m.progress.evaluation;
		});
		return () => off?.();
	});

	async function run(label: string, fn: () => Promise<void>) {
		busy = label;
		open = false;
		try {
			await fn();
		} catch (e) {
			alert(`${label} fehlgeschlagen: ${e}`);
		} finally {
			busy = '';
		}
	}

	const geojson = () =>
		run('GeoJSON', async () => {
			download(jsonBlob(polygonsToGeoJSON(await restFeatures())), `labor_restflaechen_${stamp()}.geojson`);
			if (st.edits.length) download(jsonBlob(polygonsToGeoJSON(editFeatures())), `labor_aenderungen_${stamp()}.geojson`);
			if (st.turbines.length) download(jsonBlob(pointsToGeoJSON(turbineFeatures())), `labor_windraeder_${stamp()}.geojson`);
		});

	const shapefile = () =>
		run('Shapefile', async () => {
			const files = {
				...shapefilePolygons('restflaechen', await restFeatures()),
				...(st.edits.length ? shapefilePolygons('aenderungen', editFeatures()) : {}),
				...(st.turbines.some((t) => !t.existing) ? shapefilePoints('windraeder', turbineFeatures()) : {})
			};
			download(zip(files), `labor_${stamp()}.zip`);
		});

	const saveScenario = () => run('Szenario', async () => download(jsonBlob(getScenario()), `labor_szenario_${stamp()}.json`));

	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		await run('Öffnen', async () => onOpen(JSON.parse(await f.text())));
		(e.currentTarget as HTMLInputElement).value = '';
	}

	function paramLines(): string[] {
		const a = st.params.abstand;
		const fmtA = (k: keyof typeof a, d: string) => (a[k] === null ? d : `${a[k]} m`);
		const off = meta.fest.filter((f) => f.ausschluss && st.params.fest[f.key] === false).map((f) => f.label);
		const lines = [
			`Siedlungsabstand ${fmtA('siedlung', 'Vorgabe je Land')}, Häuser im Grünen ${fmtA('hig', '750 m')}, Gebäude ${fmtA('gebaeude', '25 m')}`,
			`${st.edits.length} eigene Änderungen${off.length ? `; abgeschaltet: ${off.join(', ')}` : ''}`
		];
		if (result) lines.push(`Restfläche ${result.restKm2.toFixed(2)} km² (Vorgabe ${result.refKm2.toFixed(2)} km²)`);
		if (st.stage === 'wind' && lastEval)
			lines.push(`${lastEval.count} Windräder, ${lastEval.mw.toFixed(1)} MW, netto ${lastEval.netGWh.toFixed(1)} GWh/a, Nachlaufverlust ${lastEval.lossPct.toFixed(1)} %`);
		return lines;
	}

	function decorate(ctx: CanvasRenderingContext2D, s: number) {
		const u = (n: number) => n * s;
		const font = "'DM Sans', system-ui, sans-serif";
		// Nordpfeil (Karte ist nicht gedreht)
		const nx = u(30);
		const ny = u(30);
		ctx.fillStyle = 'rgba(255,255,255,0.9)';
		ctx.beginPath();
		ctx.arc(nx, ny + u(6), u(18), 0, Math.PI * 2);
		ctx.fill();
		ctx.fillStyle = '#111';
		ctx.beginPath();
		ctx.moveTo(nx, ny - u(8));
		ctx.lineTo(nx + u(7), ny + u(12));
		ctx.lineTo(nx, ny + u(7));
		ctx.lineTo(nx - u(7), ny + u(12));
		ctx.closePath();
		ctx.fill();
		ctx.font = `700 ${u(10)}px ${font}`;
		ctx.textAlign = 'center';
		ctx.fillText('N', nx, ny + u(22));
		ctx.textAlign = 'left';
		// Maßstab: Meter je CSS-Pixel in der Bildmitte
		const c = map.getCenter();
		const mpp = (40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
		const nice = [100, 200, 500, 1000, 2000, 5000, 10000].find((m) => m / mpp > 80) ?? 10000;
		const len = u(nice / mpp);
		const sx = u(16);
		const sy = ctx.canvas.height - u(70);
		ctx.fillStyle = 'rgba(255,255,255,0.9)';
		ctx.fillRect(sx - u(6), sy - u(16), len + u(60), u(26));
		ctx.fillStyle = '#111';
		ctx.fillRect(sx, sy, len, u(4));
		ctx.font = `${u(10)}px ${font}`;
		ctx.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, sx + len + u(6), sy + u(5));
		// Legende und Parameter oben rechts
		const items: [string, string][] =
			st.stage === 'wind'
				? [
						['#1ea046', 'Potenzialfläche, windstark'],
						['#b4b4b4', 'Potenzialfläche, zu wenig Wind'],
						['#c81e3c', 'Windrad (Farbe nach Nachlaufverlust)']
					]
				: st.params.view === 'diff'
					? [
							['#00be5a', 'gewonnene Restfläche'],
							['#dc1e1e', 'verlorene Restfläche']
						]
					: [
							['#1ea046', 'Restfläche'],
							[css(srcRgbaForFamily('siedlung'), 1), 'Quelle Siedlung'],
							[css(srcRgbaForFamily('hig'), 1), 'Quelle Häuser im Grünen'],
							[css(srcRgbaForFamily('gebaeude'), 1), 'Quelle Gebäude'],
							[css(srcRgbaForFamily('nichtwohn'), 1), 'Quelle Nicht-Wohn-Hüllen'],
							[css(srcRgbaForFamily('seilbahn_geb'), 1), 'Quelle Seilbahn-Gebäude'],
							['#5082e1', 'Siedlungsabstand'],
							['#f58c32', 'Häuser im Grünen'],
							['#8c50c8', 'Gebäude'],
							['#c81e3c', 'eigener Ausschluss'],
							['#6e6e6e', 'Verkehr, Leitungen, Militär, Luftfahrt'],
							['#469650', 'Natur'],
							['#aa916e', 'Gelände, Wind, Wasser']
						];
		const lines = paramLines();
		ctx.font = `${u(10)}px ${font}`;
		const w = Math.max(...items.map(([, t]) => ctx.measureText(t).width + u(22)), ...lines.map((l) => ctx.measureText(l).width)) + u(16);
		const h = u(22) + items.length * u(14) + u(8) + lines.length * u(13) + u(8);
		const lx = ctx.canvas.width - w - u(10);
		const ly = u(10);
		ctx.fillStyle = 'rgba(255,255,255,0.92)';
		ctx.fillRect(lx, ly, w, h);
		ctx.fillStyle = '#111';
		ctx.font = `700 ${u(11)}px ${font}`;
		ctx.fillText(`Labor · ${new Date().toLocaleDateString('de-AT')}`, lx + u(8), ly + u(15));
		ctx.font = `${u(10)}px ${font}`;
		let y = ly + u(22);
		for (const [col, t] of items) {
			ctx.fillStyle = col;
			ctx.fillRect(lx + u(8), y + u(2), u(10), u(9));
			ctx.fillStyle = '#111';
			ctx.fillText(t, lx + u(24), y + u(10));
			y += u(14);
		}
		y += u(8);
		ctx.fillStyle = '#333';
		for (const l of lines) {
			ctx.fillText(l, lx + u(8), y + u(9));
			y += u(13);
		}
	}

	const imageOpts = () => ({
		brand: 'Winddashboard Labor – eigene Annahmen, keine amtliche Auswertung',
		credits: [`Daten: Abschichtung ${meta.band_schema}`, '© OpenStreetMap-Mitwirkende, OpenFreeMap', 'Luftbild (falls gezeigt): basemap.at'],
		filename: ''
	});

	const png = () =>
		run('Kartenbild', async () => {
			const canvas = await renderMapImage(map, imageOpts(), decorate);
			const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), 'image/png'));
			download(blob, `labor_karte_${stamp()}.png`);
		});
	const pdf = () =>
		run('PDF', async () => {
			const canvas = await renderMapImage(map, imageOpts(), decorate);
			const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', 0.92));
			download(pdfFromJpeg(new Uint8Array(await blob.arrayBuffer()), canvas.width, canvas.height), `labor_karte_${stamp()}.pdf`);
		});
</script>

<div class="menu" class:inline>
	{#if !inline}<button class="trigger" onclick={() => (open = !open)}>{busy ? `${busy} …` : 'Export ▾'}</button>{/if}
	{#if inline && busy}<p class="busy">{busy} …</p>{/if}
	{#if open || inline}
		<div class="pop" role="menu">
			{#if !openOnly}
				<button onclick={geojson}>Flächen als GeoJSON</button>
				<button onclick={shapefile}>Flächen als Shapefile (ZIP, EPSG:31287)</button>
				<button onclick={png}>Kartenbild PNG</button>
				<button onclick={pdf}>Kartenbild PDF</button>
				<hr />
				<button onclick={saveScenario}>Szenario speichern (JSON)</button>
			{/if}
			<button onclick={() => fileInput.click()}>JSON öffnen …</button>
		</div>
	{/if}
	<input bind:this={fileInput} type="file" accept=".json,application/json" hidden onchange={onFile} />
</div>

<style>
	.menu {
		position: relative;
	}
	.trigger {
		border: 1px solid #c5c9d6;
		background: #fff;
		border-radius: 6px;
		padding: 0.2rem 0.6rem;
		cursor: pointer;
		font-size: 0.85rem;
	}
	.pop {
		position: absolute;
		right: 0;
		top: calc(100% + 4px);
		background: #fff;
		border: 1px solid #d8dbe4;
		border-radius: 6px;
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.14);
		display: grid;
		min-width: 260px;
		max-width: calc(100vw - 16px);
		max-height: calc(100dvh - 64px);
		overflow-y: auto;
		z-index: 20;
		padding: 0.25rem 0;
	}
	.pop button {
		background: none;
		border: 0;
		text-align: left;
		padding: 0.35rem 0.8rem;
		cursor: pointer;
		font-size: 0.85rem;
	}
	.pop button:hover {
		background: #f1f3f8;
	}
	.inline .pop {
		position: static;
		box-shadow: none;
		border: 0;
		min-width: 0;
		max-width: none;
		max-height: none;
		padding: 0;
	}
	.inline .pop button {
		min-height: 44px;
		border-bottom: 1px solid #f1f5f9;
		padding: 0.5rem 0.9rem;
		font-size: 14px;
	}
	.busy {
		margin: 0.4rem 0.9rem;
		color: #64748b;
	}
	hr {
		border: 0;
		border-top: 1px solid #eceef3;
		margin: 0.2rem 0;
	}
</style>
