import type { EditKind, FamilyKey } from '../core/model';

/** Aktives Zeichenwerkzeug einer Legendenzeile. */
export interface ToolSpec {
	kind: EditKind;
	/** add/remove: Quellfamilie */
	family?: FamilyKey;
	/** release: nur dieses feste Kriterium */
	fest?: string;
}

export const sameTool = (a: ToolSpec | null, b: ToolSpec | null) =>
	!!a && !!b && a.kind === b.kind && a.family === b.family && a.fest === b.fest;
