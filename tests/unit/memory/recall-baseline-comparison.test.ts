// @code-analyzer — the recall-eval baseline comparison is the arithmetic the official score.py uses,
// written once so the shipped product and the official baseline are scored by the same rule.
//
// TDD contract (written before the module): a hit is a list of {session_id, message} references; a question's
// `gold` is the same shape. rank is the index of the first hit (within the first K) whose reference is in gold,
// or null when none is found. hit@1/hit@5/found@K/MRR and the median reply size are the exact quantities score.py
// prints. Comparing two arms reports each arm's metrics and declares a winner only from found@K, breaking ties
// by MRR; no model call, no network, no hidden state.

import { describe, expect, it } from 'vitest';

import {
  armMetrics,
  compareArms,
  type HitLine,
  type Question,
  rankOf,
  RECALL_K,
  renderComparisonTable,
} from '../../../packages/infra/src/memory/recall-comparison.js';

const ref = (session_id: string, message: number) => ({ session_id, message });

function question(id: string, gold: ReturnType<typeof ref>[]): Question {
  return { id, gold };
}

function line(id: string, refs: ReturnType<typeof ref>[][], chars = 100): HitLine {
  return { id, hits: refs, chars };
}

describe('rankOf follows the official score.py rank rule', () => {
  it('returns the zero-based index of the first hit that matches any gold reference', () => {
    const gold = [ref('s1', 2)];
    expect(rankOf([[ref('s2', 0)], [ref('s1', 2)]], gold)).toBe(1);
    expect(rankOf([[ref('s1', 2)], [ref('s2', 0)]], gold)).toBe(0);
  });

  it('counts a hit whose inner list contains one of several gold references', () => {
    const gold = [ref('a', 1), ref('b', 7)];
    expect(rankOf([[ref('x', 0)], [ref('b', 7), ref('x', 9)]], gold)).toBe(1);
  });

  it('returns null when no hit within K matches, and ignores hits beyond K', () => {
    const gold = [ref('s1', 0)];
    const beyond = Array.from({ length: RECALL_K + 2 }, (_, i) => [ref('x', i)]);
    beyond[RECALL_K] = [ref('s1', 0)];
    expect(rankOf(beyond, gold)).toBeNull();
    expect(rankOf([], gold)).toBeNull();
    expect(rankOf([[ref('s1', 0)]], [])).toBeNull();
  });
});

describe('armMetrics reproduces score.py quantities', () => {
  const questions = [
    question('q1', [ref('s', 0)]), // found rank 0
    question('q2', [ref('s', 1)]), // found rank 3
    question('q3', [ref('s', 2)]), // not found
  ];
  const lines = [
    line('q1', [[ref('s', 0)]], 100),
    line('q2', [[ref('x', 0)], [ref('x', 1)], [ref('x', 2)], [ref('s', 1)]], 200),
    line('q3', [[ref('x', 9)]], 300),
  ];

  it('computes hit@1, hit@5, found@K, MRR and median reply size over every question', () => {
    const m = armMetrics(questions, lines);
    expect(m.questions).toBe(3);
    expect(m.hitAt1).toBe(1);
    expect(m.hitAt5).toBe(2); // rank 0 and rank 3 are both < 5
    expect(m.foundAt8).toBe(2);
    // ranks: q1 -> 0 => 1/1, q2 -> 3 => 1/4, q3 -> null => 0; divided by all 3 questions.
    expect(m.mrr).toBeCloseTo((1 + 0.25 + 0) / 3, 6);
    expect(m.replyCharsMedian).toBe(200);
  });

  it('rejects a hits file whose ids diverge from the questions', () => {
    expect(() => armMetrics(questions, [line('q1', []), line('q2', [])])).toThrow(/no hits line/);
    expect(() => armMetrics(questions, [...lines, line('q1', [])])).toThrow(/twice/);
    expect(() =>
      armMetrics(questions, [line('q1', [], 100), line('q2', [], 200), line('q4', [], 300)]),
    ).toThrow(/not a question/);
  });

  it('reports zero MRR for an all-miss arm instead of dividing by zero', () => {
    const m = armMetrics(questions, [line('q1', []), line('q2', []), line('q3', [])]);
    expect(m.foundAt8).toBe(0);
    expect(m.mrr).toBe(0);
  });

  it('handles an empty question set without dividing by zero or inventing a median', () => {
    const m = armMetrics([], []);
    expect(m.questions).toBe(0);
    expect(m.mrr).toBe(0);
    expect(m.replyCharsMedian).toBe(0);
  });

  it('computes an even-count median as the mean of the two middle values', () => {
    const qs = [question('a', []), question('b', [])];
    expect(armMetrics(qs, [line('a', [], 10), line('b', [], 20)]).replyCharsMedian).toBe(15);
  });
});

