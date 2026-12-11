// **Declarations for the readback**, because the page generator imports its guard and the type-check gate refuses an
// implicit `any` on a `.mjs` module.

/**
 * Refuses a configuration that is not the one `review-defaults.json` carries.
 *
 * Three keys - the ones the fold moved - and not the eight a promotion covers: this guard is asked about readbacks, and a
 * readback of a historical arm is also a legitimate thing to compute.
 */
export declare function assertShippedConfiguration(
  configuration: Record<string, unknown> | null | undefined,
  shipped: {
    knobs: { sameSiteConcerns?: unknown; secondConcern?: unknown; foldSameSite?: unknown };
  },
): void;
