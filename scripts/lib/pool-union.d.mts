// @code-analyzer — The union's types, so a TypeScript test can call the module the harness calls
//
// A `.mjs` lib without a declaration file is `any` at every call site, and a test that passes because the checker gave
// up is the §128 defect one level up. The shapes here are the artifact's, narrowed to the fields the union reads.

/** A finding as an artifact carries one: the pull it belongs to, its site, and the goldens it matched. */
export interface FindingRow {
  pr?: string;
  path?: string;
  startLine?: number;
  endLine?: number;
  score?: number;
  actionable?: boolean;
  matchedGoldens?: number[];
  [key: string]: unknown;
}

export interface SliceArtifact {
  provenance?: { runId?: string | number; [key: string]: unknown };
  corpus?: string;
  judge?: { model?: string; prompt?: string; [key: string]: unknown };
  configuration?: Record<string, unknown>;
  corpusSlice?: { skip?: number; requested?: number };
  prsReviewed?: number;
  rankedFindings?: FindingRow[];
  [key: string]: unknown;
}

export interface SliceRecord {
  runId: string;
  skip: number;
  requested: number;
  reviewed: number;
  rows: number;
}

export interface SilentSlice {
  runId: string;
  skip: number;
  requested: number;
}

export interface PoolUnion {
  arm: Record<string, unknown>;
  corpus: string;
  corpusRows: number | null;
  corpusVersion: string | null;
  judge: { model: string; prompt: string };
  rows: FindingRow[];
  pullRequests: number;
  pullRequestsReviewed: number;
  goldensByPull: Map<string, number>;
  slices: SliceRecord[];
  silent: SilentSlice[];
  slicesWithoutGoldens: string[];
}

export interface LevelSide {
  emitted: number;
  goldens: number;
  protocol: { tp: number; precision: number; recall: number; f1: number };
  corpus: {
    hitNewGt: number;
    coveredGoldens: number;
    precision: number;
    recall: number;
    f1: number;
  };
  filed: {
    hitNewGt: number;
    coveredGoldens: number;
    precision: number;
    recall: number;
    f1: number;
  } | null;
}

export interface ShippedLevel extends LevelSide {
  pullRequests: number;
  pullsWithFindings: number;
}

export declare const SLICE_OWNED_KEYS: string[];

export declare function armSignature(artifact: SliceArtifact | undefined): Record<string, unknown>;

export declare function unionPools(input: {
  artifacts: Array<SliceArtifact | undefined>;
}): PoolUnion;

export declare function shippedFindings(rows: FindingRow[]): FindingRow[];

export declare function shippedLevel(input: {
  rows: FindingRow[];
  goldensByPull: Map<string, number>;
  pullRequestsReviewed: number;
}): ShippedLevel;
