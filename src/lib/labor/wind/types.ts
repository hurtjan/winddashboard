/** Typen für Stufe 2 und 3 (Windradlabor, Ökonomie). */

export interface Turbine {
	id: string;
	/** EPSG:31287 */
	x: number;
	y: number;
	/** Vom Optimierer nicht bewegen */
	locked: boolean;
	/** Bestandsanlage aus OSM: immer fix, zählt nicht zum eigenen Park */
	existing?: boolean;
}

export type WakeModel = 'gauss' | 'jensen';
/** Optimierungsverfahren: Zufall (Grundlinie), ein Raster, viele Raster, viele Raster + Abkühlen */
export type Method = 'zufall' | 'gierig' | 'starts' | 'starts_abkuehlen';
/** Schrittweise: ganzes Verfahren, nur Startbelegung, nur Abkühlen von der jetzigen Anordnung */
export type OptimizeStep = 'alles' | 'start' | 'abkuehlen';
/** Ziel der Optimierung: in der Oberfläche immer 'kostendeckung' (die anderen Werte nur aus alten Szenarien und für Tests) */
export type Objective = 'ertrag' | 'kostendeckung' | 'anzahl';

export interface Economy {
	/** Mindestertrag in Volllaststunden */
	minFlh: number;
	/** Park-Fixkosten in Anlagen-Äquivalenten */
	fixShare: number;
	/** Anlagen näher als das bilden einen Park (m) */
	parkDistM: number;
}

export interface WindSettings {
	wake: WakeModel;
	/** Turbulenzintensität für das Gauß-Modell */
	ti: number;
	/** Mindestabstand in Rotordurchmessern: in Hauptwindrichtung (max.) / ohne Wind bzw. quer (min.) */
	spacingAlong: number;
	spacingAcross: number;
	/** Stufe 3: Abstände frei (nur technisches Minimum `minSpacingD`) */
	freeSpacing: boolean;
	minSpacingD: number;
	/** Windschwelle: mindestens dieser Anteil am Bruttoertrag des besten Standorts */
	windThreshold: number;
	/**
	 * Mindestabstand des Turms zum Rand der (ggf. auf Zonen zugeschnittenen)
	 * Fläche in m; fehlt/0 = aus. Gilt für Optimierer und Setzen.
	 */
	edgeMarginM?: number;
	/** Ganzer Rotor muss in der Fläche liegen (sonst nur der Turm) */
	rotorInside: boolean;
	/** Windrose drehen (Grad, im Uhrzeigersinn) */
	roseRotate: number;
	/** Hauptrichtung schärfen (>1) oder abflachen (<1); 1 = Daten */
	roseSharpen: number;
	/** Abschattung durch Gelände: Stärke 0..1 (0 = aus) */
	terrainStrength: number;
	/** Polygone (EPSG:31287): gesperrt nur für Windräder */
	blocked: [number, number][][][];
	/** Suchflächen: Optimierung nur darin (leer = überall) */
	search: [number, number][][][];
	objective: Objective;
	economy: Economy | null;
	/** Bestandsanlagen berücksichtigen (Abstand und Nachlauf): alle oder keine; Vorgabe alle */
	existingMode?: 'alle' | 'keine';
	/** Einzeln ignorierte Bestandsanlagen, Schlüssel existingKey(x, y) */
	ignoredExisting?: string[];
	/**
	 * Wie die Kostendeckung optimiert wird: 'ueberschuss' (Vorgabe) = Ertragswert
	 * minus Kosten (nimmt jede Fläche, die sich trägt); 'quote' = Kostendeckung
	 * selbst (Verhältnis, verwirft Flächen unter dem Durchschnitt).
	 */
	costObjective?: 'quote' | 'ueberschuss';
	/** Verfahren; Vorgabe 'starts_abkuehlen' */
	method?: Method;
	/**
	 * Überlagerung mehrerer Nachläufe; Vorgabe (seit 12/2026, auch wenn das Feld
	 * fehlt) quadratisch (PyWake SquaredSum), linear (LinearSum) als Option
	 */
	superposition?: 'linear' | 'quadratisch';
	/**
	 * Abstandsform; Vorgabe „rose“: d(φ) = min + (max − min) · w(φ) aus der Windrose
	 * (spacing.ts, max = spacingAlong, min = spacingAcross). „ellipse“ nach
	 * Hauptwindrichtung, „rechteck“ (längs ODER quer) nur als Option ohne Oberfläche.
	 */
	spacingRule?: 'rose' | 'ellipse' | 'rechteck';
	seed: number;
	/**
	 * Abstände beim Setzen von Hand erzwingen (Vorgabe, fehlt = an). Aus: Setzen
	 * auch an unzulässigen Stellen, solche Anlagen werden markiert; der
	 * Optimierer hält die Abstände immer ein und lässt fixierte stehen.
	 */
	enforceSpacing?: boolean;
	/** Platzierung nach Muster (fehlt = Vorgaben aus der Abstandsregel) */
	muster?: PatternSettings;
	/** Gewählte Flächen auf gewidmete Windkraftzonen zuschneiden (flaechenlabor.json `fest` Schlüssel `zonen`); fehlt = aus */
	zonen?: boolean;
	/** Reiter „Lärm“: Anzeige; Wind, Gelände und Bestand gelten auch für die Lärmgrenzen */
	noise?: NoiseSettings;
	/** Lärmgrenzen als Nebenbedingung des Optimierers (fehlt = aus) */
	laermGrenze?: NoiseLimitSettings;
	/** Reiter „Schatten“ (nur Anzeige) */
	shadow?: ShadowSettings;
}

