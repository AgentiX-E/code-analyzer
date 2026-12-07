/** Whether the rows behind a published figure were all reachable, and what decided it. */
export interface CompletenessReason {
  code: string;
  detail: string;
}

export interface CompletenessFacts {
  prsReviewed: number | null;
  agentPulls: number | null;
  creditBefore: string | null;
  creditAfter: string | null;
  creditAvailableAfter: boolean | null;
  calls: number | null;
  failures: number | null;
  silentPullRequests: number | null;
}

export interface Completeness {
  complete: boolean;
  reasons: CompletenessReason[];
  facts: CompletenessFacts;
}

export declare const COMPLETENESS_REFUSALS: {
  readonly CREDIT_EXHAUSTED: 'credit-exhausted';
  readonly UNREVIEWED_PULLS: 'unreviewed-pulls';
};

export declare function completenessOf(artifact: unknown): Completeness;
