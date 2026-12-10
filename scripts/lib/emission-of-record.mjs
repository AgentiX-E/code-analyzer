// @code-analyzer/scripts — the budget an artifact *records* and the budget its policy *cuts at* are one number
//
// **The failure this file exists to make impossible.** Run `48540900587` was dispatched at `pull_request_budget: 20`.
// The artifact said twenty in `configuration.pullRequestBudget` and twenty again in
// `configuration.pullRequestArmBudget`, the engine's pull-request arm really did receive twenty, and **the headline was
// cut at twelve** — because the point every figure is published at is the policy table, and the input only ever reached a
// different arm. The artifact looked like a run at twenty and was a run at twelve: **270 comments, which is exactly the
// twelve-cut of its own 477-row pool, where the twenty-cut is 326.**
//
// **Two fields that agree because one variable wrote both is not a proof.** The promotion gate reads
// `configuration.pullRequestArmBudget` and checks it against `pullRequestArm.budgetPerPullRequest`; both are written by
// the harness from `PR_BUDGET`, so the check says the number reached the artifact and says nothing about the arm the
// headline is read from. **This module asks the question the gate could not: what does the policy this figure was cut
// with actually cut at?**
//
// **It refuses rather than warns**, because a figure whose two halves disagree is a figure about a configuration nobody
// ran, and the repository's rule for those is that they are not published (§231, one level over).

/**
 * **The budget a policy cuts at**, read from the steps themselves rather than from a field beside them.
 *
 * `null` when the steps carry no budget step — a policy that posts everything — because that is a real configuration and
 * not a missing value.
 */
export function policyBudgetOf(steps) {
  const step = (steps ?? []).find((entry) => entry?.kind === 'budget');
  return step === undefined ? null : Number(step.k);
}

/**
 * **Assert that the configuration an artifact records is the configuration its policy applied.**
 *
 * Returns the pair it compared, so a caller can print it; throws with both numbers and the run's shape when they differ.
 * An artifact that carries no `emissionRules` (a skip marker) or no `configuration.pullRequestBudget` (a run older than
 * the field) is not checked: an absent value is not a disagreement, and inventing one would refuse figures that are
 * merely old.
 */
export function assertEmissionOfRecord(artifact) {
  const recorded = artifact?.configuration?.pullRequestBudget;
  const steps = artifact?.emissionRules?.shipped?.steps;
  if (recorded === undefined || recorded === null || !Array.isArray(steps)) {
    return { recorded: recorded ?? null, applied: null, checked: false };
  }
  const applied = policyBudgetOf(steps);
  if (applied !== Number(recorded)) {
    throw new Error(
      `the artifact records pullRequestBudget ${String(recorded)} and its shipped policy cuts at ` +
        `${applied === null ? 'no budget at all' : String(applied)} — a figure whose configuration and policy disagree ` +
        `is a figure about a configuration nobody ran, and it is not published`,
    );
  }
  return { recorded: Number(recorded), applied, checked: true };
}
