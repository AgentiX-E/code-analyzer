// @code-analyzer — the declaration for `scripts/learn-golden-corpus.mjs`
//
// **The golden corpus's shapes, its checkout rules and its record, typed.** The unit suite feeds synthetic corpora
// through the structural rules and drives the checkout and gold-line checks with an injected git runner and reader;
// the E2E suite runs the CLI over the pinned repositories. `declarations-match-the-script.test.ts` keeps this file
// and the module's runtime exports the same set in both directions.

/** Where the committed corpus lives, relative to the repository root. */
export declare const DEFAULT_CORPUS_PATH: string;

/** The version string the committed record carries. */
export declare const RECORD_VERSION: string;

/** The shape a pinned corpus must satisfy. */
export declare const CORPUS_REQUIREMENTS: {
  readonly repositories: number;
  readonly citationQuestions: number;
  readonly quizQuestions: number;
  readonly minCitationPerRepository: number;
  readonly minQuizPerRepository: number;
  readonly minAnchorLength: number;
};

/** One pinned repository. */
export interface GoldenRepository {
  readonly id: string;
  readonly url: string;
  readonly commit: string;
  readonly tree: string;
  readonly license: string;
  readonly files: number;
}

/** A gold line: a relative path, a 1-based line and a literal anchor token. */
export interface GoldenFactRecord {
  readonly filePath: string;
  readonly line: number;
  readonly anchor: string;
}

/** One citation question whose answer is a gold `file:line`. */
export interface GoldenCitationQuestion {
  readonly id: string;
  readonly repository: string;
  readonly question: string;
  readonly gold: GoldenFactRecord;
}

/** One canonical quiz question a reader should answer after a tour. */
export interface GoldenQuizQuestion {
  readonly id: string;
  readonly repository: string;
  readonly question: string;
  readonly answer: string;
  readonly evidence: GoldenFactRecord;
}

/** The corpus document. */
export interface GoldenCorpus {
  readonly version: number;
  readonly provenance: Readonly<Record<string, unknown>>;
  readonly repositories: readonly GoldenRepository[];
  readonly citationCounts?: Readonly<Record<string, number>>;
  readonly citationQuestions: readonly GoldenCitationQuestion[];
  readonly quizQuestions: readonly GoldenQuizQuestion[];
}

/** What a checkout directory is: commit, tree and tracked file count. */
export interface CheckoutState {
  readonly commit: string;
  readonly tree: string;
  readonly files: number;
}

/** A command runner: `git` in production, a recorder in a test. */
export type CommandRunner = (command: string, args: readonly string[], cwd?: string) => string;

/** Options of `ensureCheckout`. */
export interface EnsureCheckoutOptions {
  readonly cacheRoot?: string;
  readonly run?: CommandRunner;
}

/** The record `--out` writes and `--check` re-derives. */
export interface GoldenRecord {
  readonly version: string;
  readonly corpus: {
    readonly path: string;
    readonly snapshot: 'live';
    readonly bytes: number;
    readonly sha256: string;
    readonly questions: { readonly citation: number; readonly quiz: number };
  };
  readonly repositories: readonly {
    readonly id: string;
    readonly commit: string;
    readonly tree: string;
    readonly files: number;
    readonly citationQuestions: number;
    readonly quizQuestions: number;
  }[];
  readonly checks: { readonly citation: number; readonly quiz: number; readonly anchors: number };
}

/** Options of `verifyGoldenCorpus`. */
export interface VerifyGoldenCorpusOptions {
  readonly corpusPath?: string;
  readonly cacheRoot?: string;
  readonly run?: CommandRunner;
  readonly readText?: (directory: string, filePath: string) => string | null;
}

/** What `verifyGoldenCorpus` returns. */
export interface VerifyGoldenCorpusResult {
  readonly corpus: GoldenCorpus;
  readonly record: GoldenRecord;
  readonly citations: number;
  readonly quiz: number;
  readonly failures: readonly string[];
}

/** Structural problems of a corpus; empty when its shape is satisfiable. */
export declare function validateCorpus(corpus: unknown): string[];

/** Read and validate the corpus file; returns the parsed corpus and the exact bytes read. */
export declare function loadCorpus(corpusPath?: string): { corpus: GoldenCorpus; bytes: Buffer };

/** The `git` runner used when none is injected. */
export declare function defaultRun(command: string, args: readonly string[], cwd?: string): string;

/** Where a fresh cache lives when `--cache` is not passed. */
export declare function defaultCacheRoot(): string;

/** Fetch `<cacheRoot>/<id>` at the pinned commit, or reuse a directory already at it. */
export declare function ensureCheckout(
  repository: GoldenRepository,
  options?: EnsureCheckoutOptions,
): string;

/** What a checkout directory actually is: commit, tree and tracked file count. */
export declare function checkoutState(directory: string, run?: CommandRunner): CheckoutState;

/** Compare a checkout's state with the pin; returns the state and the mismatches. */
export declare function verifyRepository(
  repository: GoldenRepository,
  directory: string,
  run?: CommandRunner,
): { state: CheckoutState; failures: string[] };

/** Check every question's gold line and anchor against its checkout. */
export declare function verifyQuestions(
  corpus: GoldenCorpus,
  roots: ReadonlyMap<string, string>,
  readText?: (directory: string, filePath: string) => string | null,
): { citationChecked: number; quizChecked: number; failures: string[] };

/** The deterministic record this instrument publishes. */
export declare function buildRecord(
  corpus: GoldenCorpus,
  bytes: Buffer,
  states: readonly (CheckoutState & { readonly id: string })[],
): GoldenRecord;

/** Fetch, verify and check every gold line; returns the record and every failure. */
export declare function verifyGoldenCorpus(
  options?: VerifyGoldenCorpusOptions,
): VerifyGoldenCorpusResult;

/** CLI entry: parse flags, verify, write or check the record. */
export declare function main(argv: readonly string[]): void;
