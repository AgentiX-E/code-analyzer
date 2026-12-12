// @code-analyzer — The reading's shape, so the committed figure is checked where it is drawn

import type { CompetitorBaseline } from '../.github/scripts/lib/competitor-baseline.mjs';

export interface HeadToHeadSide {
  side: string;
  comments: number;
  truePositives: number;
  precision: number;
  recall: number;
  f1: number;
}

export interface PoolHeadToHead {
  comment: string;
  corpus: string;
  judge: string | null;
  judgePrompt: string | null;
  competitor: string | null;
  pullRequests: number;
  goldens: number;
  sides: HeadToHeadSide[];
  gapF1: number;
  atTheCompetitorsVolume: {
    comments: number;
    precision: number;
    recall: number;
    f1: number;
    verdict: string;
  };
}

export declare function poolHeadToHead(input: {
  pool: Record<string, unknown>;
  baseline: CompetitorBaseline;
}): PoolHeadToHead;

/** `null` when the command was asked for usage. */
export declare function main(tokens: string[]): PoolHeadToHead | null;
