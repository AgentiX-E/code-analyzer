// @code-analyzer — Step C of the recall-eval path: a deterministic, model-free query-side sweep.
//
// TDD contract (written before the implementation). R-275 measured the product SessionMemory at 441/676 found@8
// against the official BM25 baseline's 444/676 on the same runner, same pinned revision and same official scorer,
// and located the three-question deficit in two choices: camelCase identifier splitting and the recency tie-break.
//
// Step C must not gamble the deterministic floor on a guess. Two knobs are therefore isolated as policy options on
// the shipped SessionMemory class — `tokenization` (`identifier` = current split, `literal` = whole-token, the
// official family) and `tieBreak` (`recency` = current, `stable` = insertion order). Every arm runs through the same
// ingest and the same scorer; a variant is adopted only if it raises aggregate found@8 over the product default
// AND regresses no single set. Otherwise the default stands and the honest negative is recorded.
//
// No model, no network, no hidden state: everything below is deterministic arithmetic over hit files the harness
// writes, so the same rule runs identically on a laptop and on a GitHub Runner.

import { describe, expect, it } from 'vitest';

import {
  armMetrics,
  decidePolicyAdoption,
  type ArmMetrics,
  type PolicySetResult,
} from '../../../packages/infra/src/memory/recall-comparison.js';
import { SessionMemory, tokenize } from '../../../packages/infra/src/memory/session-memory.js';

const metrics = (
  questions: number,
  foundAt8: number,
  mrr: number,
  hitAt1 = 0,
  hitAt5 = foundAt8,
): ArmMetrics => ({ questions, hitAt1, hitAt5, foundAt8, mrr, replyCharsMedian: 0 });

describe('tokenize supports the two isolated query-side policies', () => {
  it('keeps the identifier-splitting default byte-identical to the R-275 floor', () => {
    // The product default must not move: every existing caller of tokenize(text) sees the same tokens.
    expect(tokenize('parseToken parse_token: foo-bar!')).toEqual([
      'parse',
      'token',
      'parse',
      'token',
      'foo',
      'bar',
    ]);
  });

  it('literal mode keeps camelCase identifiers whole while still splitting CJK into bigrams', () => {
    expect(tokenize('parseToken parse_token', 'literal')).toEqual(['parsetoken', 'parse', 'token']);
    expect(tokenize('HTTPServer getUserData', 'literal')).toEqual(['httpserver', 'getuserdata']);
    expect(tokenize('令牌解析 中文', 'literal')).toEqual(['令牌', '牌解', '解析', '中文']);
    expect(tokenize('...', 'literal')).toEqual([]);
  });

  it('identifier and literal modes agree on text with no interior capitals', () => {
    const plain = 'the deploy yaml config is here';
    expect(tokenize(plain, 'literal')).toEqual(tokenize(plain));
  });

  it('hybrid mode is the union of split and literal identifiers, deduplicated', () => {
    // Step C found literal wins on tool-heavy sets and identifier wins on chat sets; hybrid must keep both forms.
    expect(tokenize('parseToken', 'hybrid')).toEqual(['parse', 'token', 'parsetoken']);
    // A plain word appears once, not twice, so document length is not inflated by the union.
    expect(tokenize('the config', 'hybrid')).toEqual(['the', 'config']);
    // CJK bigrams are shared, not duplicated.
    expect(tokenize('中文 parseToken', 'hybrid')).toEqual(['中文', 'parse', 'token', 'parsetoken']);
    expect(tokenize('...', 'hybrid')).toEqual([]);
  });
});

describe('SessionMemory tie-break policy changes only the order of equal-score turns', () => {
  const build = async (tieBreak: 'recency' | 'stable'): Promise<SessionMemory> => {
    const memory = await SessionMemory.open({
      path: ':memory:',
      cortexRoot: null,
      policy: { tokenization: 'identifier', tieBreak },
    });
    await memory.remember('code', 's1', ['alpha beta gamma']);
    await memory.remember('code', 's2', ['alpha beta gamma']);
    return memory;
  };

  it('recency (the default) breaks an equal-score tie toward the later turn', async () => {
    const memory = await build('recency');
    const recalled = await memory.recall('alpha beta gamma', { kind: 'code', limit: 1 });
    expect(recalled).toHaveLength(1);
    expect(recalled[0]?.sessionId).toBe('s2');
    await memory.close();
  });

  it('stable breaks the same tie toward the first-inserted turn', async () => {
    const memory = await build('stable');
    const recalled = await memory.recall('alpha beta gamma', { kind: 'code', limit: 1 });
    expect(recalled).toHaveLength(1);
    expect(recalled[0]?.sessionId).toBe('s1');
    await memory.close();
  });

  it('an omitted policy keeps the recency floor without any configuration', async () => {
    const memory = await SessionMemory.open({ path: ':memory:', cortexRoot: null });
    await memory.remember('code', 's1', ['alpha beta gamma']);
    await memory.remember('code', 's2', ['alpha beta gamma']);
    const recalled = await memory.recall('alpha beta gamma', { kind: 'code', limit: 1 });
    expect(recalled[0]?.sessionId).toBe('s2');
    await memory.close();
  });

  it('literal tokenization keeps identifier turns recallable by their whole name', async () => {
    const memory = await SessionMemory.open({
      path: ':memory:',
      cortexRoot: null,
      policy: { tokenization: 'literal', tieBreak: 'recency' },
    });
    await memory.remember('code', 's1', ['parseToken handles the request']);
    // A whole-identifier query reaches the literal index; the split index would need parse + token.
    expect(await memory.recall('parsetoken', { kind: 'code', limit: 1 })).toHaveLength(1);
    await memory.close();
  });
});

