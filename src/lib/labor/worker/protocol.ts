import type { CellRect, LaborMeta } from '../core/grid';
import type { ComputeResult, Edit, Params, PickSourceHit, Piece } from '../core/model';
import type { PatternResult, OptimizeStep, Turbine, WindSettings, Evaluation, OptimizeProgress, WindInfo, ImpactKind, ImpactField, ImpactAt, NoiseSettings, ShadowSettings, ExistingSel, ZoneInfo } from '../wind/types';

export type Request =
	| { type: 'init'; job: number; tifUrl: string; metaUrl: string }
	| { type: 'area'; job: number; win: CellRect; area: CellRect }
	| { type: 'compute'; job: number; params: Params; edits: Edit[] }
	| { type: 'polygons'; job: number; ids?: number[] }
	| { type: 'pick'; job: number; x: number; y: number }
	/** Quelle (oder HiG-NÖ-Zone) unter dem Punkt (EPSG:31287) als Polygone */
	| { type: 'pick-source'; job: number; x: number; y: number }
	| { type: 'wind-init'; job: number; ids: number[]; windTifUrl: string; rosesUrl: string; osmTurbines: [number, number][]; settings: WindSettings }
	| { type: 'wind-eval'; job: number; turbines: Turbine[]; settings: WindSettings }
	/** alts: Zahl der Lösungen (1–3); weitere kommen als `alternatives` im letzten Fortschritt */
	| { type: 'wind-optimize'; job: number; turbines: Turbine[]; settings: WindSettings; budgetMs: number; step?: OptimizeStep; alts?: number }
	/** Bewertung einer gespeicherten Variante (Kennzahlen; ändert die Anzeige nicht) */
	| { type: 'wind-metrics'; job: number; turbines: Turbine[]; settings: WindSettings }
	/** Platzierung nach Muster (regelmäßiges Raster, ohne Optimierung) */
	| { type: 'wind-pattern'; job: number; turbines: Turbine[]; settings: WindSettings }
	/** Windkarte (Global Wind Atlas 150 m) als Bild: mittlere Geschwindigkeit oder Bruttovolllaststunden */
	| { type: 'wind-layer'; job: number; mode: 'ms' | 'flh' }
	/** Wind an einem Punkt (EPSG:31287) für die Anzeige unter der Maus */
	| { type: 'wind-at'; job: number; x: number; y: number }
	/** Lärm- bzw. Schattenfeld der eigenen Anlagen (nur Anzeige); neuere Aufträge brechen ältere ab */
	| { type: 'impact-field'; job: number; kind: ImpactKind; turbines: Turbine[]; noise: NoiseSettings; shadow: ShadowSettings; existing?: ExistingSel; coarse?: boolean }
	/** Wert und Beitrag je Anlage an einem Punkt (EPSG:31287), zur letzten Rechnung */
	| { type: 'impact-at'; job: number; kind: ImpactKind; x: number; y: number }
	/** Umrisse von Siedlung und Häusern im Grünen (EPSG:31287), für Lärm/Schatten und das Lineal */
	| { type: 'rx-outlines'; job: number }
	/** Wie viel der gewählten Flächen in gewidmeten Windkraftzonen liegt */
	| { type: 'zone-info'; job: number; ids: number[] }
	| { type: 'cancel'; job: number };

export interface PolygonOut {
	id: number;
	ha: number;
	atEdge: boolean;
	/** Polygone in EPSG:31287, je Polygon Außenring + Löcher */
	polys: [number, number][][][];
}

export type Response =
	| { type: 'ready'; job: number; meta: LaborMeta }
	| { type: 'pick'; job: number; id: number }
	| { type: 'pick-source'; job: number; hit: PickSourceHit | null }
	| { type: 'loaded'; job: number; ms: number; cells: number }
	| { type: 'result'; job: number; result: ComputeResult }
	| { type: 'polygons'; job: number; polys: PolygonOut[] }
	| { type: 'wind-ready'; job: number; info: WindInfo }
	| { type: 'wind-eval'; job: number; eval: Evaluation }
	| { type: 'wind-progress'; job: number; progress: OptimizeProgress }
	| { type: 'wind-pattern'; job: number; result: PatternResult }
	| { type: 'wind-metrics'; job: number; eval: Evaluation }
	| { type: 'wind-layer'; job: number; pieces: Piece[]; min: number; max: number }
	| { type: 'wind-at'; job: number; ws: number | null; flh: number | null }
	/** field = null: abgebrochen (neuerer Auftrag) */
	| { type: 'impact-field'; job: number; field: ImpactField | null }
	/** Zwischenstand einer Lärm-/Schattenrechnung (z. B. Hintergrundkarte wird geladen) */
	| { type: 'impact-status'; job: number; text: string }
	| { type: 'impact-at'; job: number; at: ImpactAt }
	| { type: 'zone-info'; job: number; zone: ZoneInfo }
	| { type: 'rx-outlines'; job: number; siedlung: [number, number][][][]; hig: [number, number][][][] }
	| { type: 'error'; job: number; message: string };

/** Auftrag ohne Nummer (die vergibt der Client). */
export type RequestBody = Request extends infer R ? (R extends { job: number } ? Omit<R, 'job'> : never) : never;
