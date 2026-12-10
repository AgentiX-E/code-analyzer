// **The one reading that makes every call in a run impossible, taken before the run instead of after it.**
//
// Run `48651093610` reviewed fifty pull requests for fifty-six minutes and returned nothing usable: **4 950 calls came
// back `402 Insufficient Balance`**, 1 055 of 3 260 lane calls went unanswered (32.36 % against a 2 % ceiling), and the
// completeness gate refused the artifact — which is the gate doing exactly its job. But the run's own first line was
// `credit before: {"totalBalance":"-0.05"}`, printed at 21:26 and read by nobody until 22:21. **The account could not
// fund one call, and the harness found out by making seven thousand of them.**
//
// This module is the arithmetic that turns that reading into a refusal. It is deliberately narrow: it refuses only on a
// **positive reading of insufficiency** — a balance at or below zero, or an account the provider says is unavailable —
// and stays silent on everything else. A probe that could not run, a key the balance endpoint rejects, a balance of
// twelve cents: none of those is a statement that the run cannot proceed, and a preflight that guessed at how much a
// fifty-pull-request run costs would refuse runs that would have succeeded.

/**
 * **The refusal a balance reading implies, or `null` when it implies none.**
 *
 * `reading` is what `creditPosition()` returns: `{ probed, ok, isAvailable, totalBalance, currency }` on a successful
 * probe and something else entirely on a failed one. **Only the successful shape can refuse**, because every other shape
 * is a fact about the probe rather than about the account.
 */
export function creditRefusal(reading) {
  if (reading === null || typeof reading !== 'object') return null;
  if (reading.probed !== true || reading.ok !== true) return null;
  if (reading.isAvailable === false) {
    return {
      reason: 'account-unavailable',
      detail: 'the provider reports the account as unavailable, so no call in this run can succeed',
    };
  }
  // **`Number(null)` is `0` and `Number('')` is `0`**, so a field that is absent or blank would read as an empty account
  // and refuse a run that nothing is known about. The type check comes first for that reason: a balance is a number or
  // a numeric string, and anything else is silence.
  const reported = reading.totalBalance;
  if (typeof reported !== 'number' && typeof reported !== 'string') return null;
  if (typeof reported === 'string' && reported.trim() === '') return null;
  const balance = Number(reported);
  if (!Number.isFinite(balance)) return null;
  if (balance > 0) return null;
  const currency = typeof reading.currency === 'string' ? reading.currency.trim() : '';
  return {
    reason: 'no-credit',
    detail: `the balance is ${String(reading.totalBalance)}${currency === '' ? '' : ` ${currency}`}`,
  };
}

/**
 * **The sentence a refused run prints**, so the same words appear in the job and in the section that quotes it.
 *
 * The pull-request count is in it because a reader of a red job needs to know the size of what was not attempted; it is
 * **not** used to price anything, which is the distinction this file exists to keep.
 */
export function creditRefusalMessage(refusal, pullRequests) {
  return `AACR-PREFLIGHT refuses · ${refusal.detail} · ${String(pullRequests)} pull request(s) were not attempted. Top up the account or switch \`provider\`, then dispatch again — a run that starts here spends an hour learning what this line already knows.`;
}
