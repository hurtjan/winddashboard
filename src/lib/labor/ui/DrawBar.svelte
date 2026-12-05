<script lang="ts">
	/**
	 * Zeichenleiste am Finger: ersetzt Doppelklick/Enter (Fertig), Rücktaste
	 * (Punkt zurück) und Esc (Abbrechen). Sitzt über dem Bottom Sheet.
	 */
	let {
		label,
		points,
		onFinish,
		onBack,
		onCancel
	}: { label: string; points: number; onFinish: () => void; onBack: () => void; onCancel: () => void } = $props();
</script>

<div class="drawbar" role="toolbar" aria-label="Zeichnen">
	<div class="t">
		<b>{label}</b>
		<span>{points ? `${points} Punkt${points === 1 ? '' : 'e'} · Tippen setzt weitere` : 'Mit einem Finger umfahren oder Punkte tippen · zwei Finger bewegen die Karte'}</span>
	</div>
	<div class="b">
		<button class="ok" disabled={points < 3} onclick={onFinish}>Fertig</button>
		<button disabled={!points} onclick={onBack}>Punkt zurück</button>
		<button onclick={onCancel}>Abbrechen</button>
	</div>
</div>

<style>
	.drawbar {
		position: fixed;
		left: max(8px, env(safe-area-inset-left));
		right: max(8px, env(safe-area-inset-right));
		bottom: calc(var(--sheet-h, 0px) + 10px + env(safe-area-inset-bottom));
		margin: 0 auto;
		max-width: 520px;
		z-index: 40;
		background: rgba(20, 24, 40, 0.92);
		color: #fff;
		border-radius: 14px;
		padding: 8px 10px;
		display: grid;
		gap: 6px;
		box-shadow: 0 4px 18px rgba(0, 0, 0, 0.25);
		font-size: 12px;
	}
	.t {
		display: grid;
		gap: 1px;
	}
	.t span {
		color: #cbd5e1;
		font-size: 11px;
	}
	.b {
		display: flex;
		gap: 6px;
	}
	.b button {
		flex: 1;
		min-height: 44px;
		border-radius: 10px;
		border: 1px solid rgba(255, 255, 255, 0.25);
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
		font-size: 13px;
		font-weight: 600;
	}
	.b button.ok {
		background: #16a34a;
		border-color: #16a34a;
	}
	.b button:disabled {
		opacity: 0.4;
	}
</style>
