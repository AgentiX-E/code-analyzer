// @code-analyzer/shared — Cross-repository coordination types (R-273)
//
// A concurrent change set across repositories is reasoned about over a supplied dependency topology
// (consumer -> provider) plus the same parsed pull-request change shape used by single-repository
// coordination. Blast radius is reported per pull request with hop-scoped confidence, and conflicts
// name both pull requests by `repo#number` so identical numbers in different repositories cannot collide.

import type { PrRef, PullRequestChange } from './review-coordination.js';

/** The relation a consumer repository holds to a provider repository. */
export type CrossRepoDependencyKind = 'import' | 'call' | 'http' | 'event' | 'schema';

/** One consumer -> provider edge with the contract symbols the consumer uses and the files on both sides. */
export interface CrossRepoDependencyEdge {
  readonly consumerRepo: string;
  readonly providerRepo: string;
  readonly kind: CrossRepoDependencyKind;
  readonly symbols: readonly string[];
  readonly consumerFiles?: readonly string[];
  readonly providerFiles?: readonly string[];
}

/** The dependency topology a change set is analysed against. */
export interface CrossRepoTopology {
  readonly edges: readonly CrossRepoDependencyEdge[];
}

/** Cross-repository coordination uses the same pull-request change payload as same-repo coordination. */
export type CrossRepoPullRequestChange = PullRequestChange;

/** How two concurrent cross-repository pull requests can collide. */
export type CrossRepoConflictKind =
  | 'mutual_dependency_cycle'
  | 'contract_break_race'
  | 'competing_contract_change'
  | 'blast_radius_overlap';

/** One repository reached by propagation, with the path and decayed score that reached it. */
export interface CrossRepoImpactHop {
  readonly repo: string;
  readonly depth: number;
  readonly viaSymbols: readonly string[];
  readonly score: number;
  readonly chain: readonly string[];
}

/** Blast radius of one pull request across the topology. */
export interface PrBlastRadius {
  readonly pr: PrRef;
  readonly changedSymbols: readonly string[];
  readonly propagatedSymbols: readonly string[];
  readonly directImpact: readonly CrossRepoImpactHop[];
  readonly transitiveImpact: readonly CrossRepoImpactHop[];
  readonly totalAffected: number;
  readonly severity: 'critical' | 'high' | 'medium' | 'low' | 'none';
  readonly criticalPaths: readonly (readonly string[])[];
}

/** One cross-repository conflict between two concurrent pull requests. */
export interface CrossRepoConflictFinding {
  readonly prA: PrRef;
  readonly prB: PrRef;
  readonly kind: CrossRepoConflictKind;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly confidence: number;
  readonly evidence: readonly string[];
  readonly repos: readonly string[];
  readonly symbols: readonly string[];
  readonly summary: string;
  readonly suggestedAction: string;
}

/** One author-facing notification owed for a cross-repository conflict. */
export interface CrossRepoNotification {
  readonly recipient: string;
  readonly recipientPr: PrRef;
  readonly counterpart: PrRef;
  readonly kind: CrossRepoConflictKind;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly message: string;
  readonly evidence: readonly string[];
  readonly suggestedAction: string;
}

/** Result of analysing a cross-repository change set. */
export interface CrossRepoCoordinationReport {
  readonly blastRadii: readonly PrBlastRadius[];
  readonly conflicts: readonly CrossRepoConflictFinding[];
  readonly notifications: readonly CrossRepoNotification[];
  readonly checkedPairs: number;
  readonly skippedPairs: readonly {
    readonly prA: PrRef;
    readonly prB: PrRef;
    readonly reason: string;
  }[];
}

/** Options controlling propagation. */
export interface CrossRepoAnalysisOptions {
  readonly maxDepth?: number;
  readonly decay?: number;
}