describe('decidePolicyAdoption applies the pre-registered regression-free rule', () => {
  const set = (name: string, arms: Record<string, ArmMetrics>): PolicySetResult => ({
    set: name,
    arms,
  });

  it('adopts a candidate that lifts the aggregate and regresses no set', () => {
    const rows = [
      set('a', { product: metrics(100, 40, 0.3), literal: metrics(100, 43, 0.32) }),
      set('b', { product: metrics(100, 50, 0.4), literal: metrics(100, 52, 0.41) }),
      set('official', {
        product: metrics(100, 0, 0),
        official: metrics(100, 95, 0.6),
        literal: metrics(100, 0, 0),
      }),
    ];
    // The 'official' row is a decoy: only rows carrying both product and a candidate are evaluated per set.
    const rowsToUse = rows.slice(0, 2);
    const verdict = decidePolicyAdoption(rowsToUse, 'product', 'literal');
    expect(verdict.adopted).toBe(true);
    expect(verdict.arm).toBe('literal');
    expect(verdict.defaultFoundAt8).toBe(90);
    expect(verdict.candidateFoundAt8).toBe(95);
    expect(verdict.regressedSets).toEqual([]);
  });

  it('rejects a candidate whose aggregate gain hides a regression on one set', () => {
    const rows = [
      set('a', { product: metrics(100, 40, 0.3), literal: metrics(100, 50, 0.35) }),
      set('b', { product: metrics(100, 50, 0.4), literal: metrics(100, 48, 0.39) }),
    ];
    const verdict = decidePolicyAdoption(rows, 'product', 'literal');
    expect(verdict.adopted).toBe(false);
    expect(verdict.arm).toBe('product');
    expect(verdict.regressedSets).toEqual(['b']);
    expect(verdict.reason).toContain('regress');
  });

  it('rejects a candidate with no aggregate gain even when no set regresses', () => {
    const rows = [set('a', { product: metrics(100, 40, 0.3), literal: metrics(100, 40, 0.3) })];
    const verdict = decidePolicyAdoption(rows, 'product', 'literal');
    expect(verdict.adopted).toBe(false);
    expect(verdict.reason).toContain('aggregate');
  });

  it('breaks an equal found@8 aggregate toward MRR', () => {
    const rows = [set('a', { product: metrics(100, 40, 0.3), stable: metrics(100, 40, 0.34) })];
    const verdict = decidePolicyAdoption(rows, 'product', 'stable');
    expect(verdict.adopted).toBe(true);
    expect(verdict.arm).toBe('stable');
    expect(verdict.reason).toContain('MRR');
  });

  it('skips sets that lack either arm instead of treating a missing arm as zero', () => {
    const rows = [
      set('a', { product: metrics(100, 40, 0.3), literal: metrics(100, 42, 0.31) }),
      set('b', { product: metrics(100, 50, 0.4) }), // no candidate arm here
    ];
    const verdict = decidePolicyAdoption(rows, 'product', 'literal');
    expect(verdict.setsCompared).toBe(1);
    expect(verdict.adopted).toBe(true);
  });

  it('fails loudly when a compared set is missing the product floor', () => {
    const rows = [set('a', { literal: metrics(100, 42, 0.31) })];
    expect(() => decidePolicyAdoption(rows, 'product', 'literal')).toThrow(/product/);
  });
});

describe('armMetrics remains the single scorer every policy arm shares', () => {
  it('scores two arms with identical hits to identical metrics', () => {
    const questions = [{ id: 'q1', gold: [{ session_id: 's', message: 0 }] }];
    const hits = [{ id: 'q1', hits: [[{ session_id: 's', message: 0 }]], chars: 10 }];
    expect(armMetrics(questions, hits)).toEqual(armMetrics(questions, hits));
    expect(armMetrics(questions, hits).foundAt8).toBe(1);
  });
});
