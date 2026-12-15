// @code-analyzer/intelligence — the context-economy projection holds its invariants, including under abuse
//
// The eight invariants come from TokenWise 2.0.0's `docs/architecture.md` ("Invariants (tested)"), audited in R-267.
// These cases exercise the pure contract of this module: a projection is adopted only when it is shorter in bytes and
// approximate tokens, every copied span matches its source byte for byte, and every refusal returns the original with a
// named reason rather than a partial payload.

import { describe, expect, it } from 'vitest';

import {
  CONTEXT_ECONOMY_INVARIANTS,
  PROJECTION_VERSION,
  admitCheckpoint,
  admitRuleProposal,
  approximateTokens,
  copiedSpansMatch,
  projectContext,
  recallOf,
  utf8Bytes,
  type Compression,
  type Compressor,
  type RuleObservation,
} from '../index.js';

/** Keep non-debug lines, recording byte-offset spans; a real (if small) context projector. */
const keepErrors: Compressor = (original) => {
  const lines = original.split('\n');
  const spans: Compression['spans'][number][] = [];
  const kept: string[] = [];
  let output = 0;
  let source = 0;
  lines.forEach((line, index) => {
    const withNewline = index < lines.length - 1 ? `${line}\n` : line;
    const bytes = utf8Bytes(withNewline);
    if (!line.startsWith('[debug]')) {
      spans.push({
        from: output,
        to: output + bytes,
        sourceFrom: source,
        sourceTo: source + bytes,
      });
      kept.push(withNewline);
      output += bytes;
    }
    source += bytes;
  });
  return { text: kept.join(''), spans };
};

type CompositeSpan = Compression['spans'][number];

const LOG = [
  '[debug] loading config',
  'Error: token expired at line 42',
  '[debug] reading cache',
  'FATAL: retry budget exhausted',
].join('\n');

