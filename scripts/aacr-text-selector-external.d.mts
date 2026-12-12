// @code-analyzer — The external validation command's types

import type { FindingRow } from './lib/pool-union.mjs';
import type { TextSelectorPoint } from './lib/text-selector.mjs';

export interface ExternalSelectorArtifact {
  model: string;
  training: { posted: number; positiveDocs: number; negativeDocs: number; vocabulary: number };
  test: { posted: number; goldens: number; reachable: number; pulls: number };
  points: TextSelectorPoint[];
  improvedAtEveryConstrainedVolume: boolean;
  anchoredAtPostedVolume: boolean;
}

export declare function externalScores(
  training: { rankedFindings?: FindingRow[] },
  findings: FindingRow[],
): {
  model: { posted: number; positiveDocs: number; negativeDocs: number; vocabulary: number };
  scores: number[];
};

export declare function externalReading(
  training: { rankedFindings?: FindingRow[] },
  test: { rankedFindings?: FindingRow[]; missedGoldens?: { total?: number } },
  volumes?: number[],
): ExternalSelectorArtifact;

export declare function invokedAsMain(entry?: string, url?: string): boolean;

export declare function main(
  tokens: string[],
  io?: { log: (line: string) => void; error: (line: string) => void },
): number;
