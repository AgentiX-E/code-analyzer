// **Declarations for the competitor-coverage gate**, because the tests import it directly and the type-check gate refuses
// an implicit any rather than recording one. The shapes are the two questions the module answers: what an arm can replay
// on a slice, and what mode a board actually runs.

/** What a competitor arm can answer for on one slice of a corpus. */
export interface CompetitorCoverage {
  readonly mode: 'off' | 'replay' | 'record';
  readonly rows: number;
  readonly replayable: number;
  readonly decision: 'off' | 'record' | 'replay' | 'unanswered';
  readonly reason: string | null;
}

export function competitorCoverageOfSlice(input: {
  mode: 'off' | 'replay' | 'record';
  rows: readonly unknown[];
  baseline: unknown;
  slice?: { skip?: number | null; requested?: number | null } | null;
}): CompetitorCoverage;

/** The decision, or a throw when the slice is one the record cannot answer for. */
export function assertCompetitorCoversSlice(input: {
  mode: 'off' | 'replay' | 'record';
  rows: readonly unknown[];
  baseline: unknown;
  slice?: { skip?: number | null; requested?: number | null } | null;
}): CompetitorCoverage;

/** The mode a board actually runs, from the mode it asked for. */
export function resolveCompetitorMode(input: {
  board: 'aacr' | 'martian';
  raw: string | undefined;
  parse: (raw?: string) => { mode: 'off' | 'replay' | 'record'; reason: string | null };
}): { mode: 'off' | 'replay' | 'record'; reason: string | null };