describe('projectContext — the projection and its receipt', () => {
  it('projects when smaller and proves every copied span byte for byte', () => {
    const result = projectContext(LOG, keepErrors);

    expect(result.receipt.version).toBe(PROJECTION_VERSION);
    expect(result.receipt.outcome).toBe('projected');
    expect(result.receipt.reason).toBe('projected');
    expect(result.text).toBe('Error: token expired at line 42\nFATAL: retry budget exhausted');
    expect(result.receipt.projectedBytes).toBeLessThan(result.receipt.originalBytes);
    expect(result.receipt.savedBytes).toBeGreaterThan(0);
    expect(result.receipt.spansChecked).toBe(2);
    expect(copiedSpansMatch(LOG, result.text, keepErrors(LOG).spans)).toBe(true);
    expect(approximateTokens(LOG)).toBe(Math.ceil(utf8Bytes(LOG) / 4));
  });

  it('falls back to the original when disabled or observing, byte for byte', () => {
    for (const [mode, reason] of [
      ['disabled', 'mode-disabled'],
      ['observe', 'mode-observe'],
    ] as const) {
      const result = projectContext(LOG, keepErrors, { mode });
      expect(result.text).toBe(LOG);
      expect(result.receipt.outcome).toBe('original');
      expect(result.receipt.reason).toBe(reason);
      expect(result.receipt.savedBytes).toBe(0);
    }
  });

  it('falls back on every failure path with a named reason', () => {
    const cases: Array<[string, Compressor, string, number?]> = [
      [
        'throws',
        () => {
          throw new Error('boom');
        },
        'compress-error',
      ],
      ['grows', (original) => ({ text: `prefix\n${original}`, spans: [] }), 'not-smaller-bytes'],
      ['equal', (original) => ({ text: original, spans: [] }), 'not-smaller-bytes'],
      ['too little saved', () => ({ text: 'Error: x', spans: [] }), 'below-minimum-saved', 40],
      [
        'invalid spans',
        () => ({
          text: 'Error: x',
          spans: [{ from: 0, to: 8, sourceFrom: -1, sourceTo: 7 }],
        }),
        'invalid-spans',
      ],
      [
        'lying spans',
        () => ({
          text: 'Error: token expired at line 42\n',
          spans: [{ from: 0, to: 29, sourceFrom: 1, sourceTo: 30 }],
        }),
        'spans-mismatch',
      ],
      ['malformed null', () => null as never, 'compress-error'],
      ['malformed primitive', () => 42 as never, 'compress-error'],
      ['malformed text', () => ({ text: 42, spans: [] }) as never, 'compress-error'],
      ['malformed spans', () => ({ text: 'Error: x', spans: {} }) as never, 'compress-error'],
    ];
    for (const [label, compressor, reason, minimumSavedTokens] of cases) {
      const result = projectContext(LOG, compressor, {
        ...(minimumSavedTokens === undefined ? {} : { minimumSavedTokens }),
      });
      expect(result.text, label).toBe(LOG);
      expect(result.receipt.outcome, label).toBe('original');
      expect(result.receipt.reason, label).toBe(reason);
    }
  });

  it('refuses every malformed or out-of-range span shape before trusting the map', () => {
    const spans: Array<[string, Compression['spans'][number]]> = [
      ['non-integer from', { from: 0.5, to: 8, sourceFrom: 0, sourceTo: 7.5 }],
      ['non-integer to', { from: 0, to: 7.5, sourceFrom: 0, sourceTo: 7.5 }],
      ['non-integer sourceFrom', { from: 0, to: 8, sourceFrom: 0.5, sourceTo: 8.5 }],
      ['non-integer sourceTo', { from: 0, to: 8, sourceFrom: 0, sourceTo: 7.5 }],
      ['negative from', { from: -1, to: 8, sourceFrom: 0, sourceTo: 9 }],
      ['negative sourceFrom', { from: 0, to: 8, sourceFrom: -1, sourceTo: 7 }],
      ['to before from', { from: 4, to: 3, sourceFrom: 0, sourceTo: 1 }],
      ['sourceTo before sourceFrom', { from: 0, to: 2, sourceFrom: 4, sourceTo: 3 }],
      ['to past output', { from: 0, to: 9, sourceFrom: 0, sourceTo: 9 }],
      ['sourceTo past source', { from: 0, to: 8, sourceFrom: 9999, sourceTo: 10007 }],
      ['different span lengths', { from: 0, to: 8, sourceFrom: 0, sourceTo: 7 }],
    ];
    for (const [label, span] of spans) {
      const result = projectContext(LOG, () => ({ text: 'Error: x', spans: [span] }));
      expect(result.text, label).toBe(LOG);
      expect(result.receipt.reason, label).toBe('invalid-spans');
    }
  });

  it('refuses a non-integer minimum saving instead of truncating it', () => {
    expect(() => projectContext(LOG, keepErrors, { minimumSavedTokens: 1.5 })).toThrow(RangeError);
  });

  it('returns an empty payload untouched rather than offering a zero-byte projection', () => {
    const result = projectContext('', keepErrors);
    expect(result.text).toBe('');
    expect(result.receipt.reason).toBe('empty-input');
    expect(result.receipt.outcome).toBe('original');
  });

  it('counts UTF-8 bytes, not UTF-16 code units, so a Unicode payload cannot sneak past the guard', () => {
    const payload = [
      '[debug] 日志噪声 🧪',
      'ERROR: 失败原因 — token 已过期 🔥',
      '[debug] 更多 噪声',
    ].join('\n');
    const result = projectContext(payload, keepErrors);
    expect(result.receipt.outcome).toBe('projected');
    expect(result.receipt.originalBytes).toBe(utf8Bytes(payload));
    expect(result.receipt.projectedBytes).toBe(utf8Bytes(result.text));
    expect(result.receipt.projectedBytes).toBeLessThan(result.receipt.originalBytes);
    expect(copiedSpansMatch(payload, result.text, keepErrors(payload).spans)).toBe(true);
  });

  it('refuses an unknown mode or a negative minimum instead of guessing', () => {
    expect(() => projectContext(LOG, keepErrors, { mode: 'maybe' as never })).toThrow(RangeError);
    expect(() => projectContext(LOG, keepErrors, { minimumSavedTokens: -1 })).toThrow(RangeError);
  });
});

