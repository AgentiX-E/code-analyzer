// @code-analyzer — the declaration for `scripts/aacr-credit-calibrate.mjs`
//
// **The calibration is one row per family, each carrying its context arm, its category arm and whether the two score
// the same verdict.** Every field a reader of `benchmarks/aacr-credit-calibrate.json` quotes is typed here.

/** The artifact that prices the bar (R-325). */
export declare const PRICE_PATH: string;

/** The artifact that places the absent reference comments and carries the labelled sample. */
export declare const ANATOMY_PATH: string;

export declare const READING_VERSION: string;

/** One at-line stratum on the estimator's axis: context level for the aim, corpus category for the calibration. */
export interface CalibrationStratum {
  readonly count: number;
}

/** One arm of the second reading: an estimate, its 95 % Wilson bounds, and the shape a family-only device takes. */
export interface CalibrationArm {
  readonly estimate: number;
  readonly low: number;
  readonly high: number;
  readonly extraComments: number;
  readonly commentsAfter: number;
  readonly creditsRequired: number;
  readonly conversion: number;
  readonly reachable: boolean;
}

/** One family read two ways, with the seats per stratum each arm was computed from. */
export interface FamilyCalibration {
  readonly family: string;
  readonly seats: number;
  readonly context: CalibrationArm;
  readonly category: CalibrationArm;
  readonly byContext: readonly (CalibrationStratum & { readonly context: string })[];
  readonly byCategory: readonly (CalibrationStratum & { readonly category: string })[];
  readonly verdictAgrees: boolean;
}

/** The artifact `creditCalibrate` returns, and the shape `benchmarks/aacr-credit-calibrate.json` holds. */
export interface CreditCalibration {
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
  readonly contextPopulation: readonly {
    readonly context: string;
    readonly atLine: number;
    readonly sampled: number;
  }[];
  readonly population: readonly {
    readonly category: string;
    readonly atLine: number;
    readonly sampled: number;
  }[];
  readonly families: readonly FamilyCalibration[];
  readonly unseen: readonly string[];
  readonly why: readonly string[];
}

/**
 * **The credit bar read a second way: the at-line family counts calibrated on the corpus category beside the
 * context-stratified aim and the verdict both reach.** Throws rather than returning a reading whose calibration does
 * not follow from the seats it quotes or whose context arm disagrees with `creditAim` on the same inputs.
 */
export declare function creditCalibrate(input: {
  readonly price: unknown;
  readonly anatomy: unknown;
}): CreditCalibration;

/** **The identities, asserted where a test can reach them.** */
export declare function assertCreditCalibrate(reading: CreditCalibration): string;
