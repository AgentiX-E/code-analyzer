/** The four arms the harness can be asked for. */
export declare const MODES: readonly ['off', 'on', 'fold', 'shipped'];

/** The cap R-234 registered the fold over. */
export declare const FOLDED_SITE_CAP: 3;

/** The configuration the product ships, as read from `review-defaults.json`. */
export interface ShippedKnobs {
  secondConcern: boolean;
  foldSameSite: boolean;
  sameSiteConcerns: number;
}

export interface ResolvedSecondConcern {
  mode: 'off' | 'on' | 'fold' | 'shipped';
  secondConcern: boolean;
  foldSameSite: boolean;
  sameSiteConcerns: number;
}

/**
 * The three knobs one arm runs with, plus the name of the arm that chose them.
 *
 * Throws when the mode is not one of `MODES`, when the cap is not an integer in 1..8, when a fold names a cap other
 * than 1 or 3, or when `shipped` names a cap the file does not carry.
 */
export declare function resolveSecondConcern(input: {
  mode?: string | null;
  sameSiteConcerns?: string | number | null;
  shipped: ShippedKnobs;
}): ResolvedSecondConcern;
