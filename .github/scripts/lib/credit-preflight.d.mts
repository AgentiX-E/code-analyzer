/**
 * **The declaration for `credit-preflight.mjs`, so the guard's arithmetic is asserted rather than read off a log.**
 *
 * The module is `.mjs` because the harness calls it with plain `node`; every other helper in this directory keeps a
 * `.d.mts` beside it for the same reason (see `run-config.d.mts`): **a predicate only exercised through a job that fails
 * once a month is a predicate nobody has tested.**
 */

/** What `GET /user/balance` returns on a successful probe. */
export interface CreditReading {
  probed: boolean;
  ok?: boolean;
  isAvailable?: boolean | null;
  currency?: string | null;
  totalBalance?: string | number | null;
  grantedBalance?: string | null;
  toppedUpBalance?: string | null;
  status?: number;
  body?: string;
  reason?: string;
}

/** Why a run was refused, in the two shapes that can be a fact about the account. */
export interface CreditRefusal {
  reason: 'account-unavailable' | 'no-credit';
  detail: string;
}

export function creditRefusal(reading: unknown): CreditRefusal | null;

export function creditRefusalMessage(refusal: CreditRefusal, pullRequests: number): string;
