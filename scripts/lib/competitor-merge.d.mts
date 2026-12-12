// @code-analyzer — The union's shape, so the merge is checked where it is computed

import type { CompetitorBaseline } from '../../.github/scripts/lib/competitor-baseline.mjs';

/** One artifact's rows, and the run that bought them. */
export interface MergeAddition {
  baseline: CompetitorBaseline;
  run?: string | null;
  source?: string;
}

export interface MergeRequest {
  base: CompetitorBaseline;
  additions?: MergeAddition[];
  /** The corpus this file describes, so the difference between its rows and the answer key becomes a named list. */
  selection?: string[];
  run?: string;
}

/** `mergeBaselines` either returns a file or throws one of four named refusals. */
export declare function mergeBaselines(request: MergeRequest): CompetitorBaseline;

export declare function sameFile(left: unknown, right: unknown): boolean;

export type { CompetitorBaseline };
