import type { CellRect, LaborMeta } from '../core/grid';
import type { ComputeResult, Edit, Params, PickSourceHit } from '../core/model';

export type Request =
	| { type: 'init'; job: number; tifUrl: string; metaUrl: string }
	| { type: 'area'; job: number; win: CellRect; area: CellRect }
	| { type: 'compute'; job: number; params: Params; edits: Edit[] }
	| { type: 'polygons'; job: number; ids?: number[] }
	| { type: 'pick'; job: number; x: number; y: number }
	/** Quelle (oder HiG-NÖ-Zone) unter dem Punkt (EPSG:31287) als Polygone */
	| { type: 'pick-source'; job: number; x: number; y: number }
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
	| { type: 'error'; job: number; message: string };

/** Auftrag ohne Nummer (die vergibt der Client). */
export type RequestBody = Request extends infer R ? (R extends { job: number } ? Omit<R, 'job'> : never) : never;