describe('copiedSpansMatch', () => {
  it('rejects a same-length span whose bytes differ and accepts the honest map', () => {
    const honest = keepErrors(LOG);
    expect(copiedSpansMatch(LOG, honest.text, honest.spans)).toBe(true);
    const lying = honest.spans.map((span, index) =>
      index === 0
        ? { ...span, sourceFrom: span.sourceFrom + 1, sourceTo: span.sourceTo + 1 }
        : span,
    );
    expect(copiedSpansMatch(LOG, honest.text, lying)).toBe(false);
  });

  it('rejects every malformed, out-of-range or unequal-length span', () => {
    const original = 'abcdef';
    const projected = 'abcdef';
    const base = { from: 1, to: 3, sourceFrom: 1, sourceTo: 3 };
    expect(copiedSpansMatch(original, projected, [base])).toBe(true);
    const bad: Array<[string, CompositeSpan, string, string]> = [
      ['non-integer from', { ...base, from: 1.5 }, original, projected],
      ['non-integer to', { ...base, to: 3.5 }, original, projected],
      ['non-integer sourceFrom', { ...base, sourceFrom: 1.5 }, original, projected],
      ['non-integer sourceTo', { ...base, sourceTo: 3.5 }, original, projected],
      ['negative from', { ...base, from: -1, to: 2, sourceTo: 3 }, original, projected],
      ['negative sourceFrom', { ...base, sourceFrom: -1, sourceTo: 1 }, original, projected],
      ['to before from', { ...base, to: 0 }, original, projected],
      ['sourceTo before sourceFrom', { ...base, sourceTo: 0 }, original, projected],
      ['to past output', { ...base, to: 7, sourceTo: 9 }, original, projected],
      ['sourceTo past source', { ...base, sourceFrom: 4, sourceTo: 6 }, original, 'abcd'],
      ['different lengths', { ...base, to: 4 }, original, projected],
      ['different bytes', { from: 3, to: 4, sourceFrom: 3, sourceTo: 4 }, 'abcxef', projected],
    ];
    for (const [label, span, source, output] of bad) {
      expect(copiedSpansMatch(source, output, [span]), label).toBe(false);
    }
  });
});

describe('admitCheckpoint — invariant 7', () => {
  it('adopts a strictly smaller checkpoint and refuses one that is not smaller', () => {
    const long = 'ERROR: a long diagnostic line that repeats. '.repeat(8);
    const admitted = admitCheckpoint(long, 'ERROR: repeated diagnostic');
    expect(admitted.text).toBe('ERROR: repeated diagnostic');
    expect(admitted.receipt.reason).toBe('checkpoint-admitted');

    const refused = admitCheckpoint('short', 'a checkpoint that is longer than the original');
    expect(refused.text).toBe('short');
    expect(refused.receipt.reason).toBe('checkpoint-not-smaller');

    const equal = admitCheckpoint('abcd', 'efgh');
    expect(equal.text).toBe('abcd');
    expect(equal.receipt.outcome).toBe('original');

    const empty = admitCheckpoint('abcd', '');
    expect(empty.text).toBe('abcd');
    expect(empty.receipt.reason).toBe('checkpoint-not-smaller');

    // Smaller in bytes but equal in approximate tokens: the token guard is a second condition, not a restatement.
    const sameTokens = admitCheckpoint('12345678', '12345');
    expect(sameTokens.text).toBe('12345678');
    expect(sameTokens.receipt.reason).toBe('checkpoint-not-smaller');
  });
});

