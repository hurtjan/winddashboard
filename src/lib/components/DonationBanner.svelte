<script lang="ts">
	/**
	 * Spendenbanner wie in klimadashboard-core (sections/footer/DonationBanner.svelte),
	 * gestalterisch an diese Seite angepasst: weiße Karte mit Schatten wie die
	 * Suchleiste statt gelbem Balken, Farben aus --blue-dark.
	 *
	 * - Erscheint 10 s nach dem Laden, aber nie während der Story — dort startet
	 *   die Wartezeit erst, wenn die Story vorbei ist.
	 * - „nicht mehr anzeigen“ setzt ein Cookie für 7 Tage.
	 * - Spenden laufen über klimadashboard.org/donate; die UTM-Parameter zeigen
	 *   dort, dass die Spende vom Winddashboard kam.
	 *
	 * Rybbit-Ereignisse (gleiche Namen wie in core, variant = "winddashboard"):
	 *   - `Donation Banner Impression` { variant }
	 *   - `Donation Banner Click`      { variant, amount }
	 *   - `Donation Banner Dismiss`    { variant }
	 */
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import { page } from '$app/stores';
	import { storyComplete } from '$lib/stores/windStore';
	import { track } from '$lib/analytics';

	const COOKIE_NAME = 'hide_donation_banner';
	const DELAY_MS = 10_000;
	const VARIANT = 'winddashboard';
	const suggestedAmounts = [30, 50, 100, 200];
	const deductibleIn = 'Österreich und Deutschland';

	const paymentMethods = [
		{ src: '/payment/apple-pay.svg', label: 'Apple Pay' },
		{ src: '/payment/google-pay.svg', label: 'Google Pay' },
		{ src: '/payment/visa.svg', label: 'Visa' },
		{ src: '/payment/mastercard.svg', label: 'Mastercard' },
		{ src: '/payment/eps.svg', label: 'EPS' },
		{ src: '/payment/klarna.svg', label: 'Klarna' }
	];

	let amount = $state(50);
	let dismissed = $state(true); // bis das Cookie geprüft ist
	let delayPassed = $state(false);
	let impressionSent = false;

	// Auf der Startseite läuft zuerst die Story als Vollbild-Overlay.
	const inStory = $derived($page.url.pathname === '/' && !$storyComplete);
	const visible = $derived(!dismissed && delayPassed && !inStory);

	const donateHref = $derived(
		`https://klimadashboard.org/donate?amount=${amount}&utm_source=winddashboard&utm_medium=banner`
	);

	onMount(() => {
		dismissed = document.cookie.split('; ').some((row) => row === `${COOKIE_NAME}=true`);
	});

	// Wartezeit erst starten, wenn der Banner überhaupt erscheinen dürfte.
	$effect(() => {
		if (dismissed || inStory || delayPassed) return;
		const timer = setTimeout(() => (delayPassed = true), DELAY_MS);
		return () => clearTimeout(timer);
	});

	// Nur tatsächlich angezeigte Banner zählen.
	$effect(() => {
		if (visible && !impressionSent) {
			impressionSent = true;
			track('Donation Banner Impression', { variant: VARIANT });
		}
	});

	function hideForever() {
		dismissed = true;
		track('Donation Banner Dismiss', { variant: VARIANT });
		const expires = new Date();
		expires.setDate(expires.getDate() + 7);
		document.cookie = `${COOKIE_NAME}=true; expires=${expires.toUTCString()}; path=/; SameSite=Lax`;
	}
</script>

