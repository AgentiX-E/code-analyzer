// @code-analyzer/shared — cross-PR coordination and review precedent types
//
// **Why these live in `shared`.** The coordination decision core (`intelligence`), the SQLite precedent store
// (`infra`) and the MCP surface (`mcp`) pass the same records across package boundaries. Defining them once here keeps
// a field renamed in one package from becoming an `any` in the next.

import type { Severity } from './graph.js';

/** One changed file of a pull request, with the per-file unified-diff hunks GitHub returns in `files[].patch`. */
export interface PrFilePatch {
  readonly path: string;
  readonly patch: string;
}

/**
 * The normalised shape both coordination capabilities consume.
 *
 * Coordinates are the pull request's base file lines (the `-` side of each hunk) so two pull requests targeting the
 * same base can be compared without checking out either branch.
 */
export interface PullRequestChange {
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly author: string;
  readonly baseRef: string;
  readonly headRef: string;
  readonly files: readonly PrFilePatch[];
}

/** A pull request's identity without its payload. */
export interface PrRef {
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly author: string;
}

/** The ways two concurrent pull requests can collide. */
export type CrossPrConflictKind =
  'merge_conflict' | 'semantic_interference' | 'competing_design' | 'duplicate_effort';

/** One conflict between a pair of pull requests, with the facts that prove it. */
export interface PrConflictFinding {
  readonly prA: PrRef;
  readonly prB: PrRef;
  readonly kind: CrossPrConflictKind;
  readonly severity: Severity;
  readonly confidence: number;
  readonly paths: readonly string[];
  readonly evidence: readonly string[];
  readonly summary: string;
  readonly suggestedAction: string;
}

/** What one author is told about the conflict, naming both sides and what to do next. */
export interface PrConflictNotification {
  readonly recipient: string;
  readonly recipientPr: PrRef;
  readonly counterpart: PrRef;
  readonly kind: CrossPrConflictKind;
  readonly severity: Severity;
  readonly message: string;
  readonly evidence: readonly string[];
  readonly suggestedAction: string;
}

/** The answer to "do these pull requests conflict, and whom must we tell?". */
export interface PrCoordinationReport {
  readonly conflicts: readonly PrConflictFinding[];
  readonly notifications: readonly PrConflictNotification[];
  readonly checkedPairs: number;
  readonly skippedPairs: readonly {
    readonly prA: PrRef;
    readonly prB: PrRef;
    readonly reason: string;
  }[];
}

/** How a prior review comment ended. Only accepted, resolved and closed comments are applied by default. */
export type PrecedentOutcome = 'accepted' | 'resolved' | 'closed' | 'rejected' | 'open';

/** One prior human review comment, normalised into a reusable standard. */
export interface ReviewPrecedent {
  readonly id: string;
  readonly repo: string;
  readonly prNumber: number;
  readonly sourceAuthor: string;
  readonly commenter: string;
  readonly path: string;
  readonly startLine: number | null;
  readonly endLine: number | null;
  readonly symbol: string | null;
  readonly category: string;
  readonly standard: string;
  readonly direction: string;
  readonly comment: string;
  readonly pattern: string | null;
  readonly keywords: readonly string[];
  readonly outcome: PrecedentOutcome;
  readonly createdAt: string;
}

/** One comment a new change should receive, aligned with a precedent's direction and standard. */
export interface PrecedentSuggestion {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly category: string;
  readonly standard: string;
  readonly pattern: string | null;
  readonly severity: 'high' | 'medium' | 'low';
  readonly comment: string;
  readonly score: number;
  readonly confidence: number;
  readonly evidence: readonly string[];
  readonly precedent: ReviewPrecedent;
}

/** The answer to "which past reviews apply to this change, and which did we refuse to apply?". */
export interface PrecedentReport {
  readonly repo: string;
  readonly prNumber: number;
  readonly suggestions: readonly PrecedentSuggestion[];
  readonly skipped: readonly { readonly precedentId: string; readonly reason: string }[];
  readonly considered: number;
}