export interface NoiseSettings {
	/** Wind in Nabenhöhe (m/s) für die Schallleistung; 10 = Volllast (107,8 dB(A)) */
	ws: number;
	/** Geländeabschirmung (Umweg über Geländekanten); Vorgabe an (Gutachten nach dem Interimsverfahren rechnen ohne) */
	gelaende: boolean;
	/**
	 * Pegel der Windräder, Hintergrund L95 ohne Windräder, „zusatz“ = wie viel
	 * lauter als der Hintergrund (beide brauchen hintergrund_l95.tif)
	 * oder Zuwachs durch die eigenen Windräder gegenüber dem Bestand allein
	 * (braucht „bestand“)
	 */
	anzeige: 'pegel' | 'zusatz' | 'zuwachs' | 'hintergrund';
	/** Bestandsanlagen (OSM, Typ unbekannt) mit Ersatzwerten einrechnen; fehlt = aus (bis 12/2026 an) */
	bestand?: boolean;
	/** Feld überall oder nur auf Siedlung/Häusern im Grünen; fehlt = 'feld' */
	ansicht?: RxAnsicht;
	/** Umrisse von Siedlung/Häusern im Grünen zeigen; fehlt = an */
	umrisse?: boolean;
}

export type RxAnsicht = 'feld' | 'quellen';

/** Regelmäßiges Raster („Muster setzen“): Abstände in m (null = aus der Abstandsregel), Winkel (null = nach Windrose) */
export interface PatternSettings {
	along: number | null;
	across: number | null;
	angle: number | null;
	stagger: boolean;
	/** Anzeige der Abstände in D oder m */
	unit?: 'D' | 'm';
}
export const DEFAULT_PATTERN: PatternSettings = { along: null, across: null, angle: null, stagger: true, unit: 'D' };

/** Ergebnis von „Muster setzen“ */
export interface PatternResult {
	turbines: Turbine[];
	evaluation: Evaluation;
	/** tatsächlich verwendetes Raster */
	along: number;
	across: number;
	angle: number;
	stagger: boolean;
	/** geprüfte Verschiebungen des Ursprungs */
	offsets: number;
}

/** Höchstpegel an Siedlung bzw. Häusern im Grünen (dB(A)), je an/aus */
export interface NoiseLimitSettings {
	siedlungAn: boolean;
	siedlung: number;
	higAn: boolean;
	hig: number;
}
export const DEFAULT_NOISE_LIMIT: NoiseLimitSettings = { siedlungAn: false, siedlung: 40, higAn: false, hig: 45 };

/** Lärm an Siedlung/HiG in der Bewertung (wie Reiter „Lärm“, nur Quellzellen in Reichweite) */
export interface NoiseEval {
	/** höchster Pegel je Kategorie (dB(A)), null ohne Empfänger mit Beitrag */
	siedlung: number | null;
	hig: number | null;
	/** Grenzen (null = aus) */
	limS: number | null;
	limH: number | null;
	/** Grenze bindet: Höchstpegel höchstens 0,5 dB darunter (oder darüber) */
	bindS: boolean;
	bindH: boolean;
	/** Empfängerzellen über der Grenze */
	overS: number;
	overH: number;
	/** Nur Optimierer: abgelehnte Schritte wegen der Grenze */
	rejectS?: number;
	rejectH?: number;
	/** Grenze schon durch fixierte Anlagen/Bestand überschritten (dort toleriert) */
	fixedOver?: boolean;
	/** Zahl der Empfängerzellen */
	cells: number;
}