describe('recallOf — invariant 6', () => {
  it('returns the saved text exactly when within the byte limit', () => {
    const recall = recallOf('error: token expired', { query: 'token', limitBytes: 64 });
    expect(recall).toEqual({
      text: 'error: token expired',
      exact: true,
      truncated: false,
      bytes: utf8Bytes('error: token expired'),
    });
  });

  it('returns a byte-bounded substring of the saved text around the query when over the limit', () => {
    const saved = `${'noise '.repeat(20)}token expired${' tail'.repeat(20)}`;
    const recall = recallOf(saved, { query: 'token', limitBytes: 64 });
    expect(recall.exact).toBe(false);
    expect(recall.truncated).toBe(true);
    expect(recall.bytes).toBeLessThanOrEqual(64);
    expect(saved.includes(recall.text)).toBe(true);
    expect(recall.text).toContain('token');
    expect(() => recallOf(saved, { limitBytes: 0 })).toThrow(RangeError);
    expect(() => recallOf(saved, { limitBytes: 1.5 })).toThrow(RangeError);
  });

  it('handles a missing query, a query that is absent from the text, and the default byte limit', () => {
    const saved = 'x'.repeat(200);
    const noQuery = recallOf(saved, { limitBytes: 16 });
    expect(noQuery.exact).toBe(false);
    expect(noQuery.text).toBe('x'.repeat(16));
    const missing = recallOf(`prefix ${saved}`, { query: 'nowhere', limitBytes: 16 });
    expect(missing.exact).toBe(false);
    expect(missing.bytes).toBeLessThanOrEqual(16);
    const huge = recallOf('y'.repeat(9000));
    expect(huge.exact).toBe(false);
    expect(huge.bytes).toBeLessThanOrEqual(8192);
    expect(recallOf('short')).toEqual({ text: 'short', exact: true, truncated: false, bytes: 5 });
  });

  it('never starts or ends inside a surrogate pair even when the window bound lands there', () => {
    const startHit = `${'a'.repeat(10)}😀token${'z'.repeat(200)}`;
    const startsInside = recallOf(startHit, { query: 'token', limitBytes: 2 });
    expect(startsInside.exact).toBe(false);
    expect(startHit.includes(startsInside.text)).toBe(true);
    expect(startsInside.bytes).toBeLessThanOrEqual(2);

    const endHit = '😀'.repeat(5);
    const endsInside = recallOf(endHit, { limitBytes: 5 });
    expect(endsInside.exact).toBe(false);
    expect(endHit.includes(endsInside.text)).toBe(true);
    expect(endsInside.bytes).toBeLessThanOrEqual(5);

    const nothingFits = recallOf('éé', { limitBytes: 1 });
    expect(nothingFits).toEqual({ text: '', exact: false, truncated: true, bytes: 0 });
  });
});

