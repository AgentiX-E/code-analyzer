// @code-analyzer — the S14 judge: every mechanical check, every aggregation rule and every gate comparison
//
// **A judge is only a measurement if it can fail and if its arithmetic is checked.** These cases drive the rubric with
// a well-formed answer (5.0 on all six dimensions), then break one rule at a time and assert the dimension and the
// named check that should have caught it. The record tests aggregate synthetic parts and compare the gates against
// the plan's thresholds, and the plumbing tests read a temp checkout through the cached line reader.

import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildFactPack, renderTemplate } from '@code-analyzer/intelligence';

import {
  buildAdjacency,
  makeLineReader,
  neighbourNames,
  parentFor,
  parseArgs,
} from '../../../scripts/lib/learn-judge-harness.js';
import {
  JUDGE_DEFINITIONS,
  JUDGE_GATES,
  JUDGE_RECORD_VERSION,
  PERSONAS,
  aggregateRecord,
  allGatesPass,
  formatSummary,
  renderRecord,
  type RepoPart,
} from '../../../scripts/lib/learn-judge-record.js';
import {
  CHECKS_PER_DIMENSION,
  CONTAINER_LABELS,
  JUDGE_DIMENSIONS,
  SCORED_DIMENSIONS,
  blindOrder,
  decidePair,
  dimensionScore,
  judgeAnswer,
  mean,
  parseProse,
  personaFit,
  ratio,
  retrievalOutcome,
  round,
  splitSentences,
  type JudgeVerdict,
} from '../../../scripts/lib/learn-judge-rubric.js';

const FILE_LINES = [
  '// orders module',
  'export function createOrder() {',
  '  return charge();',
  '}',
];
const readLine = (filePath: string, line: number): string | null =>
  filePath === 'src/orders.ts' ? (FILE_LINES[line - 1] ?? null) : null;

function basePack(): ReturnType<typeof buildFactPack> {
  return buildFactPack({
    subject: 'createOrder',
    kind: 'Function',
    filePath: 'src/orders.ts',
    facts: [{ filePath: 'src/orders.ts', line: 2, symbol: 'createOrder' }],
    neighbors: ['charge', 'insertOrder'],
    fanIn: 3,
    fanOut: 2,
    evidenceLines: ['export function createOrder() {'],
  });
}

const GOOD = renderTemplate(basePack());

function verdictFor(prose: string, pack = basePack()): JudgeVerdict {
  return judgeAnswer({ pack, prose, readLine });
}

function passed(verdict: JudgeVerdict, id: string): boolean {
  const found = verdict.checks.find((check) => check.id === id);
  if (found === undefined) throw new Error(`No check ${id}`);
  return found.pass;
}

describe('prose parsing', () => {
  it('splits on terminal punctuation outside backticked spans', () => {
    expect(splitSentences('A `1. Correction` here. Next one.')).toEqual([
      'A `1. Correction` here.',
      'Next one.',
    ]);
    expect(splitSentences('')).toEqual([]);
    expect(splitSentences('no terminal')).toEqual(['no terminal']);
    expect(splitSentences('One! Two? Three.')).toEqual(['One!', 'Two?', 'Three.']);
  });

  it('parses citations, backticked tokens and words once', () => {
    const parsed = parseProse(GOOD);
    expect(parsed.citations).toEqual([{ filePath: 'src/orders.ts', line: 2 }]);
    expect(parsed.backticked).toEqual([
      'createOrder',
      'src/orders.ts',
      'charge',
      'insertOrder',
      'src/orders.ts',
    ]);
    expect(parsed.sentences).toHaveLength(3);
    expect(parsed.words[0]).toBe('What');
  });
});

