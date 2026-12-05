/**
 * Zustand des Labors: Stufe, Arbeitsgebiet, Edits, Parameter, Rückgängig-
 * Stapel. Alles, was zum Szenario gehört, lässt sich als JSON speichern und
 * wieder öffnen; „Teilen“ packt es in einen Link /flaechenlabor#s=… (share.ts).
 */
import type { CellRect } from './core/grid';
import type { Edit, FamilyKey, Params } from './core/model';

export type Stage = 'select' | 'area';

/** Größtes Arbeitsgebiet (km²). Plan: Start 400, nach dem Spike anpassen. */
export const MAX_AREA_KM2 = 400;
/** Rand um das Gebiet, aus dem Quellen hereinwirken (m) = größter Regler. */
export const MARGIN_M = 2000;

export const DEFAULT_ABSTAND: Record<FamilyKey, number | null> = {
	siedlung: null,
	hig: null,
	nichtwohn: null,
	seilbahn_geb: null,
	gebaeude: null
};

export function defaultParams(): Params {
	return { abstand: { ...DEFAULT_ABSTAND }, fest: {}, view: 'analyse' };
}

interface Snapshot {
	edits: Edit[];
	params: Params;
}

export interface Scenario {
	format: 'winddashboard-labor';
	version: 1;
	saved: string;
	area: CellRect;
	edits: Edit[];
	params: Params;
	selected: number[];
	/** Restflächen über ihren Beschriftungspunkt, weil Nummern sich ändern */
	selectedPoints: [number, number][];
	quelle_sha256: string;
}

export class LaborState {
	stage = $state<Stage>('select');
	area = $state<CellRect | null>(null);
	edits = $state<Edit[]>([]);
	params = $state<Params>(defaultParams());
	selected = $state<number[]>([]);
	private undoStack: Snapshot[] = [];
	private redoStack: Snapshot[] = [];
	canUndo = $state(false);
	canRedo = $state(false);

	private snap(): Snapshot {
		return { edits: $state.snapshot(this.edits) as Edit[], params: $state.snapshot(this.params) as Params };
	}
	private sync() {
		this.canUndo = this.undoStack.length > 0;
		this.canRedo = this.redoStack.length > 0;
	}
	/** Vor jeder Änderung aufrufen. */
	checkpoint() {
		this.undoStack.push(this.snap());
		if (this.undoStack.length > 200) this.undoStack.shift();
		this.redoStack = [];
		this.sync();
	}
	undo() {
		const s = this.undoStack.pop();
		if (!s) return;
		this.redoStack.push(this.snap());
		this.edits = s.edits;
		this.params = s.params;
		this.sync();
	}
	redo() {
		const s = this.redoStack.pop();
		if (!s) return;
		this.undoStack.push(this.snap());
		this.edits = s.edits;
		this.params = s.params;
		this.sync();
	}
	resetToDefault() {
		this.checkpoint();
		this.edits = [];
		this.params = defaultParams();
	}
	clearHistory() {
		this.undoStack = [];
		this.redoStack = [];
		this.sync();
	}
}
