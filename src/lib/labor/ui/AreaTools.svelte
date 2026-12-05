<script lang="ts" module>
	/** Auf-/Zu-Zustand von „Weitere Kriterien“, solange die Seite offen ist (überlebt Tab-/Layoutwechsel) */
	const ui = $state({ more: false });
</script>

<script lang="ts">
	import type { LaborMeta } from '../core/grid';
	import type { Edit, EditKind, FamilyKey } from '../core/model';
	import { sameTool, type ToolSpec } from './tools';
	import type { LaborState } from '../state.svelte';
	import { EIGEN_RGBA, bandForFamily, bandForFest, srcRgbaForFamily, swatch } from './palette';
	import { BAND_GROUPS } from '$lib/config/bands';

	let {
		st,
		meta,
		tool,
		toolBuffer = $bindable(),
		onTool,
		onDelete,
		onLeave,
		onCollapse
	}: {
		st: LaborState;
		meta: LaborMeta;
		tool: ToolSpec | null;
		toolBuffer: number;
		onTool: (t: ToolSpec | null) => void;
		onDelete: (id: string) => void;
		onLeave: () => void;
		/** Desktop: Leiste einklappen */
		onCollapse?: () => void;
	} = $props();

	const FAM_LABEL: Record<FamilyKey, string> = {
		siedlung: 'Siedlung (Wohnbauland)',
		hig: 'Häuser im Grünen',
		nichtwohn: 'Nicht-Wohn-Hüllen',
		seilbahn_geb: 'Seilbahn-Gebäude',
		gebaeude: 'Sonstige Gebäude'
	};
	const SLIDERS: { key: FamilyKey; label: string; max: number; step: number }[] = [
		{ key: 'siedlung', label: 'Siedlung', max: 2000, step: 50 },
		{ key: 'hig', label: 'Häuser im Grünen', max: 1500, step: 50 },
		{ key: 'gebaeude', label: 'Sonstige Gebäude', max: 300, step: 25 },
		{ key: 'nichtwohn', label: 'Nicht-Wohn-Hüllen', max: 300, step: 25 },
		{ key: 'seilbahn_geb', label: 'Seilbahn-Gebäude', max: 300, step: 25 }
	];
	const KIND_LABEL: Record<EditKind, string> = {
		add: 'Quelle hinzugefügt',
		remove: 'Quelle entfernt',
		exclude: 'Eigener Ausschluss',
		release: 'Ausschluss aufgehoben'
	};
	const HINT = 'Zeichnen: Maus gedrückt halten und umfahren (Lasso) oder Punkte klicken · Esc beendet';
	const festLabel = (k: string) => meta.fest.find((f) => f.key === k)?.label ?? k;

	function defaultLabel(key: FamilyKey): string {
		if (key === 'siedlung') {
			const vals = [...new Set(Object.values(meta.siedlung_abstand_je_land))].sort((a, b) => a - b);
			return `Vorgabe: ${vals.map((v) => v.toLocaleString('de-AT')).join(' / ')} m je Land`;
		}
		const q = meta.quellen.find((x) => x.key === key);
		return `Vorgabe: ${(q?.abstand_m ?? 0).toLocaleString('de-AT')} m`;
	}
	function defaultShort(key: FamilyKey): string {
		if (key === 'siedlung') {
			const vals = [...new Set(Object.values(meta.siedlung_abstand_je_land))].sort((a, b) => a - b);
			return vals.map((v) => v.toLocaleString('de-AT')).join('/') + ' m';
		}
		return `${defaultValue(key).toLocaleString('de-AT')} m`;
	}
	function defaultValue(key: FamilyKey): number {
		if (key === 'siedlung') return meta.siedlung_abstand_grenze_m;
		return meta.quellen.find((x) => x.key === key)?.abstand_m ?? 0;
	}

	let dragging = false;
	/** Ein Schieberegler-Zug (oder eine Tastenfolge) = ein Rückgängig-Schritt. */
	function startSlide() {
		if (!dragging) st.checkpoint();
		dragging = true;
	}
	function endSlide() {
		dragging = false;
	}
	function setAbstand(key: FamilyKey, v: number) {
		st.params.abstand[key] = v;
	}
	function resetAbstand(key: FamilyKey) {
		st.checkpoint();
		st.params.abstand[key] = null;
	}

	// --- Legende wie im Dashboard (MapControlPanel, Detailansicht) ---------
	type Row = { key: string; label: string; color: string; src?: string; fam?: FamilyKey; fest?: string; eigen?: boolean };
	const LEG = $derived.by(() => {
		const fest = (g: string): Row[] =>
			meta.fest
				.filter((f) => f.ausschluss && f.gruppe === g)
				.map((f) => ({ key: f.key, fest: f.key, label: f.label, color: swatch(bandForFest(f.key, f.band)) }));
		const fams: Row[] = SLIDERS.map((s) => ({
			key: `fam:${s.key}`,
			label: s.label,
			fam: s.key,
			color: swatch(bandForFamily(s.key)),
			src: swatch(srcRgbaForFamily(s.key))
		}));
		const all = [...fams, ...fest('Mensch'), ...fest('Natur'), ...fest('Geografie')];
		const by = (k: string) => all.find((r) => r.key === k);
		// Oben: alles mit Regler, in dieser Reihenfolge (HiG-NÖ-Zonen direkt unter HiG)
		const topKeys = ['fam:siedlung', 'fam:hig', 'hig_noe', ...['hang', 'wind', 'hoehe'].filter((k) => TH[k])];
		const top = topKeys.map(by).filter((r): r is Row => !!r);
		const inTop = new Set(top.map((r) => r.key));
		const rest = [
			{ g: 'Mensch', label: BAND_GROUPS.human.label, color: BAND_GROUPS.human.color, text: '#c2410c', rows: [...fams, ...fest('Mensch')] },
			{ g: 'Natur', label: BAND_GROUPS.nature.label, color: BAND_GROUPS.nature.color, text: '#15803d', rows: fest('Natur') },
			{ g: 'Geografie', label: BAND_GROUPS.terrain.label, color: BAND_GROUPS.terrain.color, text: '#57534e', rows: fest('Geografie') }
		]
			.map((g) => ({ ...g, rows: g.rows.filter((r) => !inTop.has(r.key)) }))
			.filter((g) => g.rows.length > 0);
		const eigen: Row = { key: 'eigen', eigen: true, label: 'Eigene Ausschlüsse', color: swatch(EIGEN_RGBA) };
		return { top, rest, eigen, restCount: rest.reduce((n, g) => n + g.rows.length, 0) };
	});
	/** Eingeklappte Zeilen, die ausgeschaltet oder bearbeitet sind */
	const restChanged = $derived(LEG.rest.reduce((n, g) => n + g.rows.filter((r) => rowChanged(r)).length, 0));
	// Eigene Ausschlüsse sind immer „an“ (Ausschalten = Edits löschen bzw. ↺)
	const isOn = (r: Row) => (r.eigen ? true : r.fam ? !st.params.off?.[r.fam] : st.params.fest[r.key] !== false);
	function setRow(r: Row, on: boolean) {
		if (r.eigen) return;
		if (r.fam) st.params.off = { ...(st.params.off ?? {}), [r.fam]: !on };
		else st.params.fest[r.key] = on;
	}
	function toggleRow(r: Row) {
		if (r.eigen) return;
		st.checkpoint();
		setRow(r, !isOn(r));
	}
	function toggleGroup(rows: Row[]) {
		if (rows.every((r) => r.eigen)) return;
		st.checkpoint();
		const on = rows.every((r) => !isOn(r));
		for (const r of rows) setRow(r, on);
	}

	// --- Edits je Zeile und „zurück wie es war“ (↺) ------------------------
	const rowEdit = (r: Row) => (e: Edit) =>
		r.fam ? e.family === r.fam : r.fest ? e.kind === 'release' && e.fest === r.fest : r.eigen ? e.kind === 'exclude' || (e.kind === 'release' && !e.fest) : false;
	function rowChanged(r: Row): boolean {
		if (st.edits.some(rowEdit(r))) return true;
		if (r.fam) return st.params.abstand[r.fam] !== null || !!st.params.off?.[r.fam];
		if (r.fest) return st.params.fest[r.fest] === false || (TH[r.fest] && st.params[TH[r.fest].param] != null) === true;
		return false;
	}

	// --- Schwellen Hangneigung / Seehöhe / Windleistungsdichte (Bänder hang, hoehe_klasse25, pd) ---
	type Th = { param: 'hangMaxGrad' | 'hoeheMax' | 'windMin'; min: number; max: number; step: number; unit: string; def: number; text: (v: number) => string };
	const m2 = meta as LaborMeta & { hoehe_max_m?: number; hang_max_grad?: number; hoehe_klasse_m?: number; wind_min_w_m2?: number };
	// Neues Produkt: Bänder nach Namen; Übergang: altes sandbox.* (hoehe_klasse_m, pd_datei)
	// Bänder der Hauptdatei und der Zusatzdateien (`zusatz`, falls das Produkt geteilt ist)
	const alleBaender = [...(m2.baender ?? []), ...(m2.zusatz ?? []).flatMap((z) => z.baender)];
	const hasRaw = alleBaender.includes('hoehe_klasse25') && (m2.skalen?.hoehe_klasse25 != null || m2.hoehe_klasse_m != null);
	const hasPd = alleBaender.some((b) => b === 'pd' || b === 'pd150_dz') || !!(m2 as { pd_datei?: string }).pd_datei;
	const hoeheStep = m2.skalen?.hoehe_klasse25 ?? m2.hoehe_klasse_m ?? 25;
	const fmtN = (v: number) => v.toLocaleString('de-AT');
	const TH: Record<string, Th> = hasRaw
		? {
				hang: { param: 'hangMaxGrad', min: 5, max: 30, step: 1, unit: '°', def: m2.hang_max_grad ?? 15, text: (v) => `Hangneigung > ${fmtN(v)}°` },
				hoehe: { param: 'hoeheMax', min: 1000, max: 3000, step: hoeheStep, unit: ' m', def: m2.hoehe_max_m ?? 2500, text: (v) => `Seehöhe > ${fmtN(v)} m` }
			}
		: {};
	if (hasPd)
		TH.wind = {
			param: 'windMin',
			min: 100,
			max: 400,
			step: 5,
			unit: ' W/m²',
			def: Math.round((m2.wind_min_w_m2 ?? 160) / 5) * 5, // auf das Schieberaster
			text: (v) => `Windleistungsdichte < ${fmtN(v)} W/m² (150 m)`
		};
	const thVal = (k: string) => st.params[TH[k].param] ?? null;
	function setTh(k: string, v: number) {
		// Auf dem Vorgabewert genau den Produzentenwert nehmen (Wind: 159,497 statt 160)
		// Seehöhe auf der Vorgabe: festes Bit (Produzent dgm > T, Klassen können nur dgm ≥ T)
		if (k === 'hoehe' && v === TH[k].def) st.params.hoeheMax = null;
		else st.params[TH[k].param] = k === 'wind' && v === TH[k].def ? (m2.wind_min_w_m2 ?? v) : v;
	}
	function resetTh(k: string) {
		st.checkpoint();
		st.params[TH[k].param] = null;
	}
	/** Nur diese Zeile auf die Vorgabe: Edits weg, Abstand und Ein/Aus zurück. Ein Rückgängig-Schritt. */
	function resetRow(r: Row) {
		st.checkpoint();
		const f = rowEdit(r);
		st.edits = st.edits.filter((e) => !f(e));
		if (r.fam) {
			st.params.abstand[r.fam] = null;
			if (st.params.off?.[r.fam]) st.params.off = { ...st.params.off, [r.fam]: false };
		}
		if (r.fest) st.params.fest[r.fest] = true;
		if (r.fest && TH[r.fest]) st.params[TH[r.fest].param] = null;
		if (tool && ((r.fam && tool.family === r.fam) || (r.fest && tool.fest === r.fest) || (r.eigen && tool.kind === 'exclude'))) onTool(null);
	}
	function pick(t: ToolSpec) {
		onTool(sameTool(tool, t) ? null : t);
	}
	const rowTool = (r: Row) =>
		!!tool && ((!!r.fam && tool.family === r.fam) || (!!r.fest && tool.fest === r.fest) || (!!r.eigen && tool.kind === 'exclude'));
	function editText(e: Edit): string {
		if (e.kind === 'add' || e.kind === 'remove') return `${FAM_LABEL[e.family!]} ${e.kind === 'add' ? '＋' : '－'}`;
		if (e.kind === 'release') return e.fest ? `${festLabel(e.fest)} aufgehoben` : 'Alle Ausschlüsse aufgehoben';
		return `Eigener Ausschluss${e.buffer_m ? ` · ${e.buffer_m} m` : ''}`;
	}
