// **A stated budget stops the next call and names the call it stopped.**
//
// The end-to-end case `a-review-reports-what-it-spent-and-stops-at-the-ceiling` proves the bill the engine reports is
// the ledger's, request for request, against a server that counts requests. The unit half is the arithmetic and the
// refusal: a ceiling is exact - no call is *sent* once the recorded spend has reached it - and the error says what was
// spent, against what ceiling, and which call was refused.

import { describe, expect, it } from 'vitest';

import {
  CostBudget,
  CostLedger,
  LLMBudgetError,
  cacheNeutralUsdOf,
  costUsdOf,
} from '../../packages/intelligence/src/review/llm/cost.js';

import type { CostEntry } from '../../packages/intelligence/src/review/llm/cost.js';

function entry(overrides: Partial<CostEntry> = {}): CostEntry {
  return {
    at: '2026-11-10T02:00:00.000Z',
    model: 'deepseek-chat',
    tag: 'review',
    usage: {
      promptTokens: 1000,
      completionTokens: 200,
      totalTokens: 1200,
      cacheHitTokens: 0,
      cacheMissTokens: 1000,
    },
    costUsd: 0.004,
    attempt: 0,
    outcome: 'ok',
    durationMs: 120,
    ...overrides,
  };
}

describe('the ledger sums what it was told, and keeps the entries', () => {
  it('sums only the priced calls and counts a failure apart from a call', () => {
    const ledger = new CostLedger();
    ledger.record(entry({ costUsd: 0.004 }));
    ledger.record(entry({ costUsd: 0.002, tag: 'judge' }));
    ledger.record(entry({ costUsd: 0, outcome: 'error', attempt: 1, error: 'timeout' }));
    ledger.record(entry({ costUsd: null, model: 'unknown-model' }));

    expect(ledger.spentUsd).toBeCloseTo(0.006, 10);
    expect(ledger.size).toBe(4);
    const totals = ledger.totals();
    expect(totals.calls).toBe(3);
    expect(totals.failures).toBe(1);
    expect(totals.unpricedCalls).toBe(1);
    expect(totals.retries).toBe(1);
    expect(totals.costUsd).toBeCloseTo(0.006, 10);
  });

  it('orders the parts worst first, so the expensive lane is the first line', () => {
    const ledger = new CostLedger();
    ledger.record(entry({ tag: 'judge', costUsd: 0.001 }));
    ledger.record(entry({ tag: 'security', costUsd: 0.009 }));
    expect(ledger.byTag().map((group) => group.tag)).toEqual(['security', 'judge']);
  });

  it('resets to an empty bill for the next unit of work', () => {
    const ledger = new CostLedger();
    ledger.record(entry());
    ledger.reset();
    expect(ledger.size).toBe(0);
    expect(ledger.spentUsd).toBe(0);
  });
});

describe('the ceiling is a refusal before the request, not a report after it', () => {
  it('allows a call below the ceiling and refuses the one that reaches it', () => {
    const ledger = new CostLedger();
    const budget = new CostBudget(0.01, ledger);
    ledger.record(entry({ costUsd: 0.004 }));
    expect(() => {
      budget.assertAffordable('architecture');
    }).not.toThrow();

    ledger.record(entry({ costUsd: 0.006 }));
    let thrown: unknown;
    try {
      budget.assertAffordable('security');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(LLMBudgetError);
    const refusal = thrown as LLMBudgetError;
    expect(refusal.ceilingUsd).toBe(0.01);
    expect(refusal.spentUsd).toBeCloseTo(0.01, 10);
    expect(refusal.tag).toBe('security');
    expect(refusal.message).toContain('The "security" call was refused before it was sent.');
  });

  it('refuses immediately at a zero ceiling, so an unbudgeted run cannot pass by spending nothing', () => {
    const ledger = new CostLedger();
    const budget = new CostBudget(0, ledger);
    expect(() => {
      budget.assertAffordable('review');
    }).toThrow(LLMBudgetError);
  });
});

describe('pricing reads the table and refuses a model it does not know', () => {
  const at = new Date('2026-11-10T02:00:00Z');

  it('prices a known model and answers null for an unknown one', () => {
    const priced = costUsdOf(
      {
        promptTokens: 1000,
        completionTokens: 200,
        totalTokens: 1200,
        cacheHitTokens: 0,
        cacheMissTokens: 1000,
      },
      'deepseek-chat',
      at,
    );
    expect(priced).toBeGreaterThan(0);
    expect(
      costUsdOf({ promptTokens: 10, completionTokens: 1, totalTokens: 11 }, 'no-such-model', at),
    ).toBeNull();
  });

  it('prices a cached prompt no higher than a cold one, and the neutral figure ignores the split', () => {
    const warm = entry({
      costUsd: costUsdOf(
        {
          promptTokens: 1000,
          completionTokens: 200,
          totalTokens: 1200,
          cacheHitTokens: 1000,
          cacheMissTokens: 0,
        },
        'deepseek-chat',
        at,
      ),
    });
    const cold = cacheNeutralUsdOf(warm);
    expect(cold).not.toBeNull();
    expect(cold!).toBeGreaterThan(warm.costUsd!);
  });
});
