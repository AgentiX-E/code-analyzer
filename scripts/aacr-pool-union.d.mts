// @code-analyzer — The command's one exported function, so the artifact shape is checked where it is built

import type {
  FindingRow,
  PoolUnion,
  ShippedLevel,
  SliceRecord,
  SilentSlice,
} from './lib/pool-union.mjs';

export interface PoolArtifact {
  comment: string;
  slices: SliceRecord[];
  silent: SilentSlice[];
  arm: Record<string, unknown>;
  corpus: string;
  corpusRows: number | null;
  corpusVersion: string | null;
  judge: { model: string; prompt: string };
  pullRequestsReviewed: number;
  pullRequestsWithFindings: number;
  goldensByPull: Record<string, number>;
  slicesWithoutGoldens: string[];
  rankedFindings: FindingRow[];
}

export declare function poolArtifact(merged: PoolUnion): PoolArtifact;

/** The head-to-head this command can draw, or `null` when no baseline was named. */
export interface PoolComparison {
  pullRequests: number;
  goldens: number;
  onlyThisRepository: string[];
  onlyTheCompetitor: string[];
  sides: {
    ours: {
      emitted: number;
      goldens: number;
      protocol: { tp: number; precision: number; recall: number; f1: number };
    };
    theirs: {
      emitted: number;
      goldens: number;
      protocol: { tp: number; precision: number; recall: number; f1: number };
    };
  };
}

/** `null` when the command was asked for usage - no slice, no reading. */
export declare function main(tokens: string[]): {
  merged: PoolUnion;
  level: ShippedLevel | null;
  /** Why no level was drawn, when one was refused - a sentence, because the command still prints a head-to-head. */
  levelRefused: string | null;
  comparison: PoolComparison | null;
} | null;
