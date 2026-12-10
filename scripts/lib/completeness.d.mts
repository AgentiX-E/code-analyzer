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
  /** The share of lane calls the model never answered, and how many that was. */
  unansweredShare: number | null;
  unansweredCalls: number | null;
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
  readonly UNANSWERED_CALLS: 'unanswered-calls';
};

/** The share of unanswered lane calls above which a figure is refused. */
export declare const UNANSWERED_SHARE_CEILING: number;

/** What the lane ledger says about whether a figure had a model behind it. */
export interface ReviewIntegrity {
  attempted: number | null;
  succeeded: number | null;
  failed: number | null;
  unansweredShare: number | null;
  firstError: string | null;
  sound: boolean;
  why: string;
}

export declare function integrityOf(laneStats: unknown): ReviewIntegrity;

export declare function completenessOf(artifact: unknown): Completeness;
