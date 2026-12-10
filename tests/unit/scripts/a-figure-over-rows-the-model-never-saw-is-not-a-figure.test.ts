// **A figure the model was never asked for is not a figure about the reviewer, and the artifact has to say so itself.**
//
// Run `47855340485` is the case. Ten pull requests, the reading agent, published P 31.82 % · R 11.97 % · F1 17.39 % —
// and three of the ten rows produced **zero findings**, because the provider answered `402 Insufficient Balance` from
// the middle of the run onward: `credit` moves `6.68 → -0.13`, `agent.firstFailure` carries the message, `spend.failures`
// is 72 of 325 calls, and **53 of the 117 goldens were never shown to a model**. The headline counted them as misses.
//
// **Every fact needed to notice this was already in the artifact and none of them said what to do with it.** That is the
// defect this file guards: not a missing measurement but an unread one.

import { describe, expect, it } from 'vitest';

import { COMPLETENESS_REFUSALS, completenessOf } from '../../../scripts/lib/completeness.mjs';

/** Run 47855340485, in the fields that decide the verdict. */
const CREDIT_EXHAUSTED = {
  prsReviewed: 10,
  configuration: { agent: true },
  agent: {
    pulls: 7,
    firstFailure:
      'DeepSeek API returned status 402: {"error":{"message":"Insufficient Balance","type":"insufficient_balance_error"}}',
  },
  credit: {
    before: { probed: true, isAvailable: true, totalBalance: '6.68', currency: 'CNY' },
    after: { probed: true, isAvailable: false, totalBalance: '-0.13', currency: 'CNY' },
  },
  spend: { calls: 325, failures: 72, retries: 54 },
  coverage: {
    byPullRequest: [
      { pr: 'a', goldens: 19, emitted: 22, covered: [0, 1, 2, 3] },
      { pr: 'b', goldens: 32, emitted: 0, covered: [] },
      { pr: 'c', goldens: 16, emitted: 0, covered: [] },
    ],
  },
};

/** The same run with credit left, so the two refusals can be told apart. */
const FUNDED = {
  ...CREDIT_EXHAUSTED,
  agent: { pulls: 10 },
  credit: {
    before: { probed: true, isAvailable: true, totalBalance: '6.68', currency: 'CNY' },
    after: { probed: true, isAvailable: true, totalBalance: '6.51', currency: 'CNY' },
  },
  spend: { calls: 325, failures: 0, retries: 0 },
};