</script>

<!-- Rückgängig/Wiederholen immer oben sichtbar (⌘Z / ⇧⌘Z) -->
<div class="undobar">
	<button disabled={!st.canUndo} onclick={() => st.undo()} title="Rückgängig (⌘Z / Strg+Z)" aria-label="Rückgängig">↶</button>
	<button disabled={!st.canRedo} onclick={() => st.redo()} title="Wiederholen (⇧⌘Z / Strg+Y)" aria-label="Wiederholen">↷</button>
	<span class="flex-1"></span>
	<button class="txt" onclick={() => st.resetToDefault()} title="Alle Änderungen zurücksetzen">Zur Vorgabe</button>
	{#if onCollapse}<button class="fold" onclick={onCollapse} title="Leiste einklappen" aria-label="Kriterien einklappen">‹</button>{/if}
</div>

<section class="legend">
	<!-- Wie die Detail-Legende in MapControlPanel: Klick auf Zeile oder Farbfeld schaltet aus/ein.
	     Rechts je Zeile: ＋/－ zeichnen, ↺ = nur diese Zeile zurück wie es war.
	     Oben die einstellbaren Kriterien (mit Regler), darunter eingeklappt alle übrigen. -->
	{#snippet groupHead(label: string, color: string, text: string, rows: Row[])}
		{@const allOff = rows.every((r) => !isOn(r))}
		{@const partial = !allOff && rows.some((r) => !isOn(r))}
		<button class="flex items-center gap-2 w-full mb-1.5 cursor-pointer" onclick={() => toggleGroup(rows)}>
			<span
				class="w-3 h-3 rounded-sm flex-shrink-0 border border-black/10"
				style="background:{allOff ? '#e2e8f0' : partial ? `linear-gradient(135deg,${color} 50%,#e2e8f0 50%)` : color};"
			></span>
			<span class="font-bold uppercase flex-1 text-left" style="font-size:11px;letter-spacing:0.12em;color:{allOff ? '#64748b' : text};">{label}</span>
		</button>
	{/snippet}
	{#snippet rows(list: Row[])}
		<div class="space-y-1 pl-1">
			{#each list as row (row.key)}
				{@render legRow(row)}
			{/each}
		</div>
	{/snippet}
	{#snippet legRow(row: Row)}
		{@const on = isOn(row)}
		{@const active = rowTool(row)}
		<div class="lrow flex items-start gap-1" class:active>
			<button
				class="flex items-start gap-2 flex-1 min-w-0 text-left {row.eigen ? 'cursor-default' : 'cursor-pointer'}"
				aria-pressed={on}
				title={row.eigen ? '' : on ? 'ausschalten' : 'einschalten'}
				onclick={() => toggleRow(row)}
			>
				<!-- Familie: außen Zone (hell), innen Quelle (dunkel) -->
				<span
					class="w-3 h-3 rounded-sm flex-shrink-0 mt-0.5 border border-black/10 inline-flex items-center justify-center"
					style="background:{on ? row.color : '#e2e8f0'};"
					>{#if row.src}<span class="srcdot" style="background:{on ? row.src : '#94a3b8'};"></span>{/if}</span
				>
				<span class="leading-tight flex-1" style="font-size:11px;color:{on ? '#4b5563' : '#64748b'};"
					>{row.fest && TH[row.fest] && thVal(row.fest) !== null ? TH[row.fest].text(thVal(row.fest)!) : row.label}</span
				>
				{#if row.fam && on}
					{@const v = st.params.abstand[row.fam]}
					<span class="leading-tight tabular-nums" style="font-size:11px;color:#1f2937;">{v === null ? defaultShort(row.fam) : `${v.toLocaleString('de-AT')} m`}</span>
				{/if}
			</button>
			<span class="ctl" class:show={active || rowChanged(row)}>
				{#if rowChanged(row)}
					<button class="ib" title="Zurück wie es war (nur diese Zeile)" aria-label="{row.label} zurücksetzen" onclick={() => resetRow(row)}>↺</button>
				{/if}
				{#if row.fam}
					<button class="ib" class:on={sameTool(tool, { kind: 'add', family: row.fam })} title="Fläche zeichnen, die als {row.label} zählt" aria-label="{row.label} hinzufügen" onclick={() => pick({ kind: 'add', family: row.fam })}>＋</button>
					<button class="ib" class:on={sameTool(tool, { kind: 'remove', family: row.fam })} title="Fläche zeichnen, in der {row.label} nicht mehr zählt" aria-label="{row.label} entfernen" onclick={() => pick({ kind: 'remove', family: row.fam })}>－</button>
				{:else if row.fest}
					<button class="ib" class:on={sameTool(tool, { kind: 'release', fest: row.fest })} title="Fläche zeichnen, in der „{row.label}“ nicht ausschließt" aria-label="{row.label} aufheben" onclick={() => pick({ kind: 'release', fest: row.fest })}>－</button>
				{:else if row.eigen}
					<button class="ib" class:on={tool?.kind === 'exclude'} title="Eigenen Ausschluss zeichnen" aria-label="Eigenen Ausschluss zeichnen" onclick={() => pick({ kind: 'exclude' })}>＋</button>
				{/if}
			</span>
		</div>
		{#if active}
			<div class="pl-5 pb-1">
				{#if tool?.kind === 'exclude'}
					<label class="flex items-center gap-1" style="font-size:11px;color:#4b5563;">
						Abstand um die Fläche <input class="num" type="number" min="0" max="2000" step="25" bind:value={toolBuffer} /> m
					</label>
				{/if}
				<p class="hint">{tool?.kind === 'add' ? 'Hinzufügen' : tool?.kind === 'remove' ? 'Entfernen' : tool?.kind === 'release' ? 'Aufheben' : 'Ausschließen'} · {HINT}</p>
			</div>
		{/if}
		{#if row.fest && TH[row.fest] && on}
			{@const th = TH[row.fest]}
			{@const v = thVal(row.fest)}
			<div class="pl-5 pb-1">
				<input
					class="w-full"
					type="range"
					min={th.min}
					max={th.max}
					step={th.step}
					value={v ?? th.def}
					style="accent-color:{row.color};height:14px;"
					aria-label="Grenze {row.label}"
					onpointerdown={startSlide}
					onpointerup={endSlide}
					onkeydown={startSlide}
					onkeyup={endSlide}
					oninput={(e) => setTh(row.fest!, +(e.currentTarget as HTMLInputElement).value)}
				/>
				<p class="leading-snug" style="font-size:11px;color:#64748b;">
					{#if v === null}Vorgabe: {fmtN(th.def)}{th.unit}{:else}<button class="link" onclick={() => resetTh(row.fest!)}>zur Vorgabe</button> · gilt einheitlich im Gebiet{/if}
				</p>
			</div>
		{/if}
		{#if row.fam && on}
			{@const s = SLIDERS.find((x) => x.key === row.fam)!}
			{@const v = st.params.abstand[s.key]}
			<div class="pl-5 pb-1">
				<input
					class="w-full"
					type="range"
					min="0"
					max={s.max}
					step={s.step}
					value={v ?? defaultValue(s.key)}
					style="accent-color:{row.color};height:14px;"
					aria-label="Abstand {s.label}"
					onpointerdown={startSlide}
					onpointerup={endSlide}
					onkeydown={startSlide}
					onkeyup={endSlide}
					oninput={(e) => setAbstand(s.key, +(e.currentTarget as HTMLInputElement).value)}
				/>
				<p class="leading-snug" style="font-size:11px;color:#64748b;">
					{#if v === null}{defaultLabel(s.key)}{:else}<button class="link" onclick={() => resetAbstand(s.key)}>zur Vorgabe</button> · gilt einheitlich im Gebiet{/if}
				</p>
			</div>
		{/if}
	{/snippet}

	<div class="space-y-3">
		<div>
			{@render groupHead('Einstellbare Kriterien', '#1e3689', '#1e3689', LEG.top)}
			<p class="key"><span class="w-3 h-3 rounded-sm border border-black/10 inline-flex items-center justify-center" style="background:{LEG.top[0].color};"><span class="srcdot" style="background:{LEG.top[0].src};"></span></span> dunkel = Quelle, hell = Abstand</p>
			{@render rows(LEG.top)}
		</div>
		<div>
			{@render groupHead('Eigene Flächen', swatch(EIGEN_RGBA), '#be185d', [LEG.eigen])}
			{@render rows([LEG.eigen])}
		</div>
		<div class="more">
			<button class="morehead" aria-expanded={ui.more} onclick={() => (ui.more = !ui.more)}>
				<span class="chev" class:open={ui.more}>▸</span>
				<span class="flex-1 text-left">Weitere Kriterien ({LEG.restCount})</span>
				{#if restChanged > 0}<span class="badge" title="In diesem Abschnitt ausgeschaltet oder bearbeitet">{restChanged} geändert</span>{/if}
			</button>
			{#if ui.more}
				<div class="space-y-3 pt-2">
					{#each LEG.rest as grp (grp.g)}
						<div>
							{@render groupHead(grp.label, grp.color, grp.text, grp.rows)}
							{@render rows(grp.rows)}
						</div>
					{/each}
				</div>
			{/if}
		</div>
	</div>
</section>

<section>
	<div class="ghead">Eigene Änderungen ({st.edits.length})</div>
	{#if st.edits.length === 0}
		<p class="help">Noch keine. Mit ＋ / － an den Zeilen oben Flächen zeichnen.</p>
	{/if}
	<ul class="edits">
		{#each st.edits as e, i (e.id)}
			<li>
				<span>{i + 1}. {editText(e)}</span>
				<button class="link" title="Änderung löschen" onclick={() => onDelete(e.id)}>✕</button>
			</li>
		{/each}
	</ul>
	<button class="link leave" onclick={onLeave}>Anderes Gebiet wählen</button>
</section>

<style>
	section {
		padding: 0.7rem 0.85rem;
		border-bottom: 1px solid #f1f5f9;
		font-size: 12px;
	}
	h3,
	.ghead {
		margin: 0 0 0.4rem;
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--blue-sky-ink, #0075a8);
	}
	.ghead {
		margin-top: 0.3rem;
	}
	.rows {
		display: grid;
		gap: 0.2rem;
		padding-left: 0.2rem;
		margin-bottom: 0.4rem;
	}
	.lbtn {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		width: 100%;
		background: none;
		border: 0;
		padding: 0.1rem 0;
		text-align: left;
		cursor: pointer;
		font-size: 12px;
		line-height: 1.25;
	}
	.lbtn:hover .lt {
		color: var(--text-dark, #1a1a2e) !important;
	}
	.sw {
		width: 12px;
		height: 12px;
		border-radius: 3px;
		flex-shrink: 0;
		margin-top: 1px;
		border: 1px solid rgba(0, 0, 0, 0.1);
	}
	.lt {
		flex: 1;
	}
	.lrow {
		margin-bottom: 0.25rem;
	}
	.slide {
		padding-left: 1.25rem;
	}
	.help {
		color: #6b7080;
		font-size: 0.78rem;
		margin: 0.35rem 0 0;
	}
	.slide input {
		width: 100%;
	}
	.val {
		color: #1f2937;
		font-size: 11px;
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}
	.sub {
		font-size: 0.74rem;
		color: #6b7080;
	}
	.undobar {
		position: sticky;
		top: 0;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.5rem 0.85rem;
		background: #fff;
		border-bottom: 1px solid #f1f5f9;
	}
	.undobar button {
		border: 1px solid #e2e8f0;
		background: #fff;
		border-radius: 8px;
		padding: 0.15rem 0.6rem;
		cursor: pointer;
		font-size: 15px;
		line-height: 1.2;
		color: #1e3689;
	}
	/* schmal: ↶ ↷ stehen schon in der Zeile des Sheets */
	:global(.labor.narrow) .undobar button:not(.txt) {
		display: none;
	}
	.undobar button.fold {
		padding: 0.15rem 0.45rem;
		color: #64748b;
	}
	.undobar button.txt {
		font-size: 12px;
		color: #334155;
	}
	.undobar button:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.lrow {
		border-radius: 6px;
	}
	.lrow.active {
		background: #eff6ff;
		box-shadow: 0 0 0 3px #eff6ff;
	}
	.ctl {
		display: flex;
		gap: 2px;
		opacity: 0;
		transition: opacity 0.15s;
	}
	.lrow:hover .ctl,
	.ctl.show,
	.ctl:focus-within {
		opacity: 1;
	}
	.ib {
		width: 18px;
		height: 18px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 1px solid #e2e8f0;
		border-radius: 5px;
		background: #fff;
		color: #334155;
		font-size: 11px;
		line-height: 1;
		cursor: pointer;
	}
	.ib:hover {
		background: #f1f5f9;
	}
	.ib.on {
		background: var(--blue-dark, #1e3689);
		border-color: var(--blue-dark, #1e3689);
		color: #fff;
	}
	.hint {
		font-size: 11px;
		color: #1e3689;
		margin: 0.15rem 0 0;
		line-height: 1.3;
	}
	.srcdot {
		width: 6px;
		height: 6px;
		border-radius: 1px;
		display: block;
	}
	.key {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin: -0.2rem 0 0.4rem 0.25rem;
		font-size: 10.5px;
		color: #64748b;
	}
	.num {
		width: 4.5em;
		border: 1px solid #e2e8f0;
		border-radius: 5px;
		padding: 0 0.25rem;
	}
	.more {
		border-top: 1px solid #f1f5f9;
		padding-top: 0.5rem;
	}
	.morehead {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		width: 100%;
		background: none;
		border: 0;
		padding: 0.2rem 0;
		cursor: pointer;
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--blue-sky-ink, #0075a8);
	}
	:global(.labor.touch) .morehead {
		min-height: 40px;
	}
	.chev {
		display: inline-block;
		transition: transform 0.15s;
	}
	.chev.open {
		transform: rotate(90deg);
	}
	.badge {
		font-size: 10px;
		letter-spacing: 0.02em;
		text-transform: none;
		font-weight: 600;
		background: #fef3c7;
		color: #92400e;
		border-radius: 9999px;
		padding: 0.05rem 0.45rem;
	}
	.edits {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.edits li {
		display: flex;
		justify-content: space-between;
		font-size: 0.8rem;
		padding: 0.15rem 0;
	}
	.link {
		background: none;
		border: 0;
		color: var(--blue-sky-ink, #0075a8);
		cursor: pointer;
		padding: 0;
		font-size: inherit;
	}
	.leave {
		margin-top: 0.7rem;
		display: block;
	}
</style>