describe('six-dimension judge', () => {
  it('scores a well-formed template 5.0 on every dimension with perfect faithfulness', () => {
    const verdict = verdictFor(GOOD);
    expect(verdict.dimensions).toEqual({
      correctness: 5,
      completeness: 5,
      clarity: 5,
      terminology: 5,
      brevity: 5,
      overall: 5,
    });
    expect(verdict.passed).toBe(25);
    expect(verdict.total).toBe(CHECKS_PER_DIMENSION * SCORED_DIMENSIONS.length);
    expect(verdict.faithfulness).toEqual({ citations: 1, resolved: 1, rate: 1 });
  });

  it('drops correctness when the citation points at an unknown line or file', () => {
    const verdict = verdictFor(GOOD.replace('line 2', 'line 9'));
    expect(verdict.dimensions.correctness).toBeLessThan(5);
    expect(passed(verdict, 'c.citation-resolves')).toBe(false);
    expect(passed(verdict, 'c.line-exists')).toBe(false);
    expect(passed(verdict, 'c.numbers-in-pack')).toBe(false);
    expect(verdict.faithfulness.rate).toBe(0);
  });

  it('drops correctness when a declaration symbol is not on its cited line', () => {
    const pack = buildFactPack({
      subject: 'renderThing',
      kind: 'Function',
      filePath: 'src/orders.ts',
      facts: [{ filePath: 'src/orders.ts', line: 3, symbol: 'renderThing' }],
      neighbors: [],
      fanIn: 0,
      fanOut: 0,
    });
    const verdict = verdictFor(renderTemplate(pack), pack);
    expect(passed(verdict, 'c.anchor-on-line')).toBe(false);
    expect(verdict.dimensions.correctness).toBeLessThan(5);
  });

  it('exempts a container label from the anchor rule but still requires a non-blank line', () => {
    const pack = buildFactPack({
      subject: 'orders.ts',
      kind: 'File',
      filePath: 'src/orders.ts',
      facts: [{ filePath: 'src/orders.ts', line: 2, symbol: 'orders.ts' }],
      neighbors: [],
      fanIn: 0,
      fanOut: 0,
    });
    expect(passed(verdictFor(renderTemplate(pack), pack), 'c.anchor-on-line')).toBe(true);
    const blankReader = (): string | null => '   ';
    const verdict = judgeAnswer({ pack, prose: renderTemplate(pack), readLine: blankReader });
    expect(passed(verdict, 'c.anchor-on-line')).toBe(false);
    expect(CONTAINER_LABELS).toContain('File');
  });

  it('requires an evidence line for a capability verb', () => {
    const unsupported = verdictFor(`${GOOD} It handles checkout.`);
    expect(passed(unsupported, 'c.capability-supported')).toBe(false);
    const pack = buildFactPack({
      subject: 'createOrder',
      kind: 'Function',
      filePath: 'src/orders.ts',
      facts: [{ filePath: 'src/orders.ts', line: 2, symbol: 'createOrder' }],
      neighbors: ['charge'],
      fanIn: 3,
      fanOut: 2,
      evidenceLines: ['// handles checkout'],
    });
    const supported = judgeAnswer({
      pack,
      prose: `${renderTemplate(pack)} It handles checkout.`,
      readLine,
    });
    expect(passed(supported, 'c.capability-supported')).toBe(true);
  });

  it('drops terminology when prose quotes an identifier the pack does not hold', () => {
    const verdict = verdictFor(GOOD.replace('`charge`', '`unknownThing`'));
    expect(passed(verdict, 't.identifiers-in-pack')).toBe(false);
    expect(verdict.dimensions.terminology).toBeLessThan(5);
  });

  it('requires the kind word before the backticked subject', () => {
    const verdict = verdictFor(GOOD.replace('function `createOrder`', '`createOrder`'));
    expect(passed(verdict, 't.kind-before-subject')).toBe(false);
    expect(passed(verdict, 'm.kind-stated')).toBe(false);
  });

  it('rejects an absolute path in prose', () => {
    const verdict = verdictFor(GOOD.replaceAll('`src/orders.ts`', '`/abs/src/orders.ts`'));
    expect(passed(verdict, 't.relative-paths')).toBe(false);
    expect(passed(verdict, 't.paths-in-pack')).toBe(false);
  });

  it('rejects a placeholder, unbalanced backticks and a duplicated sentence', () => {
    expect(passed(verdictFor(`${GOOD} undefined`), 'l.no-placeholder')).toBe(false);
    expect(passed(verdictFor(GOOD.replace('`charge`', '`charge')), 'l.backticks-balanced')).toBe(
      false,
    );
    const first = GOOD.split('. ')[0] as string;
    const duplicate = verdictFor(`${GOOD} ${first}.`);
    expect(passed(duplicate, 'l.no-duplicate-sentence')).toBe(false);
    expect(duplicate.dimensions.clarity).toBeLessThan(5);
  });

  it('bounds sentence length, total words, sentence count and paragraph shape', () => {
    const longSentence = `${GOOD} ${Array.from({ length: 33 }, () => 'word').join(' ')}.`;
    expect(passed(verdictFor(longSentence), 'l.sentence-length')).toBe(false);
    const manyWords = Array.from({ length: 61 }, () => 'word').join(' ');
    expect(passed(verdictFor(manyWords), 'b.word-budget')).toBe(false);
    expect(passed(verdictFor(`${GOOD} One more. Two more.`), 'b.sentence-budget')).toBe(false);
    expect(passed(verdictFor(`${GOOD}\nsecond line`), 'b.single-paragraph')).toBe(false);
  });

  it('bounds the neighbour list, citation count and completeness fields', () => {
    const fourNeighbours = buildFactPack({
      subject: 'createOrder',
      kind: 'Function',
      filePath: 'src/orders.ts',
      facts: [{ filePath: 'src/orders.ts', line: 2, symbol: 'createOrder' }],
      neighbors: ['alpha', 'beta', 'gamma', 'delta'],
      fanIn: 1,
      fanOut: 2,
    });
    const fourNames = renderTemplate(fourNeighbours).replace('`gamma`', '`gamma`, `delta`');
    expect(
      passed(
        judgeAnswer({ pack: fourNeighbours, prose: fourNames, readLine }),
        'b.at-most-three-neighbours',
      ),
    ).toBe(false);
    const threeCites = `${GOOD} \`src/orders.ts\` line 2. \`src/orders.ts\` line 2.`;
    expect(passed(verdictFor(threeCites), 'b.citations-bounded')).toBe(false);
    expect(
      passed(verdictFor(GOOD.replace('3 inbound and 2 outbound ', '')), 'm.counts-stated'),
    ).toBe(false);
    expect(
      passed(
        verdictFor(GOOD.replace(', including `charge`, `insertOrder`', '')),
        'm.neighbours-or-zero',
      ),
    ).toBe(false);
  });

  it('accepts a zero-neighbour pack and a pack with no evidence', () => {
    const zero = buildFactPack({
      subject: 'createOrder',
      kind: 'Function',
      filePath: 'src/orders.ts',
      facts: [{ filePath: 'src/orders.ts', line: 2, symbol: 'createOrder' }],
      neighbors: [],
      fanIn: 0,
      fanOut: 0,
    });
    expect(
      judgeAnswer({ pack: zero, prose: renderTemplate(zero), readLine }).dimensions.overall,
    ).toBe(5);
    const bare = buildFactPack({
      subject: 'createOrder',
      kind: 'Function',
      filePath: null,
      facts: [],
      neighbors: [],
      fanIn: 0,
      fanOut: 0,
    });
    const verdict = judgeAnswer({ pack: bare, prose: renderTemplate(bare), readLine });
    expect(passed(verdict, 'm.location-stated')).toBe(true);
    expect(passed(verdict, 'c.citation-resolves')).toBe(false);
    expect(verdict.dimensions.correctness).toBeLessThan(5);
  });

  it('scores the template output when the pack holds names with backticks and long headings', () => {
    const pack = buildFactPack({
      subject: 'createOrder',
      kind: 'Function',
      filePath: 'src/orders.ts',
      facts: [{ filePath: 'src/orders.ts', line: 2, symbol: 'createOrder' }],
      neighbors: [
        '`architecture-delta`: what a change adds',
        '**Editorial by default.** One accent colour for what matters most',
        'charge',
      ],
      fanIn: 1,
      fanOut: 2,
    });
    const verdict = verdictFor(renderTemplate(pack), pack);
    expect(verdict.dimensions.overall).toBe(5);
  });

  it('checks arithmetic helpers and dimension scoring', () => {
    expect(round(1.23456, 4)).toBe(1.2346);
    expect(round(-0, 2)).toBe(0);
    expect(ratio(1, 3)).toBe(0.3333);
    expect(ratio(0, 0)).toBe(0);
    expect(mean([])).toBe(0);
    expect(mean([1, 2, 3])).toBe(2);
    const checks = [
      { id: 'a', dimension: 'clarity' as const, pass: true },
      { id: 'b', dimension: 'clarity' as const, pass: false },
    ];
    expect(dimensionScore(checks, 'clarity')).toBe(round(1 + (4 * 1) / 5, 2));
    expect(dimensionScore(checks, 'brevity')).toBe(1);
    expect(JUDGE_DIMENSIONS).toEqual([...SCORED_DIMENSIONS, 'overall']);
  });
});