/** Kennzahlen auf Siedlung und Häusern im Grünen (Quellen aus flaechenlabor.tif) */
export interface ImpactRx {
	/** je Schwelle: Siedlungsfläche darüber (km²) und Zahl der HiG-Cluster mit Höchstwert darüber */
	rows: { label: string; siedlungKm2: number; higN: number }[];
	/** am stärksten betroffene Flächen (höchster Wert, absteigend, höchstens 10) */
	top: { kind: 'siedlung' | 'hig'; max: number; ha: number; bbox: [[number, number], [number, number]]; at: [number, number] }[];
	siedlungKm2: number;
	higN: number;
	unit: string;
	/** Beschriftung je Fläche: Farbklasse ihres höchsten Werts, Lage (lon, lat), Größe (ha) */
	labels?: { kind: 'siedlung' | 'hig'; text: string; ha: number; max: number; at: [number, number] }[];
}

export const DEFAULT_NOISE: NoiseSettings = { ws: 10, gelaende: true, anzeige: 'pegel', bestand: false };
export const DEFAULT_SHADOW: ShadowSettings = { anzeige: 'stunden', bestand: false };

export interface ShadowSettings {
	/** Stunden im Jahr oder längster Tag (min/Tag) */
	anzeige: 'stunden' | 'minTag';
	/** Bestandsanlagen (OSM) mit Ersatzwerten einrechnen; fehlt = aus */
	bestand?: boolean;
	ansicht?: RxAnsicht;
	umrisse?: boolean;
}

/** Welche Bestandsanlagen gelten (wie in Abstand und Nachlauf): alle bis auf die ignorierten, oder keine */
export interface ExistingSel {
	mode: 'alle' | 'keine';
	ignored: string[];
}

export type ImpactKind = 'laerm' | 'schatten';

export interface ImpactStats {
	ms: number;
	/** Zellgröße (m) und Zahl der Zellen */
	cs: number;
	cells: number;
	/** Höchstwert im Feld (dB bzw. h/Jahr bzw. min/Tag) */
	max: number;
	/** Fläche über den Isolinienwerten (km²) */
	areaKm2: { level: number; km2: number }[];
	note?: string;
	/** eingerechnete Bestandsanlagen */
	exN?: number;
	/** Bestandsanlagen in Reichweite (auch wenn nicht eingerechnet), für die Bedienung */
	exAvail?: number;
	/** tatsächlich angezeigte Größe (z. B. Pegel statt Zuwachs, wenn kein Bestand) */
	anzeige?: NoiseSettings['anzeige'];
	/** Siedlung/Häuser im Grünen (fehlt, wenn keine Quellen im Gebiet) */
	rx?: ImpactRx;
}

export interface ImpactField {
	kind: ImpactKind;
	pieces: { corners: [number, number][]; width: number; height: number; rgba: Uint8ClampedArray }[];
	/** Isolinien in WGS84 (lon, lat) */
	/** strong: hervorgehobene Grenzlinie (40 dB(A), 30 h, 30 min) */
	lines: { level: number; label: string; strong?: boolean; coords: [number, number][][] }[];
	stats: ImpactStats;
}

export interface ImpactAt {
	kind: ImpactKind;
	/** Lärm: dB(A) (bei Anzeige „zuwachs“: Zuwachs in dB); Schatten: h/Jahr */
	value: number | null;
	/** Lärm, Anzeige „zuwachs“: Gesamtpegel dB(A) */
	total?: number | null;
	/** Lärm, Anzeige „zusatz“/„hintergrund“: Pegel der Windräder und Hintergrund L95 (dB(A)) */
	wea?: number | null;
	bg?: number | null;
	/** ΔL = Zusatz zum Hintergrund (dB) */
	delta?: number | null;
	/** Lärm: angezeigte Größe */
	anzeige?: NoiseSettings['anzeige'];
	/** Schatten: max. min/Tag */
	value2?: number | null;
	/** Beitrag je eigener Anlage (Lärm dB(A), Schatten h/Jahr), absteigend */
	parts: { id: string; v: number }[];
	/** nur eigene Anlagen (Lärm dB(A), Schatten h/Jahr), wenn Bestand eingerechnet */
	own?: number | null;
	/** Bestand zusammen (Lärm dB(A), Schatten h/Jahr) und Zahl der Bestandsanlagen im Umkreis */
	ex?: number | null;
	exN?: number;
	/** Quellart am Punkt (Siedlung bzw. Haus im Grünen), sonst fehlt */
	quelle?: 'siedlung' | 'hig';
}

