// @code-analyzer — The command's one exported function, so the artifact shape is checked where it is built

import type { FindingRow } from './lib/pool-union.mjs';

/** The artifact this command publishes: the curve, rounded once so two runs over the same rows are the same bytes. */
export interface VolumeCurveArtifact {
  posted: number;
  goldens: number;
  reachable: number;
  filter: { comments: number; f1: number };
  points: Array<{
    volume: number;
    emitted: number;
    tp: number;
    precision: number;
    recall: number;
    f1: number;
    ceiling: number;
    headroom: number;
    shortfall: number;
  }>;
}

export declare function artifact(
  pool: { rankedFindings?: FindingRow[]; goldensByPull?: Record<string, number> },
  volumes?: number[],
): VolumeCurveArtifact;

/** Zero when the curve was drawn (and matched, under `--check`), one when the committed artifact no longer does. */
export declare function main(
  tokens: string[],
  io?: { log: (line: string) => void; error: (line: string) => void },
): number;
