// @code-analyzer — The curve's types, so a TypeScript test can call the module the harness calls
//
// A `.mjs` lib without a declaration file is `any` at every call site, and a test that passes because the checker gave
// up is the §128 defect one level up. The shapes here are the artifact's, narrowed to the fields the curve reads.

import type { FindingRow } from './pool-union.mjs';

/** One volume on the curve: what the allocator emitted, what it credited, and the arithmetic bound above it. */
export interface CurvePoint {
  volume: number;
  emitted: number;
  tp: number;
  precision: number;
  recall: number;
  f1: number;
  shortfall: number;
  ceiling: number;
  headroom: number;
}

export interface VolumeCurve {
  posted: number;
  goldens: number;
  /** The matching the whole posted list reaches - the second cap, and the reason the bound is not 82 % at our volume. */
  reachable: number;
  points: CurvePoint[];
  /** The volume a perfect filter would post at, and what it would read. A prize, not a claim that anything can pick it. */
  filter: { comments: number; f1: number };
}

export declare const CURVE_VOLUMES: number[];

export declare function postedList(
  pool: { rankedFindings?: FindingRow[] } | undefined,
): FindingRow[];

export declare function ceilingAt(
  volume: number,
  goldens: number,
  reachable: number,
): { volume: number; tp: number; f1: number };

export declare function volumeCurve(input: {
  posted: FindingRow[];
  goldens: number;
  volumes?: number[];
}): VolumeCurve;

export declare function rankedAt(input: {
  posted: FindingRow[];
  goldens: number;
  volume: number;
  rank: (finding: FindingRow) => number;
}): { emitted: number; tp: number; f1: number };
