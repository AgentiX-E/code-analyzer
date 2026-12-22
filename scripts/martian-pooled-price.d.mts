/**
 * The pooled-price record's declarations: the pure arithmetic a test can run over the committed Martian matrices, so
 * the pooled estimate and the re-fill count are checked without a model call or an artifact download.
 */

/** One committed matrix that contributes a row to the pool. */
export interface PooledRecord {
  readonly name: string;
  readonly matrix: string;
}

/** One cut over a record's emitted rows: an agreement floor and/or a set of producer lanes to exclude. */
export interface PooledCut {
  readonly key: string;
  readonly agreementMin: number | null;
  readonly excludeLanes: readonly string[];
}

/** One cut of one record, scored on all 173 goldens and on the Core-158 profile's re-indexed goldens. */
export interface PooledPoint {
  readonly emitted: number;
  readonly truePositives: number;
  readonly coreTruePositives: number;
  readonly goldens: number;
  readonly coreGoldens: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly corePrecision: number;
  readonly coreRecall: number;
  readonly coreF1: number;
}

/** The version of the record this module reads and writes. */
export const POOLED_VERSION: string;

/** The matrices that make up the pool, in dispatch order (the last is the confirmation record). */
export const POOLED_RECORDS: readonly PooledRecord[];

/** How many leading records form the pre-confirmation estimate. */
export const PRE_CONFIRMATION_RECORDS: number;

/** The cuts this record prices. */
export const POOLED_CUTS: readonly PooledCut[];

/** The golden categories of every pull request, keyed by pull request URL, read from the committed corpus. */
export function goldenCategoriesOf(directory: string): Record<string, string[]>;

/** One cut of one record's emitted rows, scored by maximum matching inside each pull request. */
export function priceCut(
  matrix: unknown,
  goldenCategories: Record<string, string[]>,
  cut: PooledCut,
): PooledPoint;

/** How many candidates a gate-first order restores in a recorded pre-cap pool. */
export function refillOf(
  precap: unknown,
  options: { readonly budget: number; readonly agreementMin: number },
): {
  readonly pool: number;
  readonly emitted: number;
  readonly admitted: number;
  readonly gateFirst: number;
  readonly refill: number;
};
