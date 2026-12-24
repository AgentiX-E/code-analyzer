// @code-analyzer — declaration for `scripts/aacr-complement-price.mjs`

export declare const READING_VERSION: string;
export declare const RECORD_PATH: string;
export declare const AIM_PATH: string;
export declare const PRICE_PATH: string;
export declare const OUT_PATH: string;

export interface CallPopulation {
  readonly pullRequests: number;
  readonly commentedPullRequests: number;
  readonly commentedFiles: number;
  readonly findings: number;
}

export interface FamilyBar {
  readonly family: string;
  readonly comments: number;
  readonly creditsRequired: number;
  readonly conversion: number;
  readonly reachable: boolean;
}

export interface ComplementPrice {
  readonly version: string;
  readonly comment: readonly string[];
  readonly rowSet: CallPopulation;
  readonly atLine: number;
  readonly creditsRequired: number;
  readonly conversionRequired: number;
  readonly creditsPerCallRequired: number;
  readonly families: readonly FamilyBar[];
}

export declare function callPopulation(record: unknown): CallPopulation;
export declare function familyBars(aim: unknown): FamilyBar[];
export declare function complementPrice(
  record: unknown,
  aim: unknown,
  price: unknown,
): ComplementPrice;
export declare function assertComplementPrice(record: unknown): string;
