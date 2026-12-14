export const GENERATION_GAP_VERSION: string;

export interface GoldenComment {
  text: string;
  category?: string;
  severity?: string;
}

export interface GoldenMiss {
  pullRequest: string;
  repository: string;
  index: number;
  text: string;
  category: string;
  severity: string;
}

export interface ReachCounts {
  poolRows: number;
  emittedRows: number;
  poolReachable: number;
  emittedReachable: number;
  poolScored: number;
  emittedScored: number;
  cappedOnly: number;
}

export interface PartitionCounts {
  both: number;
  oursOnly: number;
  competitorOnly: number;
  neither: number;
}

export interface RepositoryGap extends PartitionCounts {
  repository: string;
  goldens: number;
  oursPoolReachable: number;
  competitorPoolReachable: number;
}

export interface CategoryGap extends PartitionCounts {
  category: string;
  goldens: number;
}

export interface LaneGap {
  lane: string;
  poolRows: number;
  emittedRows: number;
  poolReachable: number;
  poolScored: number;
  emittedScored: number;
  exclusivePool: number;
}

export interface GenerationGap {
  corpus: { pullRequests: number; goldens: number };
  coverage: {
    ours: ReachCounts;
    competitor: ReachCounts;
    partition: PartitionCounts;
  };
  repositories: RepositoryGap[];
  categories: CategoryGap[];
  lanes: LaneGap[];
  misses: { competitorOnly: GoldenMiss[]; neither: GoldenMiss[] };
}

export function repositoryOf(pullRequest: string): string;

export function generationGapOf(
  matrix: import('./judge-matrix.mjs').JudgeMatrix,
  goldensByPullRequest:
    Record<string, (GoldenComment | string)[]> | Map<string, (GoldenComment | string)[]>,
  options?: { ours?: string; competitor?: string },
): GenerationGap;
