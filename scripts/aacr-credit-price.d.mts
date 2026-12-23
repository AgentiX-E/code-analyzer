// @code-analyzer — the declaration for `scripts/aacr-credit-price.mjs`
//
// **The bar is a row per device shape, and the row carries its own arithmetic.** Every field a reader of
// `benchmarks/aacr-credit-price.json` quotes is typed here, so a test that read the artifact as `any` could not let
// the prose and the table drift apart without a red run.

/** The artifact whose shipped cut is the incumbent. */
export declare const OPERATING_POINT_PATH: string;

/** The artifact that places the absent reference comments by reach. */
export declare const ANATOMY_PATH: string;

/** The rule the reading applies, and the only place the bar is written down. */
export declare const RULE_PATH: string;

export declare const READING_VERSION: string;

/** The promotion rule, flattened to the fields a shape cites. */
export interface CreditBar {
  readonly version: number;
  readonly metric: string;
  readonly primary: string;
  readonly minimumDelta: number;
  readonly guards: { readonly precision: number; readonly recall: number };
  readonly minimumSample: { readonly pullRequests: number; readonly goldens: number };
}

/** One shape of credit-raising device, priced at the bar. */
export interface CreditShape {
  readonly label: string;
  readonly reach: string;
  readonly extraComments: number;
  readonly commentsAfter: number;
  readonly creditsRequired: number;
  readonly creditsAvailable: number;
  readonly shareOfAvailable: number;
  readonly shareOfAbsent: number;
  readonly creditsPerExtraComment: number | null;
  readonly reachable: boolean;
}

/** The artifact `creditPrice` returns, and the shape `benchmarks/aacr-credit-price.json` holds. */
export interface CreditPrice {
  readonly version: string;
  readonly comment: readonly string[];
  readonly rule: CreditBar;
  readonly rowSet: {
    readonly pullRequests: number;
    readonly goldens: number;
    readonly findings: number;
    readonly absent: number;
    readonly sampleSufficient: boolean;
  };
  readonly incumbent: {
    readonly cut: string;
    readonly emitted: number;
    readonly tp: number;
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
  };
  readonly resolution: number;
  readonly target: number;
  readonly shapes: readonly CreditShape[];
  readonly fold: CreditShape;
  readonly why: readonly string[];
}

/**
 * **The bar a credit-raising device has to clear, priced in credits.** Throws rather than returning a reading with no
 * incumbent, no reach table, or an anatomy about a different pool.
 */
export declare function creditPrice(input: {
  readonly operatingPoint: unknown;
  readonly anatomy: unknown;
  readonly rule: unknown;
}): CreditPrice;

/** **The identities, asserted where a test can reach them.** */
export declare function assertCreditPrice(reading: CreditPrice): string;
