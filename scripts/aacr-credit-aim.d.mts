// @code-analyzer — the declaration for `scripts/aacr-credit-aim.mjs`
//
// **The aim is a row per family and a row for the same-claim arm, each carrying its own seats, estimate and bounds.**
// Every field a reader of `benchmarks/aacr-credit-aim.json` quotes is typed here.

/** The artifact that prices the bar (R-325). */
export declare const PRICE_PATH: string;

/** The artifact that places the absent reference comments and carries the labelled sample. */
export declare const ANATOMY_PATH: string;

export declare const READING_VERSION: string;

/** One at-line context stratum: its population, its sampled seats and the seats one family holds there. */
export interface AimStratum {
  readonly context: string;
  readonly count: number;
}

/** One family-only device shape: one comment per at-line golden of that family, priced at the bar. */
export interface FamilyAim {
  readonly family: string;
  readonly seats: number;
  readonly strata: readonly AimStratum[];
  readonly estimate: number;
  readonly low: number;
  readonly high: number;
  readonly share: number;
  readonly extraComments: number;
  readonly commentsAfter: number;
  readonly creditsRequired: number;
  readonly conversion: number;
  readonly reachable: boolean;
}

/** The same-claim arm: adds no comments, so it is priced against the fold bar. */
export interface SameClaimAim {
  readonly relation: string;
  readonly seats: number;
  readonly strata: readonly AimStratum[];
  readonly estimate: number;
  readonly low: number;
  readonly high: number;
  readonly creditsRequired: number;
  readonly clearsAtPoint: boolean;
  readonly clearsAtLow: boolean;
}

/** The artifact `creditAim` returns, and the shape `benchmarks/aacr-credit-aim.json` holds. */
export interface CreditAim {
  readonly version: string;
  readonly comment: readonly string[];
  readonly rowSet: {
    readonly pullRequests: number;
    readonly goldens: number;
    readonly findings: number;
    readonly absent: number;
    readonly atLine: number;
    readonly sample: number;
  };
  readonly incumbent: {
    readonly cut: string;
    readonly emitted: number;
    readonly tp: number;
    readonly f1: number;
  };
  readonly target: number;
  readonly foldCreditsRequired: number;
  readonly population: readonly {
    readonly context: string;
    readonly atLine: number;
    readonly sampled: number;
  }[];
  readonly aims: readonly FamilyAim[];
  readonly sameClaim: SameClaimAim;
  readonly unseen: readonly string[];
  readonly why: readonly string[];
}

/**
 * **Which family of at-line absent goldens a credit-raising device should aim at, and what conversion it must show.**
 * Throws rather than returning a reading whose estimate does not follow from the seats it quotes or whose shape does
 * not solve the priced bar.
 */
export declare function creditAim(input: {
  readonly price: unknown;
  readonly anatomy: unknown;
}): CreditAim;

/** **The identities, asserted where a test can reach them.** */
export declare function assertCreditAim(reading: CreditAim): string;