describe('admitRuleProposal — invariant 8', () => {
  const observations = [
    { id: 'o1', baselineCost: 120, proposedCost: 80 },
    { id: 'o2', baselineCost: 100, proposedCost: 70 },
    { id: 'o3', baselineCost: 140, proposedCost: 90 },
    { id: 'o4', baselineCost: 90, proposedCost: 60 },
  ];

  it('admits a proposal that reduces every observation and saves on the held-back tail', () => {
    const verdict = admitRuleProposal(observations);
    expect(verdict.admitted).toBe(true);
    expect(verdict.reason).toBe('admitted');
    expect(verdict.heldBack).toBe(2);
    expect(verdict.trained).toBe(2);
    expect(verdict.saving).toBe(150);
    expect(verdict.heldBackSaving).toBe(80);
  });

  it('refuses any proposal that raises one recorded observation cost', () => {
    const verdict = admitRuleProposal([
      ...observations.slice(0, 3),
      { id: 'o4', baselineCost: 90, proposedCost: 91 },
    ]);
    expect(verdict.admitted).toBe(false);
    expect(verdict.reason).toBe('cost-increased');
  });

  it('refuses a proposal whose held-back tail does not improve', () => {
    const verdict = admitRuleProposal([
      { id: 'o1', baselineCost: 100, proposedCost: 50 },
      { id: 'o2', baselineCost: 100, proposedCost: 50 },
      { id: 'o3', baselineCost: 100, proposedCost: 100 },
      { id: 'o4', baselineCost: 100, proposedCost: 100 },
    ]);
    expect(verdict.admitted).toBe(false);
    expect(verdict.reason).toBe('held-back-not-improved');
  });

  it('refuses a single-observation or invalid-cost proposal rather than splitting nothing', () => {
    const single = admitRuleProposal([{ id: 'o1', baselineCost: 100, proposedCost: 1 }]);
    expect(single.admitted).toBe(false);
    expect(single.reason).toBe('insufficient-observations');
    const invalid = admitRuleProposal([]);
    expect(invalid.admitted).toBe(false);
    expect(invalid.reason).toBe('invalid-costs');
  });

  it('names each invalid cost shape and rejects a no-saving proposal', () => {
    const invalidCosts: Array<[string, RuleObservation]> = [
      ['NaN baseline', { id: 'o1', baselineCost: Number.NaN, proposedCost: 1 }],
      ['infinite proposed', { id: 'o1', baselineCost: 10, proposedCost: Number.POSITIVE_INFINITY }],
      ['negative baseline', { id: 'o1', baselineCost: -1, proposedCost: 1 }],
      ['negative proposed', { id: 'o1', baselineCost: 10, proposedCost: -1 }],
    ];
    for (const [label, bad] of invalidCosts) {
      const verdict = admitRuleProposal([bad, { id: 'o2', baselineCost: 10, proposedCost: 5 }]);
      expect(verdict.admitted, label).toBe(false);
      expect(verdict.reason, label).toBe('invalid-costs');
    }
    const noSaving = admitRuleProposal([
      { id: 'o1', baselineCost: 100, proposedCost: 100 },
      { id: 'o2', baselineCost: 100, proposedCost: 100 },
    ]);
    expect(noSaving.admitted).toBe(false);
    expect(noSaving.reason).toBe('no-saving');
    const floor = admitRuleProposal(
      [
        { id: 'o1', baselineCost: 100, proposedCost: 99 },
        { id: 'o2', baselineCost: 100, proposedCost: 99 },
      ],
      { minimumSaving: 5 },
    );
    expect(floor.admitted).toBe(false);
    expect(floor.reason).toBe('no-saving');
  });

  it('clamps the held-back split so at least one observation is trained', () => {
    const verdict = admitRuleProposal(
      [
        { id: 'o1', baselineCost: 100, proposedCost: 50 },
        { id: 'o2', baselineCost: 100, proposedCost: 50 },
      ],
      { holdBackRatio: 0.9 },
    );
    expect(verdict.admitted).toBe(true);
    expect(verdict.heldBack).toBe(1);
    expect(verdict.trained).toBe(1);
  });

  it('rejects out-of-range split and cost options instead of running the arithmetic', () => {
    for (const ratio of [0, Number.NaN, 1, 1.5]) {
      expect(() => admitRuleProposal(observations, { holdBackRatio: ratio })).toThrow(RangeError);
    }
    for (const minimumSaving of [-1, 1.5]) {
      expect(() => admitRuleProposal(observations, { minimumSaving })).toThrow(RangeError);
    }
  });
});

describe('the invariant table', () => {
  it('names eight unique invariants numbered 1..8, each with a test-side enforcer', () => {
    expect(CONTEXT_ECONOMY_INVARIANTS).toHaveLength(8);
    expect(CONTEXT_ECONOMY_INVARIANTS.map((invariant) => invariant.id)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(new Set(CONTEXT_ECONOMY_INVARIANTS.map((invariant) => invariant.name)).size).toBe(8);
    for (const invariant of CONTEXT_ECONOMY_INVARIANTS) {
      expect(invariant.statement.length).toBeGreaterThan(10);
      expect(invariant.enforcedBy.length).toBeGreaterThan(5);
    }
  });
});