describe('a figure may not be quoted when its rows were not reachable', () => {
  it('refuses the run the balance ran out in, and names both reasons', () => {
    const verdict = completenessOf(CREDIT_EXHAUSTED);
    expect(verdict.complete).toBe(false);
    expect(verdict.reasons.map((reason: { code: string }) => reason.code)).toEqual([
      COMPLETENESS_REFUSALS.CREDIT_EXHAUSTED,
      COMPLETENESS_REFUSALS.UNREVIEWED_PULLS,
    ]);
  });

  it('says which rows were never shown to a model, in the refusal itself', () => {
    // **The sentence has to be actionable.** "Incomplete" without the counts sends the next reader to the artifact to
    // rediscover the same three numbers; with them, the next action is topping up an account.
    const verdict = completenessOf(CREDIT_EXHAUSTED);
    const unreviewed = verdict.reasons.find(
      (reason: { code: string }) => reason.code === COMPLETENESS_REFUSALS.UNREVIEWED_PULLS,
    );
    expect(unreviewed?.detail).toContain('7 of the 10 pull requests');
    expect(unreviewed?.detail).toContain('Insufficient Balance');
  });

  it('passes the same run once the account kept its balance', () => {
    const verdict = completenessOf(FUNDED);
    expect(verdict.complete).toBe(true);
    expect(verdict.reasons).toEqual([]);
    expect(verdict.facts.agentPulls).toBe(10);
  });

  it('does not refuse a silent lane arm, because a reviewer with nothing to say looks the same', () => {
    // **The case the guard must not catch.** `configuration.agent` is false and one row emitted nothing; a lane arm that
    // is quiet on a pull request is the honest case, and refusing it would forbid the truth to catch the lie.
    const verdict = completenessOf({
      ...FUNDED,
      configuration: { agent: false },
      agent: { pulls: 0 },
    });
    expect(verdict.complete).toBe(true);
    // The count still travels, so a reader can see the silence without the guard treating it as a failure.
    expect(verdict.facts.silentPullRequests).toBe(2);
  });

  it('says nothing about credit when the endpoint has no balance API', () => {
    // **An absent probe is not a failing probe.** Reading `probed: false` as "no money" would refuse every run against a
    // provider that does not expose a balance, which is most of them.
    const verdict = completenessOf({
      ...FUNDED,
      credit: { before: { probed: false }, after: { probed: false } },
    });
    expect(verdict.complete).toBe(true);
    expect(verdict.facts.creditAvailableAfter).toBeNull();
  });

  it('refuses a balance that was already empty before the run, not only one that emptied during it', () => {
    const verdict = completenessOf({
      ...FUNDED,
      credit: {
        before: { probed: true, isAvailable: false, totalBalance: '-0.01', currency: 'CNY' },
        after: { probed: true, isAvailable: false, totalBalance: '-0.20', currency: 'CNY' },
      },
    });
    expect(verdict.complete).toBe(false);
    expect(verdict.reasons[0]?.code).toBe(COMPLETENESS_REFUSALS.CREDIT_EXHAUSTED);
    expect(verdict.reasons[0]?.detail).toContain('-0.01 → -0.20');
  });

  it('refuses a run whose lanes went unanswered, and says how many', () => {
    // **Run `48471659927`, the fold arm, in the only field that decides this.** The account was topped up mid-run
    // (`credit` moves -0.01 -> 90.42), so the credit rule above is silent; the lane ledger is not: 1 040 of 2 655 calls
    // came back `402 Insufficient Balance` and nine of fifty pull requests produced no findings at all. The artifact
    // published F1 37.75 over that, and **no row of it said the model had not been asked**.
    const verdict = completenessOf({
      prsReviewed: 50,
      configuration: { agent: false },
      spend: { calls: 1820, failures: 4350 },
      engineCounters: {
        laneStats: {
          attempted: 2655,
          succeeded: 1615,
          failed: 1040,
          firstError:
            'DeepSeek API returned status 402: {"error":{"message":"Insufficient Balance"}}',
        },
      },
      coverage: {
        byPullRequest: [
          { pr: 'a', goldens: 19, emitted: 0, covered: [] },
          { pr: 'b', goldens: 19, emitted: 12, covered: [0, 1] },
        ],
      },
    });
    expect(verdict.complete).toBe(false);
    expect(verdict.reasons.map((reason: { code: string }) => reason.code)).toEqual([
      COMPLETENESS_REFUSALS.UNANSWERED_CALLS,
    ]);
    expect(verdict.reasons[0]?.detail).toContain('1040 of 2655');
    expect(verdict.reasons[0]?.detail).toContain('Insufficient Balance');
    expect(verdict.facts.unansweredShare).toBeCloseTo(1040 / 2655, 6);
    expect(verdict.facts.unansweredCalls).toBe(1040);
  });

  it('leaves a retried call alone, because a retry that succeeded is a lane the model answered', () => {
    // **The two counters are not the same, which is why one is gated and the other is not.** `spend.failures` counts
    // attempts; `laneStats.failed` counts calls with no answer. A run with 72 retried attempts and no unanswered lane is
    // a run that was asked everything, and refusing it would make the gate report the network instead of the reviewer.
    const verdict = completenessOf({
      ...FUNDED,
      spend: { calls: 325, failures: 72, retries: 54 },
      engineCounters: { laneStats: { attempted: 325, succeeded: 325, failed: 0 } },
    });
    expect(verdict.complete).toBe(true);
    expect(verdict.facts.unansweredShare).toBe(0);
  });

  it('says nothing about lanes in an artifact that predates the ledger', () => {
    // **Absent is not sound**, but it is also not a refusal: every figure published before the ledger existed has no
    // such field, and refusing all of them would rewrite the history rather than protect it. `reviewIntegrity` in a new
    // artifact carries `sound: false` for the same reason - the artifact says what it cannot prove.
    const verdict = completenessOf({
      prsReviewed: 50,
      configuration: { agent: false },
      coverage: { byPullRequest: [] },
    });
    expect(verdict.complete).toBe(true);
    expect(verdict.facts.unansweredShare).toBeNull();
  });

  it('leaves a high failure rate alone, because a retry that succeeded is not a defect', () => {
    // 72 of 325 is the measured run's rate; with the balance intact it is a description, not a refusal. A threshold here
    // would be a number picked to fit one artifact.
    const verdict = completenessOf({ ...FUNDED, spend: { calls: 325, failures: 72, retries: 54 } });
    expect(verdict.complete).toBe(true);
    expect(verdict.facts.failures).toBe(72);
  });
});
