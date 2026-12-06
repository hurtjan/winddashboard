/**
 * Was ein Tippen (Finger) auf der Karte im Windradlabor tut. Reine
 * Entscheidung ohne Karte, damit sie testbar ist (WindStage.svelte bindTouch).
 *
 * Setzen gilt, wenn der Modus „Setzen“ gewählt ist ODER „Selbst setzen“ im
 * Bereich „Platzieren“ eingeschaltet ist (beides derselbe Zustand; früher
 * schaltete der Knopf nur `placing` um, das Tippen fragte aber nur den
 * Modus ab – am Handy setzte „Selbst setzen“ deshalb nichts).
 */
export type TapMode = 'setzen' | 'auswahl' | 'flaechen' | 'bestand' | 'messen';
export type TapAction = 'messen' | 'wert' | 'bestand' | 'flaeche' | 'auswaehlen' | 'setzen' | 'leer';

export function tapAction(o: {
	measuring: boolean;
	/** Reiter Lärm/Schatten offen */
	impactTab: boolean;
	tmode: TapMode;
	placing: boolean;
	/** eigene Anlage unter dem Finger */
	own: boolean;
}): TapAction {
	if (o.measuring) return 'messen';
	// Lärm/Schatten: Tippen zeigt den Wert, auf einer Anlage wählt es sie aus
	if (o.impactTab) return o.own ? 'auswaehlen' : 'wert';
	if (o.tmode === 'bestand') return 'bestand';
	if (o.tmode === 'flaechen') return 'flaeche';
	if (o.own) return 'auswaehlen';
	if (o.tmode === 'setzen' || o.placing) return 'setzen';
	return 'leer';
}
