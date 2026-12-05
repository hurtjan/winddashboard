/** Nur für Tests: größere künstliche Gebiete (11 × 11 km) und typische Flächenformen. */
import { AreaModel } from '../core/model';
import type { LaborMeta } from '../core/grid';
import { ECONOMY_PRESETS } from './windmodel';
import type { WindSettings } from './types';

export function bigArea(N = 440): AreaModel {
  const meta = { schema: 't', quelle_sha256: '', band_schema: '', pixel_m: 25, width: 100000, height: 100000, origin: [100000, 600000],
    quellen: [{ bit: 0, key: 'siedlung', band: 'q', abstand_m: 1000, label: 'S' }], fest: [], referenz: [{ bit: 0, key: 'rest_roh', band: 'r' }],
    laender: { '3': 'NÖ' }, siedlung_abstand_je_land: { 'NÖ': 1200 }, siedlung_abstand_grenze_m: 1200 } as unknown as LaborMeta;
  const n = N * N;
  return new AreaModel(meta, { win: { c0: 3000, r0: 4000, c1: 3000 + N, r1: 4000 + N }, area: { c0: 3010, r0: 4010, c1: 3000 + N - 10, r1: 4000 + N - 10 },
    quellen: new Uint16Array(n), fest: new Uint16Array(n), land: new Uint16Array(n).fill(3), referenz: new Uint16Array(n) });
}
export function shapes(area: AreaModel): Record<string, Uint8Array> {
  const W = area.w; const mk = () => new Uint8Array(W * area.h);
  const rect = (m: Uint8Array, x0: number, y0: number, w: number, h: number) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) m[y * W + x] = 1; };
  const disk = (m: Uint8Array, cx: number, cy: number, ha: number) => { const r = Math.sqrt(ha * 16 / Math.PI); for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) m[y * W + x] = 1; };
  const compact = mk(); rect(compact, 150, 150, 126, 127);
  const stripEW = mk(); rect(stripEW, 60, 200, 320, 28);   // 8 km × 700 m, längs zum Hauptwind
  const stripNS = mk(); rect(stripNS, 200, 60, 28, 320);   // quer zum Hauptwind
  const small = mk(); disk(small, 80, 80, 20); disk(small, 200, 90, 50); disk(small, 340, 120, 100); disk(small, 120, 300, 150); disk(small, 330, 330, 80);
  return { kompakt_10km2: compact, streifen_OW_700m: stripEW, streifen_NS_700m: stripNS, klein_5x20_150ha: small };
}
const f = [0.02,0.02,0.02,0.02,0.02,0.02,0.02,0.02,0.02,0.02,0.02,0.02,0.025,0.03,0.035,0.04,0.035,0.03,0.025,0.025,0.025,0.03,0.035,0.045,0.06,0.07,0.075,0.07,0.06,0.045,0.035,0.025,0.02,0.02,0.02,0.02];
export const ROSE = { freq: f, ratio: f.map((_, k) => (k >= 24 && k <= 30 ? 1.15 : 0.92)) };
export const BASE: WindSettings = { wake: 'gauss', ti: 0.1, spacingAlong: 5, spacingAcross: 2, spacingRule: 'rose', freeSpacing: false, minSpacingD: 1, windThreshold: 0.85, rotorInside: false, roseRotate: 0, roseSharpen: 1, terrainStrength: 0, blocked: [], search: [], objective: 'kostendeckung', economy: ECONOMY_PRESETS.mittel, minMarginal: 0.9, method: 'starts_abkuehlen', existingMode: 'alle', ignoredExisting: [], seed: 1 };