describe('persona fit and blinded pairs', () => {
  const plan = { minSteps: 5, maxSteps: 7, labels: ['File', 'Module', 'Route'] };
  const baseFit = {
    plan,
    label: 'Module',
    order: 2,
    facts: [{ filePath: 'src/orders.ts', line: 2 }],
    whyHere: 'fan-in 3, fan-out 2',
    prose: GOOD,
    readLine,
  };

  it('passes all four fit checks for a step that matches the plan', () => {
    const fit = personaFit(baseFit);
    expect(fit.score).toBe(1);
    expect(fit.passed).toBe(4);
    expect(fit.total).toBe(4);
  });

  it('fails each fit check alone', () => {
    expect(
      personaFit({ ...baseFit, label: 'Function' }).checks.find((c) => c.id === 'p.label-in-plan')
        ?.pass,
    ).toBe(false);
    expect(
      personaFit({ ...baseFit, order: 0 }).checks.find((c) => c.id === 'p.within-budget')?.pass,
    ).toBe(false);
    expect(
      personaFit({ ...baseFit, order: 8 }).checks.find((c) => c.id === 'p.within-budget')?.pass,
    ).toBe(false);
    expect(
      personaFit({ ...baseFit, facts: [] }).checks.find((c) => c.id === 'p.citations-resolve')
        ?.pass,
    ).toBe(false);
    expect(
      personaFit({ ...baseFit, facts: [{ filePath: 'missing.ts', line: 1 }] }).checks.find(
        (c) => c.id === 'p.citations-resolve',
      )?.pass,
    ).toBe(false);
    expect(
      personaFit({ ...baseFit, prose: 'no counts here', whyHere: '' }).checks.find(
        (c) => c.id === 'p.states-connectivity',
      )?.pass,
    ).toBe(false);
    expect(
      personaFit({ ...baseFit, prose: 'no counts here' }).checks.find(
        (c) => c.id === 'p.states-connectivity',
      )?.pass,
    ).toBe(true);
  });

  it('blinds by a deterministic key and reaches both orders', () => {
    expect(blindOrder('repo:pm:0')).toBe(blindOrder('repo:pm:0'));
    const orders = new Set(
      Array.from({ length: 64 }, (_, index) => blindOrder(`pair:${String(index)}`)),
    );
    expect(orders).toEqual(new Set(['persona-first', 'generic-first']));
  });

  it('decides a pair by fit score, unblinds correctly and reports ties as ties', () => {
    const strong = personaFit(baseFit);
    const weak = personaFit({ ...baseFit, label: 'Function' });
    for (const key of ['k1', 'k2', 'k3', 'k4']) {
      const verdict = decidePair(key, strong, weak);
      expect(verdict.winner).toBe('persona');
      const expectedBlinded = verdict.order === 'persona-first' ? 'a' : 'b';
      expect(verdict.blindedWinner).toBe(expectedBlinded);
    }
    const reverse = decidePair('k1', weak, strong);
    expect(reverse.winner).toBe('generic');
    const tie = decidePair('k1', strong, strong);
    expect(tie.blindedWinner).toBe('tie');
    expect(tie.winner).toBe('tie');
  });
});

