/**
 * Zustand des Labors: Stufe, Arbeitsgebiet, Edits, Parameter, Rückgängig-
 * Stapel. Alles, was zum Szenario gehört, lässt sich als JSON speichern und
 * wieder öffnen; „Teilen“ packt es in einen Link /flaechenlabor#s=… (share.ts).
 */
import type { CellRect } from './core/grid';
import type { Edit, FamilyKey, Params } from './core/model';
import { DEFAULT_NOISE, DEFAULT_NOISE_LIMIT, DEFAULT_SHADOW, type Turbine, type Variant, type WindSettings } from './wind/types';

export type Stage = 'select' | 'area' | 'wind';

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

export function defaultWindSettings(): WindSettings {
	return {
		wake: 'gauss',
		ti: 0.1,
		spacingAlong: 5,
		spacingAcross: 2,
		spacingRule: 'rose',
		freeSpacing: false,
		minSpacingD: 1,
		windThreshold: 0.85,
		rotorInside: false,
		edgeMarginM: 0,
		enforceSpacing: true,
		roseRotate: 0,
		roseSharpen: 1,
		terrainStrength: 0,
		blocked: [],
		search: [],
		objective: 'kostendeckung',
		economy: { minFlh: 2050, fixShare: 1.5, parkDistM: 1500 },
		superposition: 'quadratisch',
		costObjective: 'ueberschuss',
		method: 'starts_abkuehlen',
		existingMode: 'alle',
		ignoredExisting: [],
		seed: 1,
		zonen: false,
		noise: { ...DEFAULT_NOISE },
		laermGrenze: { ...DEFAULT_NOISE_LIMIT },
		shadow: { ...DEFAULT_SHADOW }
	};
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
	turbines: Turbine[];
	wind: WindSettings;
	quelle_sha256: string;
	/** Stufe beim Speichern (fehlt in alten Dateien = Flächenlabor) */
	stage?: 'area' | 'wind';
	/** Gespeicherte Varianten und die aktive (seit 12/2026; fehlen in alten Dateien) */
	variants?: Variant[];
	activeVariant?: string | null;
}

export class LaborState {
	stage = $state<Stage>('select');
	area = $state<CellRect | null>(null);
	edits = $state<Edit[]>([]);
	params = $state<Params>(defaultParams());
	selected = $state<number[]>([]);
	turbines = $state<Turbine[]>([]);
	wind = $state<WindSettings>(defaultWindSettings());
	/** Varianten des Windradlabors (Optimierungsläufe, Muster, Handbelegungen) */
	variants = $state<Variant[]>([]);
	activeVariant = $state<string | null>(null);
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
