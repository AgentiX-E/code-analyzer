// A run that could not be funded is refused before it starts, not after an hour of `402`s
//
// Run `48651093610` is the case. The harness prints the provider's own balance as its first act — `GET /user/balance`,
// `totalBalance: "-0.05"` — and then reviewed fifty pull requests anyway. **4 950 calls came back
// `402 Insufficient Balance`**, 1 055 of 3 260 lane calls went unanswered (32.36 % against a 2 % ceiling), 36 of 50
// pull requests produced no finding at all, and the completeness gate refused the artifact at 22:21. **The gate was
// right and an hour late**: it asks whether the calls answered, and the balance line had already answered whether they
// could.
//
// **The refusal is deliberately narrow.** A probe that could not run, a balance endpoint that rejects the key, a balance
// of twelve cents — none of those is a statement that the run cannot proceed. Only **a balance at or below zero** is a
// fact about the account rather than about the run, and pricing a fifty-pull-request run from a probe would be inventing
// a threshold nobody measured. So the guard refuses on insufficiency and stays silent on sufficiency: **a preflight that
// guesses is a preflight that refuses runs which would have worked.**

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  creditRefusal,
  creditRefusalMessage,
} from '../../../.github/scripts/lib/credit-preflight.mjs';

const BENCH = readFileSync(join(process.cwd(), '.github/scripts/aacr-bench.mjs'), 'utf-8');

describe('creditRefusal — the reading that makes every call impossible', () => {
  it('refuses the balance the failed run actually reported', () => {
    const refusal = creditRefusal({
      probed: true,
      ok: true,
      isAvailable: false,
      currency: 'CNY',
      totalBalance: '-0.05',
      grantedBalance: '0.00',
      toppedUpBalance: '-0.05',
    });
    expect(refusal?.reason).toBe('account-unavailable');
  });

  it('refuses a zero balance even when the provider still calls the account available', () => {
    // The two signals are independent: `is_available` describes the account's state, the balance describes what it can
    // pay for, and **a balance of exactly zero funds nothing**.
    expect(
      creditRefusal({ probed: true, ok: true, isAvailable: true, totalBalance: '0.00' }),
    ).toEqual({
      reason: 'no-credit',
      detail: 'the balance is 0.00',
    });
  });

  it('names the balance and its currency in the refusal', () => {
    const refusal = creditRefusal({
      probed: true,
      ok: true,
      isAvailable: true,
      totalBalance: '-0.05',
      currency: 'CNY',
    });
    expect(refusal?.reason).toBe('no-credit');
    expect(refusal?.detail).toBe('the balance is -0.05 CNY');
  });

  it('says nothing about a balance it cannot read as a number', () => {
    for (const totalBalance of [undefined, null, '', 'unknown', '--']) {
      expect(creditRefusal({ probed: true, ok: true, totalBalance })).toBeNull();
    }
  });

  it('says nothing when the probe itself did not run or was rejected', () => {
    // **A probe failure is a fact about the probe.** A missing key, a balance endpoint that answers `401`, a network
    // timeout: each of those is a reason to run and find out, not a reason to refuse.
    expect(creditRefusal({ probed: false, reason: 'no key in the environment' })).toBeNull();
    expect(
      creditRefusal({ probed: true, ok: false, status: 401, body: 'unauthorized' }),
    ).toBeNull();
    expect(creditRefusal(null)).toBeNull();
    expect(creditRefusal('nonsense')).toBeNull();
  });

  it('does not refuse a balance that is merely small', () => {
    // The run that failed this round had **97.71 CNY** by the time it ended, and the next pair of arms was dispatched on
    // it. A threshold invented here would have refused that dispatch.
    expect(
      creditRefusal({ probed: true, ok: true, totalBalance: '97.71', currency: 'CNY' }),
    ).toBeNull();
    expect(creditRefusal({ probed: true, ok: true, totalBalance: '0.01' })).toBeNull();
  });
});

describe('the sentence a refused run prints', () => {
  it('carries the balance, the size of what was not attempted, and the two exits', () => {
    const message = creditRefusalMessage(
      { reason: 'no-credit', detail: 'the balance is -0.05 CNY' },
      50,
    );
    expect(message).toContain('the balance is -0.05 CNY');
    expect(message).toContain('50 pull request(s) were not attempted');
    expect(message).toContain('Top up the account or switch `provider`');
  });
});

describe('the harness — where the guard sits', () => {
  it('refuses after the balance is read and before the first pull request is reviewed', () => {
    const guard = BENCH.indexOf('creditRefusal(creditBefore)');
    const reading = BENCH.indexOf('AACR-BENCH credit before');
    const loop = BENCH.indexOf('for (const pr of rows) {');
    expect(reading).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(reading);
    // **The anchor is the loop that spends money**, not a function definition: a guard placed above a definition buys
    // nothing, which is the trap `assertCompetitorCoversSlice` was moved for in §256.3.
    expect(guard).toBeLessThan(loop);
  });

  it('exits rather than continuing when the account cannot fund the run', () => {
    const guard = BENCH.slice(BENCH.indexOf('creditRefusalHere !== null'));
    expect(guard.slice(0, 200)).toContain('process.exit(2)');
  });
});