describe('retrieval outcomes', () => {
  const span = (filePath: string, startLine: number, endLine: number) => ({
    filePath,
    startLine,
    endLine,
  });

  it('reports file, span and line hits independently', () => {
    expect(retrievalOutcome([span('a.ts', 10, 20)], { filePath: 'a.ts', line: 15 })).toEqual({
      fileAt1: true,
      fileAt3: true,
      spanAt3: true,
      lineAt3: false,
    });
    expect(retrievalOutcome([span('a.ts', 10, 20)], { filePath: 'a.ts', line: 10 })).toEqual({
      fileAt1: true,
      fileAt3: true,
      spanAt3: true,
      lineAt3: true,
    });
    expect(
      retrievalOutcome([span('b.ts', 1, 2), span('a.ts', 10, 20)], { filePath: 'a.ts', line: 25 }),
    ).toEqual({
      fileAt1: false,
      fileAt3: true,
      spanAt3: false,
      lineAt3: false,
    });
  });

  it('only counts the top three and tolerates no results', () => {
    const four = [span('b.ts', 1, 1), span('c.ts', 1, 1), span('d.ts', 1, 1), span('a.ts', 1, 1)];
    expect(retrievalOutcome(four, { filePath: 'a.ts', line: 1 }).fileAt3).toBe(false);
    expect(retrievalOutcome([], { filePath: 'a.ts', line: 1 })).toEqual({
      fileAt1: false,
      fileAt3: false,
      spanAt3: false,
      lineAt3: false,
    });
  });
});

