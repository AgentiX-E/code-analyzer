// **A figure the model was never asked for is not a figure about the reviewer.**
//
// Run `47855340485` reviewed ten pull requests with the reading agent and published P 31.82 % · R 11.97 % · F1 17.39 %.
// Three of those ten produced **zero findings**, and the reason is in the same artifact: its `credit` block moves from
// `totalBalance 6.68` to **`-0.13`**, `agent.firstFailure` carries `DeepSeek API returned status 402: Insufficient
// Balance`, and `spend.failures` is 72 of 325 calls. **Fifty-three of the 117 goldens were never shown to a model at all,
// and the headline counted them as misses.**
//
// **Why this cannot be left to a reader.** The artifact does carry the three facts, in three different blocks, none of
// which says *so do not quote the figure*: `agent.firstFailure` is one string among forty, `credit.after.isAvailable` is
// a boolean whose meaning (`the account has money`) is not the same as its consequence (`this run is incomplete`), and a
// zero-finding row is indistinguishable from a quiet reviewer - which is the whole reason the lanes arm can report one
// honestly. **The shape §X named is "a failure that could not run is not a zero", and this is that failure one level up:
// it was not a row that could not run, it was the account.**
//
// **What this file refuses, and what it deliberately does not.** Two facts are exact and are refused: the account went
// from available to unavailable during the run, and an arm that reports how many pull requests it actually reviewed
// reported fewer than the corpus asked for. **The failure rate is not refused**, because a retry that succeeded is not a
// defect and a threshold on failures would be a number picked to fit one run. And a lane arm that was silent on a pull
// request is not refused either: a reviewer with nothing to say and a reviewer that was never called look identical from
// the rows, so refusing there would forbid the honest case to catch the dishonest one.

/** Why an artifact's figure may not be quoted. Named, because a caller that cannot tell two refusals apart cannot fix either. */
export const COMPLETENESS_REFUSALS = {
  /** The provider's account had no balance when the run ended, so some calls were refused rather than answered. */
  CREDIT_EXHAUSTED: 'credit-exhausted',
  /** The arm reports fewer pull requests reviewed than the corpus asked for. */
  UNREVIEWED_PULLS: 'unreviewed-pulls',
};

/**
 * **Whether the rows behind a published figure were all reachable.**
 *
 * Returns `{ complete, reasons, facts }`. `facts` travels even when the verdict is `complete`, because the numbers that
 * decide the verdict are the numbers a reader would otherwise have to find in three blocks.
 */
export function completenessOf(artifact) {
  const reasons = [];
  const credit = artifact?.credit ?? {};
  const after = credit.after ?? {};
  const before = credit.before ?? {};
  const agent = artifact?.agent ?? {};
  const configuration = artifact?.configuration ?? {};
  const prsReviewed = Number.isInteger(artifact?.prsReviewed) ? artifact.prsReviewed : null;
  const agentPulls = Number.isInteger(agent.pulls) ? agent.pulls : null;

  // **`probed` first.** An artifact whose run could not ask the provider for a balance carries no claim either way, and
  // reading an absent probe as `false` would refuse every run whose endpoint has no balance API.
  if (after.probed === true && after.isAvailable === false) {
    reasons.push({
      code: COMPLETENESS_REFUSALS.CREDIT_EXHAUSTED,
      detail:
        `the account is ${after.isAvailable === false ? 'out of balance' : 'unavailable'} after the run ` +
        `(${String(before.totalBalance ?? '?')} → ${String(after.totalBalance ?? '?')} ${String(after.currency ?? '')}), ` +
        `so calls were refused rather than answered and the rows they would have read are counted as misses`,
    });
  }

  if (
    configuration.agent === true &&
    agentPulls !== null &&
    prsReviewed !== null &&
    agentPulls < prsReviewed
  ) {
    reasons.push({
      code: COMPLETENESS_REFUSALS.UNREVIEWED_PULLS,
      detail:
        `the reading arm reviewed ${String(agentPulls)} of the ${String(prsReviewed)} pull requests the corpus ` +
        `scored, so ${String(prsReviewed - agentPulls)} row(s) of the denominator were never shown to it` +
        (typeof agent.firstFailure === 'string'
          ? ` (first failure: ${agent.firstFailure.slice(0, 160)})`
          : ''),
    });
  }

  return {
    complete: reasons.length === 0,
    reasons,
    facts: {
      prsReviewed,
      agentPulls,
      creditBefore: before.probed === true ? (before.totalBalance ?? null) : null,
      creditAfter: after.probed === true ? (after.totalBalance ?? null) : null,
      creditAvailableAfter: after.probed === true ? after.isAvailable === true : null,
      calls: typeof artifact?.spend?.calls === 'number' ? artifact.spend.calls : null,
      failures: typeof artifact?.spend?.failures === 'number' ? artifact.spend.failures : null,
      // **And the rows that produced nothing**, which is a description rather than a refusal: a lane arm may be silent.
      silentPullRequests: Array.isArray(artifact?.coverage?.byPullRequest)
        ? artifact.coverage.byPullRequest.filter((row) => row?.emitted === 0).length
        : null,
    },
  };
}
