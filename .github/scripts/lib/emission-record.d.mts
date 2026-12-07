// Types for `emission-record.mjs`.
//
// **The record is read by a re-cut that will not read this comment**, and `any` would let a renamed field pass the type
// check and then read `undefined` as a coordinate — which is precisely the failure the record exists to prevent. The
// module stays `.mjs` because the harness imports it and the harness is not compiled; this declaration is what makes a
// test's assertion about a row mean something.

/** The version this shape describes. A reader must refuse a record it does not understand rather than misread it. */
export declare const EMISSION_RECORD_VERSION: 3;

/** The order the rows are written in, declared in the artifact rather than assumed by the reader. */
export declare const EMISSION_RECORD_ORDER: string;

/**
 * One finding's coordinate and the two facts a rule reads: the four positional facts of v1, plus the category the cut's
 * first step tests and the keep bitmap that makes identity a check rather than a rerun. Absent facts are omitted.
 */
export interface EmissionRow {
  path: string;
  startLine?: number;
  endLine?: number;
  inDiff?: boolean;
  category?: string;
  kept?: boolean;
}

/**
 * The rows of one pull request, the golden count the matrix was paired against, and the goldens' paths.
 *
 * **`goldenPaths` is what lets a reader refuse a cross-file verdict** (§237). Without it every golden looks unlocated,
 * the protocol's cross-file refusal cannot fire, and a re-cut reports a figure 4.4 precision points above the published
 * one on the artifact that proved it. An empty string is the corpus's own `noPath` value, carried through unchanged.
 */
export interface EmissionPull {
  pr: string;
  findings: EmissionRow[];
  goldens: number;
  goldenPaths: string[];
}

/** The block published beside `scoring.verdictLedger`. */
export interface EmissionRecord {
  version: number;
  order: string;
  why: string;
  pulls: EmissionPull[];
}

/** One pull request where the labels and the cells disagree. */
export interface EmissionMismatch {
  pr: string;
  rows: number;
  cells: number;
}

/** What the function reads off a pull request. Anything else on the caller's objects is ignored rather than copied. */
export interface EmissionPullInput {
  pr?: string;
  findings?: ReadonlyArray<Partial<EmissionRow>>;
  /** The registered rule's per-row verdict, index-aligned with `findings`; absent means the run applied no rule. */
  keep?: readonly boolean[];
  /** Read for its length and for each entry's `path`; the goldens' text is never copied into the record. */
  goldens?: readonly { readonly path?: string }[];
}

/**
 * The row labels for a matrix, in the order the scoring walks it.
 *
 * `pull.findings` is read for `path`, `startLine`, `endLine`, `inDiff` and `category`, `pull.keep` for the bitmap, and
 * `pull.goldens[].path` for the file-level refusal; any other field is ignored, so a caller cannot accidentally publish a
 * finding's text or a golden's text through this function.
 */
export declare function emissionRecord(pulls: ReadonlyArray<EmissionPullInput>): EmissionRecord;

/**
 * The pull requests whose row count disagrees with the count the ledger declared. Empty means the labels and the cells
 * describe the same matrix; a pull request the ledger did not declare is not a mismatch.
 */
export declare function emissionRecordMismatches(
  record: EmissionRecord,
  counts: ReadonlyMap<string, number>,
): EmissionMismatch[];