function shape(deterministic = true): RepoPart['tours']['junior'] {
  return { steps: 8, facts: 8, quizzes: 3, shape: true, deterministic };
}

function part(id: string, overrides: Partial<RepoPart> = {}): RepoPart {
  return {
    id,
    commit: '0'.repeat(40),
    nodes: 100,
    retrieval: { total: 10, fileAt1: 4, fileAt3: 6, spanAt3: 5, lineAt3: 3, questions: [] },
    tours: { junior: shape(), lead: shape(), pm: shape(), agent: shape() },
    quiz: { total: 2, covered: 1, items: [] },
    judge: {
      stepsJudged: 10,
      dimensionSums: {
        correctness: 48,
        completeness: 47,
        clarity: 46,
        terminology: 45,
        brevity: 44,
        overall: 46,
      },
      repeatRange: 0,
      checksPassed: 240,
      checksTotal: 250,
      failures: [],
    },
    faithfulness: { citations: 10, resolved: 9 },
    persona: {
      pairs: 20,
      wins: 10,
      losses: 2,
      ties: 8,
      identical: 5,
      byPersona: {
        junior: { wins: 0, losses: 0, ties: 5 },
        lead: { wins: 5, losses: 0, ties: 0 },
        pm: { wins: 5, losses: 0, ties: 0 },
        agent: { wins: 0, losses: 2, ties: 3 },
      },
    },
    ...overrides,
  };
}

const CORPUS: { path: string; snapshot: 'live'; bytes: number; sha256: string } = {
  path: 'tests/fixtures/learn-golden/corpus.json',
  snapshot: 'live',
  bytes: 37252,
  sha256: 'a'.repeat(64),
};

