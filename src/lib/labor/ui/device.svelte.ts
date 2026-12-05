/**
 * Zwei unabhängige Bedingungen fürs Labor:
 * - narrow: schmaler Bildschirm (< 900 px) → anderes Layout (Bottom Sheet)
 * - touch:  Finger als Eingabe (grober Zeiger oder Touch-Ereignisse), jede
 *           Breite → andere Bedienung (größere Ziele, Moduswahl, Knöpfe statt Tasten)
 * Desktop mit Maus: beide false, alles wie bisher.
 */
const NARROW_Q = '(max-width: 899.98px)';

class Device {
	narrow = $state(false);
	touch = $state(false);
	/** navigator.deviceMemory ≤ 4 GB (nur wo der Browser es meldet) */
	lowMem = $state(false);
	/** niedriger Bildschirm (Telefon quer): Sheet startet zugeklappt */
	get short() {
		return typeof window !== 'undefined' && window.innerHeight < 560;
	}
	/** Höhe des Bottom Sheets in px (0 = keins), für Kartenränder und Hinweise */
	sheetPx = $state(0);
}

export const device = new Device();

/** Zeitpunkt der letzten Touch-Berührung: Maus-Ersatzereignisse danach ignorieren. */
let lastTouch = 0;
export const fromTouch = () => performance.now() - lastTouch < 900;

if (typeof window !== 'undefined') {
	const nq = window.matchMedia(NARROW_Q);
	device.narrow = nq.matches;
	nq.addEventListener('change', (e) => (device.narrow = e.matches));
	const cq = window.matchMedia('(any-pointer: coarse)');
	device.touch = cq.matches || (navigator.maxTouchPoints ?? 0) > 0;
	cq.addEventListener('change', (e) => (device.touch = e.matches || device.touch));
	const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	device.lowMem = typeof mem === 'number' && mem <= 4;
	const mark = () => {
		lastTouch = performance.now();
		if (!device.touch) device.touch = true;
	};
	window.addEventListener('touchstart', mark, { capture: true, passive: true });
	window.addEventListener('touchend', mark, { capture: true, passive: true });
}

/** Größtes Arbeitsgebiet: am Telefon/Tablet oder mit wenig Speicher kleiner. */
export const maxAreaKm2 = () => (device.touch || device.lowMem ? 200 : 400);
/** Vorgabe der Rechenzeit der Optimierung (ms). */
export const defaultBudgetMs = () => (device.touch || device.lowMem ? 3000 : 8000);
