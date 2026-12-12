// @code-analyzer — The text selector's types, so the test calls the same contract the command calls

import type { FindingRow } from './pool-union.mjs';

export interface TextSelectorModel {
  baseline: number;
  present: Map<string, number>;
  positiveDocs: number;
  negativeDocs: number;
  vocabulary: number;
}

export interface TextSelectorPoint {
  volume: number;
  baseline: { emitted: number; tp: number; precision: number; recall: number; f1: number };
  text: { emitted: number; tp: number; precision: number; recall: number; f1: number };
  deltaF1: number;
  deltaTp: number;
}

export interface TextSelectorArtifact {
  model: string;
  folds: number;
  posted: number;
  goldens: number;
  reachable: number;
  points: TextSelectorPoint[];
  improvedAtEveryConstrainedVolume: boolean;
  anchoredAtPostedVolume: boolean;
}

export declare function textTokens(text: unknown): string[];

export declare function fitTextSelector(findings: FindingRow[]): TextSelectorModel;

export declare function scoreTextSelector(
  model: TextSelectorModel,
  findings: FindingRow[],
): number[];

export declare function textSelectorScores(findings: FindingRow[]): number[];