describe('record aggregation', () => {
  it('sums the parts, sorts repositories by id and computes the ratios', () => {
    const record = aggregateRecord(CORPUS, [part('zebra'), part('alpha')]);
    expect(record.version).toBe(JUDGE_RECORD_VERSION);
    expect(record.repositories.map((repo) => repo.id)).toEqual(['alpha', 'zebra']);
    expect(record.totals.retrieval).toEqual({
      total: 20,
      fileAt1: 8,
      fileAt3: 12,
      spanAt3: 10,
      lineAt3: 6,
      recallAt3: 0.5,
      fileRecallAt3: 0.6,
      lineRecallAt3: 0.3,
    });
    expect(record.totals.quiz).toEqual({ total: 4, covered: 2, coverage: 0.5 });
    expect(record.totals.judge.stepsJudged).toBe(20);
    expect(record.totals.judge.dimensions.correctness).toBe(round(96 / 20, 4));
    expect(record.totals.judge.overallMean).toBe(round(92 / 20, 4));
    expect(record.totals.judge.checkPassRate).toBe(ratio(480, 500));
    expect(record.totals.faithfulness).toEqual({ citations: 20, resolved: 18, rate: 0.9 });
    expect(record.totals.persona).toEqual({
      pairs: 40,
      wins: 20,
      losses: 4,
      ties: 16,
      identical: 10,
      winRate: 0.5,
      winRateDecided: ratio(20, 24),
    });
  });

  it('compares every plan gate against its threshold in both directions', () => {
    const record = aggregateRecord(CORPUS, [part('alpha')]);
    const byId = Object.fromEntries(record.gates.map((gate) => [gate.id, gate]));
    expect(byId['citation-recall@3']).toMatchObject({ target: 0.9, comparator: '>=', pass: false });
    expect(byId['quiz-coverage']).toMatchObject({ target: 1, pass: false });
    expect(byId['judge-mean']).toMatchObject({ target: 4, pass: true });
    expect(byId['judge-repeat-range']).toMatchObject({ target: 0.3, comparator: '<=', pass: true });
    expect(byId['faithfulness']).toMatchObject({ target: 1, pass: false });
    expect(byId['persona-win-rate']).toMatchObject({ target: 0.6, pass: false });
    expect(allGatesPass(record)).toBe(false);
  });

  it('passes every gate when every measurement meets the plan', () => {
    const strong = part('alpha', {
      retrieval: { total: 10, fileAt1: 9, fileAt3: 10, spanAt3: 9, lineAt3: 8, questions: [] },
      quiz: { total: 2, covered: 2, items: [] },
      judge: {
        stepsJudged: 10,
        dimensionSums: {
          correctness: 50,
          completeness: 50,
          clarity: 50,
          terminology: 50,
          brevity: 50,
          overall: 50,
        },
        repeatRange: 0.1,
        checksPassed: 250,
        checksTotal: 250,
        failures: [],
      },
      faithfulness: { citations: 10, resolved: 10 },
      persona: {
        pairs: 20,
        wins: 16,
        losses: 2,
        ties: 2,
        identical: 0,
        byPersona: {
          junior: { wins: 4, losses: 0, ties: 1 },
          lead: { wins: 4, losses: 0, ties: 1 },
          pm: { wins: 4, losses: 1, ties: 0 },
          agent: { wins: 4, losses: 1, ties: 0 },
        },
      },
    });
    const record = aggregateRecord(CORPUS, [strong]);
    expect(allGatesPass(record)).toBe(true);
    expect(record.gates.every((gate) => gate.pass)).toBe(true);
  });

  it('rounds an empty set of steps to zero rather than NaN', () => {
    const empty = part('alpha', {
      judge: {
        stepsJudged: 0,
        dimensionSums: {
          correctness: 0,
          completeness: 0,
          clarity: 0,
          terminology: 0,
          brevity: 0,
          overall: 0,
        },
        repeatRange: 0,
        checksPassed: 0,
        checksTotal: 0,
        failures: [],
      },
    });
    const record = aggregateRecord(CORPUS, [empty]);
    expect(record.totals.judge.overallMean).toBe(0);
    expect(record.totals.judge.checkPassRate).toBe(0);
  });

  it('renders deterministically and prints a summary that names every gate', () => {
    const record = aggregateRecord(CORPUS, [part('alpha')]);
    const first = renderRecord(record);
    expect(first).toBe(renderRecord(record));
    expect(first.endsWith('\n')).toBe(true);
    expect(JSON.parse(first)).toEqual(record);
    const summary = formatSummary(record);
    expect(summary).toContain('LEARN-JUDGE 10 questions recall@3=0.5');
    expect(summary).toContain('quiz=1/2');
    expect(summary).toContain('citation-recall@3=0.5 FAIL');
    expect(summary).toContain('judge-repeat-range=0 PASS');
    expect(summary.endsWith('\n')).toBe(true);
    expect(JUDGE_GATES.map((gate) => gate.id).sort()).toEqual(
      Object.keys(JUDGE_DEFINITIONS)
        .filter((key) => key in Object.fromEntries(JUDGE_GATES.map((g) => [g.id, 1])))
        .sort(),
    );
    expect(PERSONAS).toEqual(['junior', 'lead', 'pm', 'agent']);
  });
});

