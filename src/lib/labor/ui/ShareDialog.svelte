<script lang="ts">
	/**
	 * „Teilen“: baut den Link /flaechenlabor#s=… aus dem jetzigen Stand (nur auf
	 * Knopfdruck, die Adresse ändert sich nie laufend).
	 */
	import { base } from '$app/paths';
	import { encodeShare, type Shared } from '../share';

	let { getShared, onClose }: { getShared: () => Shared; onClose: () => void } = $props();

	const s0 = getShared();
	let withTurbines = $state(s0.stage === 'wind');
	const hasTurbines = s0.turbines.some((t) => !t.existing);
	let url = $state('');
	let copied = $state(false);
	let err = $state<string | null>(null);
	const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

	$effect(() => {
		const w = withTurbines;
		encodeShare(s0, w)
			.then((code) => (url = `${location.origin}${base}/flaechenlabor#s=${code}`))
			.catch((e) => (err = String(e)));
	});

	async function copy() {
		try {
			await navigator.clipboard.writeText(url);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			// Zwischenablage gesperrt: Text markieren, damit man ihn selbst kopieren kann
			(document.getElementById('labor-share-url') as HTMLTextAreaElement | null)?.select();
		}
	}
	async function share() {
		try {
			await navigator.share({ title: 'Winddashboard Labor', url });
		} catch {
			/* abgebrochen */
		}
	}
	const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
</script>

<svelte:window onkeydown={key} />

<button class="scrim" aria-label="Schließen" onclick={onClose}></button>
<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="labor-share-h">
	<div class="head">
		<h2 id="labor-share-h">Labor teilen</h2>
		<button class="x" aria-label="Schließen" onclick={onClose}>✕</button>
	</div>
	<p class="note">
		Der Link enthält Gebiet, Einstellungen und gezeichnete Flächen{withTurbines ? ' sowie die Windräder' : ''}. Wer ihn öffnet, sieht diesen
		Stand; Änderungen danach ändern den Link nicht.
	</p>
	{#if hasTurbines || s0.stage === 'wind'}
		<label class="chk"><input type="checkbox" bind:checked={withTurbines} /> Windräder mit teilen</label>
	{/if}
	{#if err}
		<p class="warn">Link konnte nicht erstellt werden: {err}</p>
	{:else}
		<textarea id="labor-share-url" readonly rows="4" value={url} onfocus={(e) => (e.currentTarget as HTMLTextAreaElement).select()}></textarea>
		<p class="len">{url.length.toLocaleString('de-AT')} Zeichen</p>
		{#if url.length > 8000}
			<p class="warn">Sehr langer Link – manche Apps kürzen ihn; alternativ Szenario als JSON speichern.</p>
		{/if}
		<div class="btns">
			<button class="primary" disabled={!url} onclick={copy}>{copied ? 'Kopiert ✓' : 'Kopieren'}</button>
			{#if canShare}<button class="sec" disabled={!url} onclick={share}>Teilen …</button>{/if}
		</div>
	{/if}
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.3);
		border: 0;
		z-index: 50;
	}
	.dlg {
		position: fixed;
		z-index: 51;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		width: min(480px, calc(100vw - 24px));
		max-height: calc(100dvh - 24px);
		overflow-y: auto;
		background: #fff;
		border-radius: 16px;
		box-shadow: 0 10px 40px rgba(0, 0, 0, 0.25);
		padding: 0.9rem 1rem 1rem;
		display: grid;
		gap: 0.55rem;
		font-size: 13px;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	h2 {
		margin: 0;
		font-size: 15px;
		color: var(--blue-dark, #1e3689);
	}
	.x {
		width: 36px;
		height: 36px;
		border: 0;
		background: none;
		font-size: 16px;
		color: #64748b;
		cursor: pointer;
	}
	.note {
		margin: 0;
		color: #4b5563;
	}
	.chk {
		display: flex;
		gap: 0.4rem;
		align-items: center;
	}
	textarea {
		width: 100%;
		font: 11px/1.35 ui-monospace, monospace;
		border: 1px solid #cbd5e1;
		border-radius: 8px;
		padding: 0.4rem;
		resize: vertical;
		word-break: break-all;
	}
	.len {
		margin: 0;
		color: #64748b;
		font-size: 12px;
	}
	.warn {
		margin: 0;
		color: #b45309;
	}
	.btns {
		display: flex;
		gap: 0.5rem;
	}
	.btns button {
		min-height: 40px;
		padding: 0 1rem;
	}
	.sec {
		border: 1px solid #cbd5e1;
		background: #fff;
		border-radius: 8px;
		cursor: pointer;
		font-size: 13px;
	}
</style>
