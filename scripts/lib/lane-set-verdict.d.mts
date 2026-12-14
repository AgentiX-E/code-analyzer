export const LANE_SET_VERDICT_VERSION: string;

export const LANE_SET_VERDICT_TABLE: Readonly<{
  acceptF1: number;
  rejectF1: number;
  baselineF1: number;
  baselinePoolReach: number;
}>;

export interface LaneSetArmRow {
  tool: string;
  isOurs: boolean;
  candidates: number;
  tp: number;
  fp?: number;
  fn?: number;
  precision: number;
  recall: number;
  f1: number;
}

export interface LaneSetCoverage {
  poolRows: number;
  emittedRows: number;
  poolReachable: number;
  emittedReachable: number;
  poolScored: number;
  emittedScored: number;
  cappedOnly: number;
}

export interface LaneSetPartition {
  both: number;
  oursOnly: number;
  competitorOnly: number;
  neither: number;
}

export interface LaneSetGapRecord {
  version: string;
  measuredAt?: string;
  corpus: { pullRequests: number; goldens: number };
  coverage: {
    ours: LaneSetCoverage;
    competitor: LaneSetCoverage;
    partition: LaneSetPartition;
  };
  lanes?: Array<Record<string, unknown>>;
  categories?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface LaneSetBoardRecord {
  measuredAt?: string;
  corpus: { pullRequests: number; goldens: number };
  judge?: Record<string, unknown> | null;
  configuration?: Record<string, unknown>;
  run?: Record<string, unknown>;
  rows: LaneSetArmRow[];
  [key: string]: unknown;
}

export interface LaneSetVerdict {
  version: string;
  measuredAt: string | null;
  device: { baseline: string; candidate: string };
  corpus: { pullRequests: number; goldens: number };
  judge: Record<string, unknown> | null;
  table: { acceptF1: number; rejectF1: number; baselineF1: number; baselinePoolReach: number };
  runs: { baseline: Record<string, unknown> | null; wide: Record<string, unknown> | null };
  arms: {
    shipped: LaneSetArmRow;
    wide: LaneSetArmRow;
    competitor: { baseline: LaneSetArmRow; wide: LaneSetArmRow };
  };
  delta: {
    f1: number;
    precision: number;
    recall: number;
    candidates: number;
    truePositives: number;
    poolReachable: number;
    poolScored: number;
    emittedScored: number;
  };
  coverage: {
    shipped: LaneSetCoverage;
    wide: LaneSetCoverage;
    partition: { shipped: LaneSetPartition; wide: LaneSetPartition };
  };
  lanes: Array<Record<string, unknown>>;
  categories: Array<Record<string, unknown>>;
  decision: { verdict: 'accept' | 'tie' | 'reject'; reasons: string[]; next: string };
}

export function laneSetVerdictOf(input: {
  baselineRecord: LaneSetBoardRecord;
  wideRecord: LaneSetBoardRecord;
  baselineGap: LaneSetGapRecord;
  wideGap: LaneSetGapRecord;
}): LaneSetVerdict;