describe('harness plumbing', () => {
  it('parses every documented flag and rejects an unknown one', () => {
    expect(parseArgs([])).toEqual({
      corpus: 'tests/fixtures/learn-golden/corpus.json',
      cache: undefined,
      out: undefined,
      check: undefined,
      repo: undefined,
      part: undefined,
      json: false,
      requireGates: false,
      help: false,
    });
    expect(
      parseArgs([
        '--corpus',
        'c.json',
        '--cache',
        'cache-dir',
        '--out',
        'out.json',
        '--check',
        'out.json',
        '--repo',
        'seecode',
        '--part',
        'p.json',
        '--json',
        '--require-gates',
        '--help',
      ]),
    ).toEqual({
      corpus: 'c.json',
      cache: 'cache-dir',
      out: 'out.json',
      check: 'out.json',
      repo: 'seecode',
      part: 'p.json',
      json: true,
      requireGates: true,
      help: true,
    });
    expect(() => parseArgs(['--nope'])).toThrow('Unknown flag: --nope');
  });

  it('resolves relative paths against the repository root and leaves absolute ones alone', () => {
    expect(parentFor('/tmp/x.json')).toBe('/tmp/x.json');
    expect(parentFor('benchmarks/x.json')).toMatch(/code-analyzer\/benchmarks\/x\.json$/u);
  });

  it('reads lines from a checkout through a cache and returns null outside the file', () => {
    const checkout = mkdtempSync(join(tmpdir(), 'line-reader-'));
    try {
      mkdirSync(join(checkout, 'src'), { recursive: true });
      writeFileSync(join(checkout, 'src', 'a.ts'), 'first\nsecond\n', 'utf8');
      const read = makeLineReader(checkout);
      expect(read('src/a.ts', 1)).toBe('first');
      expect(read('src/a.ts', 2)).toBe('second');
      expect(read('src/a.ts', 3)).toBe('');
      expect(read('src/a.ts', 4)).toBeNull();
      expect(read('src/a.ts', 0)).toBeNull();
      expect(read('src/a.ts', 1.5)).toBeNull();
      expect(read('missing.ts', 1)).toBeNull();
      // The cache holds the first read: removing the file does not change the answer for this reader.
      unlinkSync(join(checkout, 'src', 'a.ts'));
      expect(read('src/a.ts', 1)).toBe('first');
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  });

  it('counts every edge in both directions and returns sorted neighbour names', () => {
    const nodes = [
      { id: 1, name: 'alpha' },
      { id: 2, name: 'beta' },
      { id: 3, name: 'gamma' },
    ];
    const edges = [
      { sourceId: 1, targetId: 2 },
      { sourceId: 1, targetId: 3 },
      { sourceId: 2, targetId: 1 },
    ];
    const { adjacency, names } = buildAdjacency(nodes, edges);
    expect(adjacency.inbound.get(1)).toBe(1);
    expect(adjacency.outbound.get(1)).toBe(2);
    expect(adjacency.inbound.get(2)).toBe(1);
    expect(adjacency.outbound.get(2)).toBe(1);
    expect(adjacency.inbound.get(3)).toBe(1);
    expect(adjacency.outbound.get(3)).toBeUndefined();
    expect(neighbourNames(adjacency, names, 1)).toEqual(['beta', 'gamma']);
    expect(neighbourNames(adjacency, names, 2)).toEqual(['alpha']);
    expect(neighbourNames(adjacency, names, 3)).toEqual(['alpha']);
    expect(neighbourNames(adjacency, names, 4)).toEqual([]);
    const unnamed = new Map<number, string>();
    expect(neighbourNames(adjacency, unnamed, 1)).toEqual([]);
  });
});
