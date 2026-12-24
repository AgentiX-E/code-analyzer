// @code-analyzer — the declaration for `scripts/emse-architecture-reading.mjs`
//
// **The EMSE 2025 reading's inputs, parse shapes and artifact, typed.** The unit suite builds synthetic packages
// against these names and the E2E suite drives the CLI; `declarations-match-the-script.test.ts` keeps this file and
// the module's runtime exports the same set in both directions.

/** The artifact this instrument's answer is written to and checked against. */
export declare const READING_VERSION: string;

/** The replication package's repository, pinned commit and tarball digest. */
export declare const CORPUS_REPO: string;
export declare const CORPUS_COMMIT: string;
export declare const CORPUS_TARBALL_SHA256: string;

/** The article the package replicates. */
export declare const CORPUS_DOI: string;

/** Where the pinned tarball is fetched from and where an extracted subset is cached. */
export declare const CORPUS_SOURCE_URL: string;
export declare const DEFAULT_CORPUS_DIR: string;

/** The seven tools the package records processed results for, in the package's own directory spelling. */
export declare const TOOLS: readonly string[];

/** The size of one application's ground-truth DFD, counted from its textual sections. */
export interface GroundTruthCounts {
  readonly components: number;
  readonly connections: number;
  readonly endpoints: number;
}

/** The raw verdict counts of one dimension for one tool. */
export interface DimensionCounts {
  readonly truePositives: number;
  readonly falseNegatives: number;
  readonly falsePositives: number;
  readonly notApplicable: number;
}

/** One scored dimension: its counts and the three rates solved from them. */
export interface ScoredDimension extends DimensionCounts {
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** One tool's processed results, sectioned by dimension. */
export interface ProcessedCounts {
  readonly components: DimensionCounts;
  readonly connections: DimensionCounts;
  readonly endpoints: DimensionCounts;
}

/** One ground-truth application row. */
export interface GroundTruthApplication extends GroundTruthCounts {
  readonly name: string;
}

/** One tool's published row across the applications it was evaluated on. */
export interface ToolReading {
  readonly name: string;
  readonly applications: number;
  readonly components: ScoredDimension;
  readonly connections: ScoredDimension;
  readonly endpoints: ScoredDimension;
  readonly combined: ScoredDimension;
}

/** One row of the combined-F1 ordering. */
export interface ToolRankRow {
  readonly name: string;
  readonly f1: number;
  readonly precision: number;
  readonly recall: number;
}

/** The provenance block of the pinned package. */
export interface EmseCorpusBlock {
  readonly repo: string;
  readonly commit: string;
  readonly tarballSha256: string;
  readonly doi: string;
  readonly applications: number;
  readonly components: number;
  readonly connections: number;
  readonly endpoints: number;
  readonly licence: string;
}

/** The textual ground truth of one application, as the three identifier sets the reading scores against. */
export interface EmseGroundTruthItems {
  readonly components: ReadonlySet<string>;
  readonly connections: ReadonlySet<string>;
  readonly endpoints: ReadonlySet<string>;
}

/** One directed connection the recovery arm predicts (`caller -> callee`). */
export interface EmseRecoveryConnection {
  readonly caller: string;
  readonly callee: string;
}

/** One HTTP endpoint the recovery arm predicts. */
export interface EmseRecoveryEndpoint {
  readonly service: string;
  readonly path: string;
}

/** What the recovery arm returns for one application checkout. */
export interface EmseRecoveryPrediction {
  readonly version: string;
  readonly components: readonly string[];
  readonly connections: readonly EmseRecoveryConnection[];
  readonly endpoints: readonly EmseRecoveryEndpoint[];
}

/** The recovery arm: a deterministic function of the checkout root. */
export type EmseRecoveryArm = (input: { readonly root: string }) => EmseRecoveryPrediction;

/** One application's recovery scores, in the same three dimensions as the published tools. */
export interface EmseRecoveryApplication {
  readonly name: string;
  readonly components: ScoredDimension;
  readonly connections: ScoredDimension;
  readonly endpoints: ScoredDimension;
}

/** The published best-tool row the recovery arm is held against. */
export interface EmseRecoveryBar {
  readonly name: string;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** The recovery arm's F1 deltas against the published bar, per dimension. */
export interface EmseRecoveryDelta {
  readonly componentsF1: number;
  readonly connectionsF1: number;
  readonly endpointsF1: number;
  readonly combinedF1: number;
}

/** The recovery arm's own scored row over the same applications. */
export interface EmseRecoveryReading {
  readonly version: string;
  readonly applications: number;
  readonly components: ScoredDimension;
  readonly connections: ScoredDimension;
  readonly endpoints: ScoredDimension;
  readonly combined: ScoredDimension;
  readonly bar: EmseRecoveryBar;
  readonly delta: EmseRecoveryDelta;
  readonly meetsBar: boolean;
  readonly perApplication: readonly EmseRecoveryApplication[];
}

/** The reading the artifact carries. */
export interface EmseArchitectureReading {
  readonly version: string;
  readonly comment: readonly string[];
  readonly corpus: EmseCorpusBlock;
  readonly applications: readonly GroundTruthApplication[];
  readonly tools: readonly ToolReading[];
  readonly ranking: readonly ToolRankRow[];
  readonly best: ToolRankRow;
  readonly recovery?: EmseRecoveryReading;
  readonly why: readonly string[];
}

/** The directory holding the extracted package subset (`tool_comparison/...`) and the optional recovery arm. */
export interface EmseReadingInputs {
  readonly corpusDir: string;
  readonly recovery?: EmseRecoveryArm;
}

/** Parse one textual ground-truth DFD file into its three identifier sets. */
export function parseGroundTruthItems(text: string): EmseGroundTruthItems;

/** Parse one textual ground-truth DFD file into counts. */
export function parseGroundTruth(text: string): GroundTruthCounts;

/** Parse one tool's processed-results file into per-dimension counts. */
export function parseProcessedResults(text: string, tool: string): ProcessedCounts;

/** Recompute the whole reading from an extracted subset of the pinned package. */
export function emseArchitectureReading(inputs: EmseReadingInputs): EmseArchitectureReading;

/** Assert the reading's identities and return its one-line summary. */
export function assertEmseArchitectureReading(reading: unknown): string;

/** Download, verify and extract the pinned subset into `destination`. */
export function stageEmseCorpus(destination?: string): Promise<string>;
