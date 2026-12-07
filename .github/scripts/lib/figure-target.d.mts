/**
 * The file a run's payload belongs in, as a decision rather than a string literal.
 *
 * **Why this declaration exists.** `.github/scripts/lib/*.mjs` is plain JavaScript, and `tsconfig.tests.json` typechecks
 * the test that imports it. Without a `.d.mts` beside it every import resolves to `any`, which the ratchet reports as
 * TS7016 - and a `.d.mts` that declares the function without its parameter contract reproduces the same silence one
 * level down.
 */

/** The published figure. Tracked, and the file every reader of this repository means when it says "the number". */
export declare const FIGURE_FILE: 'aacr-bench.json';

/** The marker a run that measured nothing leaves, under a name a figure reader cannot mistake. */
export declare const SKIP_MARKER_FILE: 'aacr-bench.skipped.json';

/** The payload facts this decision reads: a run either measured something or says why it did not. */
export interface FigurePayload {
  readonly skipped?: { readonly reason: string } | null;
}

/** The file `payload` belongs in. Absent or `null` `skipped` means a result. */
export declare function figureFileFor(payload: FigurePayload | null | undefined): string;
