import { writable } from 'svelte/store';

/**
 * Gebietswahl für das Flächenlabor direkt auf der Dashboard-Karte: Der
 * Eintrag „Flächenlabor" in der Legende schaltet nur diesen Modus ein, die
 * Karte bleibt wie sie ist. Erst der Haken öffnet /flaechenlabor.
 */
export const laborSelect = writable<boolean>(false);

/**
 * Kartenausschnitt, mit dem die Dashboard-Karte nach „← Karte" aus dem Labor
 * startet (im gleichen Ausschnitt bleiben). Wird nach dem
 * Einpassen wieder geleert.
 */
export const laborReturnView = writable<{ center: [number, number]; zoom: number } | null>(null);
