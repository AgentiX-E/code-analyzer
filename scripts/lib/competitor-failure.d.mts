// **Declarations for the failure classifier, because a test that imports a `.mjs` without them compiles against `any`.**
//
// The return is a union of three literals rather than a string: a case that asserted `'unreachable'` against a function
// returning `any` would pass for a function that returned nothing at all.

/** A failure the account caused, one the corpus caused, and one the tool caused. */
export type CompetitorFailure = 'credit' | 'unreachable' | 'ran';

export declare const CREDIT_REASON: string;

export declare function classifyCompetitorFailure(message: unknown): CompetitorFailure;

export declare function failureReason(kind: CompetitorFailure, raw: unknown): string;

/**
 * **The failure stages that are an observation of the arm rather than a fact about the corpus.**
 *
 * `run` and `parse` are the tool's own outcome and are scored as a zero; `range` is a commit the remote no longer holds,
 * so neither arm ran. Read by the artifact audit and by the pricing guard, so the two cannot disagree.
 */
export declare const OBSERVED_FAILURE_STAGES: readonly string[];

export declare function isObservedFailure(stage: unknown): boolean;