{#if visible}
	<!--
		z-30: über Karte und Suchleiste (z-20), unter den Dialogen des
		Inspectors (z-40/50) und der Lightbox (z-200).
	-->
	<aside
		in:fly={{ y: 40, duration: 300 }}
		out:fly={{ y: 40, duration: 200 }}
		class="fixed inset-x-0 bottom-0 z-30 sm:px-6 sm:pb-4 pointer-events-none"
		aria-label="Spendenaufruf"
	>
		<div
			class="relative max-w-4xl mx-auto bg-white border-t sm:border border-slate-200 sm:rounded-2xl px-4 sm:px-6 pt-4 pb-5 pointer-events-auto"
			style="box-shadow: 0 -2px 24px rgba(0,0,0,0.13);"
		>
			<button
				type="button"
				class="absolute top-2 right-2 w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer sm:w-auto sm:px-3 sm:gap-1"
				onclick={hideForever}
			>
				<span class="hidden sm:inline text-sm">nicht mehr anzeigen</span>
				<span class="sr-only sm:hidden">Spendenaufruf nicht mehr anzeigen</span>
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
					<path d="M18 6L6 18M6 6l12 12" />
				</svg>
			</button>

			<h2
				class="font-bold text-lg sm:text-xl leading-tight pr-10 sm:pr-44 text-balance"
				style="color: var(--blue-dark);"
			>
				Deine Spende für Daten &amp; Fakten zur Windkraft
			</h2>
			<p class="mt-1.5 text-sm sm:text-base leading-snug text-slate-700 max-w-3xl">
				Uns ist wichtig, dass unsere Projekte
				<strong class="font-semibold text-slate-900">kostenlos, werbefrei und unabhängig</strong>
				bleiben. Möglich ist das nur, weil Menschen wie du uns direkt unterstützen. Deine Spende
				ermöglicht
				<strong class="font-semibold text-slate-900">neue Projekte und regelmäßige Datenupdates</strong>.
				Danke, dass du dabei bist. –
				<a
					href="https://klimadashboard.org"
					target="_blank"
					rel="noopener"
					class="underline underline-offset-2 hover:text-slate-900">Team Klimadashboard</a
				>
			</p>

			<div class="flex flex-wrap items-center gap-2 mt-3">
				<div class="flex flex-wrap gap-1.5" role="group" aria-label="Betrag wählen">
					{#each suggestedAmounts as amt (amt)}
						<button
							type="button"
							class="px-3 py-1.5 rounded-full text-sm font-semibold transition-colors cursor-pointer"
							style={amount === amt
								? 'background: var(--blue-dark); color: white;'
								: 'background: #eef3ff; color: var(--blue-dark);'}
							aria-pressed={amount === amt}
							onclick={() => (amount = amt)}
						>
							€{amt}
						</button>
					{/each}
				</div>
				<a
					href={donateHref}
					target="_blank"
					rel="noopener"
					class="donate-cta inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold text-white transition-colors"
					onclick={() => track('Donation Banner Click', { variant: VARIANT, amount })}
				>
					Jetzt spenden
					<svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M17 8l4 4m0 0l-4 4m4-4H3" />
					</svg>
				</a>
				<!-- Reiner Text mit Symbol, kein Pill: soll nicht wie ein zweiter Knopf wirken. -->
				<p
					class="inline-flex items-center gap-1 text-sm font-semibold text-slate-700 leading-tight"
					title="In {deductibleIn} steuerlich absetzbar"
				>
					<svg class="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<circle cx="12" cy="12" r="9" /><path d="M8.5 12l2.5 2.5l4.5 -4.5" />
					</svg>
					steuerlich absetzbar<span class="sr-only"> in {deductibleIn}</span>
				</p>
				<ul class="flex flex-wrap items-center gap-1.5" aria-label="Akzeptierte Zahlungsarten">
					{#each paymentMethods as method (method.src)}
						<li>
							<img src={method.src} alt={method.label} loading="lazy" class="h-[22px] w-auto opacity-80" />
						</li>
					{/each}
				</ul>
			</div>
		</div>
	</aside>
{/if}

<style>
	.donate-cta {
		background: var(--blue-sky-ink);
	}
	.donate-cta:hover {
		background: var(--blue-dark);
	}
</style>
