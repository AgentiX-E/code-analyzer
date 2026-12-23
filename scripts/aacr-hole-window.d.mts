// @code-analyzer — The hole-window reading's exported shapes, so the ranking is checked where it is printed

/** One pull request a window would record, with the reference comments it holds. */
export interface HoleWindowClose {
  index: number;
  githubPrUrl: string;
  goldens: number;
}

/** One hole crossed by a window that the unreachable list excludes from the purchase. */
export interface HoleWindowBlocked {
  index: number;
  githubPrUrl: string;
  goldens: number;
  run: string | null;
}

/** One contiguous `skip_pull_requests` / `max_pull_requests` window and the holes it closes. */
export interface HoleWindowCandidate {
  skip: number;
  max: number;
  pullRequests: number;
  holesClosed: number;
  holesOutOf: number;
  goldensRecovered: number;
  replayedRows: number;
  blockedRows: number;
  blocked: HoleWindowBlocked[];
  recordedRows: number;
  closes: HoleWindowClose[];
  dispatch: { workflow: string; inputs: Record<string, string> };
}

/** The ranking over three committed files: the record's holes, the best window and the next candidates. */
export interface HoleWindowReading {
  version: string;
  comment: string[];
  corpus: { rows: number; source: string | null; sha256: string | null };
  record: {
    pullRequests: number;
    covered: number;
    holes: number;
    goldensHeld: number;
    goldensMissing: number;
    unreachableHoles: number;
    unreachableGoldens: number;
    reachableHoles: number;
    reachableGoldensMissing: number;
  };
  unreachable: {
    pullRequests: number;
    goldens: number;
    rows: HoleWindowBlocked[];
  };
  window: number;
  best: HoleWindowCandidate | null;
  candidates: HoleWindowCandidate[];
  whatThisIsNot: string[];
}

export declare const HOLE_WINDOW_VERSION: string;

export declare function holeWindows(input: {
  pool: unknown;
  baseline: unknown;
  corpus: unknown;
  unreachable?: unknown;
  window?: number;
  top?: number;
}): HoleWindowReading;

export declare function recommendationOf(reading: HoleWindowReading): string;