describe('compareArms declares a winner from found@K then MRR', () => {
  const questions = [question('q1', [ref('s', 0)]), question('q2', [ref('s', 1)])];

  it('marks the arm with more found@K as the winner', () => {
    const ours = [line('q1', [[ref('s', 0)]]), line('q2', [[ref('x', 1)]])];
    const official = [line('q1', [[ref('x', 0)]]), line('q2', [[ref('s', 1)]])];
    const c = compareArms('funes-memory', questions, ours, official);
    expect(c.winner).toBe('tie'); // one found each
    expect(c.ours.foundAt8).toBe(1);
    expect(c.official.foundAt8).toBe(1);

    const better = compareArms(
      'swe-chat',
      questions,
      [line('q1', [[ref('s', 0)]]), line('q2', [[ref('s', 1)]])],
      official,
    );
    expect(better.winner).toBe('ours');
    expect(better.deltaFoundAt8).toBe(1);
  });

  it('breaks a found@K tie by MRR and keeps an exact tie as tie', () => {
    const q = [question('q1', [ref('s', 0)])];
    const high = compareArms(
      'x',
      q,
      [line('q1', [[ref('s', 0)]])],
      [line('q1', [[ref('x', 0)], [ref('s', 0)]])],
    );
    expect(high.winner).toBe('ours');
    const exact = compareArms('x', q, [line('q1', [[ref('s', 0)]])], [line('q1', [[ref('s', 0)]])]);
    expect(exact.winner).toBe('tie');
  });

  it('marks the official arm the winner when it finds more and when it only ranks higher', () => {
    const q2 = [question('q1', [ref('s', 0)]), question('q2', [ref('s', 1)])];
    const more = compareArms(
      'x',
      q2,
      [line('q1', [[ref('x', 0)]]), line('q2', [[ref('x', 1)]])],
      [line('q1', [[ref('s', 0)]]), line('q2', [[ref('s', 1)]])],
    );
    expect(more.winner).toBe('official');
    expect(more.deltaFoundAt8).toBe(-2);

    const q1 = [question('q1', [ref('s', 0)])];
    const higherRank = compareArms(
      'x',
      q1,
      [line('q1', [[ref('x', 0)], [ref('s', 0)]])],
      [line('q1', [[ref('s', 0)]])],
    );
    expect(higherRank.winner).toBe('official');
  });
});

describe('renderComparisonTable is a stable markdown table', () => {
  it('prints our and official found@K with the declared winner and no invented numbers', () => {
    const q = [question('q1', [ref('s', 0)])];
    const c = compareArms(
      'sharegpt-en',
      q,
      [line('q1', [[ref('s', 0)]])],
      [line('q1', [[ref('x', 0)]])],
    );
    const table = renderComparisonTable([c]);
    expect(table).toContain('sharegpt-en');
    expect(table).toContain('found@8');
    expect(table).toContain('ours');
    expect(table.split('\n').length).toBeGreaterThanOrEqual(3);
  });

  it('renders several sets, including a negative delta without a sign prefix', () => {
    const q = [question('q1', [ref('s', 0)])];
    const oursWin = compareArms(
      'set-a',
      q,
      [line('q1', [[ref('s', 0)]])],
      [line('q1', [[ref('x', 0)]])],
    );
    const officialWin = compareArms(
      'set-b',
      q,
      [line('q1', [[ref('x', 0)]])],
      [line('q1', [[ref('s', 0)]])],
    );
    const table = renderComparisonTable([oursWin, officialWin]);
    expect(table).toContain('set-a');
    expect(table).toContain('set-b');
    expect(table).toContain('+1');
    expect(table).toContain(' -1 ');
  });
});