export interface TurbineResult {
	id: string;
	grossMWh: number;
	netMWh: number;
	lossPct: number;
	flh: number;
	/** Standort zulässig? Sonst Grund */
	valid: boolean;
	reason?: string;
	/** alle unterschrittenen Abstände und Regeln mit Zahlen (nur bei unzulässigen Anlagen) */
	details?: string[];
	/** mittlere Windgeschwindigkeit in Nabenhöhe (Windatlas) */
	meanWs: number;
	/** Abschattungswinkel gegen die Hauptwindrichtung (Grad) */
	shelterDeg: number;
}

export interface EconomyResult {
	parks: number;
	coverage: number;
	/** Überschuss in Anlagen-Äquivalenten (Ertragswert minus Kosten) */
	surplus: number;
	/** Kurve: Anzahl → Kostendeckung und Zielwert (für die drei Voreinstellungen) und Ertrag */
	curve: { n: number; netGWh: number; coverage: [number, number, number]; score: [number, number, number] }[];
	bestRange: [number, number];
}

export interface Evaluation {
	turbines: TurbineResult[];
	count: number;
	mw: number;
	grossGWh: number;
	netGWh: number;
	lossPct: number;
	flh: number;
	mwPerKm2: number;
	areaKm2: number;
	economy: EconomyResult | null;
	/** Lärm an Siedlung/HiG (fehlt ohne Quellzellen) */
	noise?: NoiseEval;
	/** Neues Bild der zulässigen Fläche, nur wenn sich die Maske geändert hat */
	pieces?: { corners: [number, number][]; width: number; height: number; rgba: Uint8ClampedArray }[];
	mainDirDeg?: number;
}

export interface OptimizeProgress {
	turbines: Turbine[];
	evaluation: Evaluation;
	phase: string;
	elapsedMs: number;
	done: boolean;
	/** Streuung über die Starts: bester/schlechtester Nettoertrag (GWh) */
	spread: [number, number] | null;
	/** Abschluss einer Phase: eine Zeile fürs Protokoll */
	log?: string;
	/** Nur im letzten Fortschritt, wenn mehrere Lösungen verlangt: weitere, deutlich andere Lösungen (schlechter als die beste) */
	alternatives?: { turbines: Turbine[]; evaluation: Evaluation }[];
}

export interface WindInfo {
	/** Häufigkeit je 10°-Sektor (Daten, ohne Drehen/Schärfen) */
	freq: number[];
	ratio: number[];
	mainDirDeg: number;
	/** Bild der zulässigen, windstarken Fläche und der Lee-Zonen */
	pieces: { corners: [number, number][]; width: number; height: number; rgba: Uint8ClampedArray }[];
	areaKm2: number;
	turbine: { name: string; ratedKw: number; rotorM: number; hubM: number; source: string };
	meanWs: [number, number];
	/** Zuschnitt auf gewidmete Zonen (nur wenn eingeschaltet) */
	zone?: ZoneInfo;
}

/** Gewählte Fläche, davon in gewidmeten Windkraftzonen, je Land (AreaModel.zoneStats) */
export interface ZoneInfo {
	selKm2: number;
	zoneKm2: number;
	laender: { name: string; selKm2: number; zoneKm2: number; covered: boolean }[];
	hasBit: boolean;
	/** Umrisse der zugeschnittenen Fläche (EPSG:31287) */
	polys?: [number, number][][][];
}

/** Kennzahlen einer Variante (zum Zeitpunkt des Speicherns) */
export interface VariantMetrics {
	n: number;
	netGWh: number;
	lossPct: number;
	surplus: number | null;
	coverage: number | null;
	noiseS: number | null;
	noiseH: number | null;
}

/** Gespeicherte Belegung (Optimierungslauf, Muster oder Handbelegung) */
export interface Variant {
	id: string;
	/** A, B, C … (umbenennbar) */
	name: string;
	source: 'optimierer' | 'muster' | 'hand';
	created: string;
	/** eigene Anlagen (ohne Bestand) */
	turbines: Turbine[];
	/** Einstellungen in Kurzform */
	settings: string;
	/** fehlt nach dem Öffnen eines Links: wird neu gerechnet */
	metrics: VariantMetrics | null;
}

/** Schlüssel einer Bestandsanlage: auf Meter gerundete Koordinaten (EPSG:31287). */
export function existingKey(x: number, y: number): string {
	return `${Math.round(x)}|${Math.round(y)}`;
}
