/**
 * **The title evidence is priced at $0 before a fresh paid draw is bought.** (R-354, §420)
 *
 * §419 closed the candidate pool at $0: union and consensus do not clear the floors while the perfect-selector
 * ceiling says the pool holds enough positives, so the next challenger must change what the reading pass is shown.
 * The reading prompt carries no pull request title. This file pins the title reading's anchors, the per-draw
 * missed / title-anchored / title-only census, the credits both floors ask at each draw's own comment count, the
 * ceiling each draw could reach, the verdict and the refusal paths that keep a tampered record from printing.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { FLOORS } from '../../../scripts/martian-agent-order.mjs';
import {
  assertTitle,
  BASELINE_PINS,
  changedNamesOf,
  CHANGED_PATH,
  goldenTextOf,
  namesWord,
  renderTitle,
  TITLE_DRAWS,
  TITLE_VERSION,
  titleCurve,
  titleWordsOf,
} from '../../../scripts/martian-agent-title.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const CORPUS = join(ROOT, 'benchmarks', 'martian', 'golden_comments');
const inputs = () => ({
  matrices: Object.fromEntries(TITLE_DRAWS.map((draw) => [draw.key, read(draw.matrix)])),
  categories: goldenCategoriesOf(CORPUS),
  golden: goldenTextOf(CORPUS),
  changed: read(CHANGED_PATH),
});
const RUN = () => titleCurve(inputs());
const clone = (value: unknown) => JSON.parse(JSON.stringify(value));

describe('the title evidence is read from the committed draws, the golden corpus and the diff names', () => {
  it('is deterministic and its committed record rebuilds byte for byte', () => {
    const first = renderTitle(RUN());
    expect(renderTitle(RUN())).toBe(first);
    expect(readFileSync(join(ROOT, 'benchmarks', 'martian-agent-title.json'), 'utf8')).toBe(first);
  });

  it('anchors the baseline on the three emitted budget-7 draws and repeats the §416 baseline exactly', () => {
    const record = RUN();
    expect(record.version).toBe(TITLE_VERSION);
    expect(record.floors).toEqual(FLOORS);
    expect(record.budget).toBe(7);
    expect(record.source.goldens).toBe(173);
    expect(record.source.coreGoldens).toBe(158);
    expect(record.source.pullRequests).toBe(50);
    expect(record.source.draws.map((draw) => draw.key)).toEqual(['R-336', 'R-337', 'R-348']);
    expect(record.source.draws.map((draw) => draw.rows)).toEqual([160, 165, 174]);
    expect(record.baseline.reads).toEqual([
      {
        key: 'R-336',
        comments: 160,
        truePositives: 63,
        f1: 0.3784,
        coreTruePositives: 62,
        coreF1: 0.3899,
      },
      {
        key: 'R-337',
        comments: 165,
        truePositives: 62,
        f1: 0.3669,
        coreTruePositives: 59,
        coreF1: 0.3653,
      },
      {
        key: 'R-348',
        comments: 174,
        truePositives: 62,
        f1: 0.3573,
        coreTruePositives: 59,
        coreF1: 0.3554,
      },
    ]);
    expect(record.baseline.meanAll).toBe(0.3675);
    expect(record.baseline.meanCore).toBe(0.3702);
    expect(record.baseline.spreadAll).toBe(0.0211);
    expect(record.baseline.spreadCore).toBe(0.0345);
  });

  it('pins the title census, the credits each floor asks and the ceilings on all three draws', () => {
    const record = RUN();
    expect(
      record.draws.map((draw) => [
        draw.missed,
        draw.titleAnchored,
        draw.titleOnly,
        draw.coreTitleOnly,
      ]),
    ).toEqual([
      [110, 46, 8, 7],
      [111, 42, 8, 7],
      [111, 47, 9, 8],
    ]);
    expect(record.draws.map((draw) => draw.needed)).toEqual([
      { all: 2, core: 0, credits: 2 },
      { all: 4, core: 2, credits: 4 },
      { all: 5, core: 4, credits: 5 },
    ]);
    expect(record.draws.map((draw) => draw.ceilings)).toEqual([
      { all: 0.4264, core: 0.434 },
      { all: 0.4142, core: 0.4087 },
      { all: 0.4092, core: 0.4036 },
    ]);
    expect(record.draws.every((draw) => draw.opens)).toBe(true);
  });

  it('publishes title-open naming the title-only count against the credits on every draw', () => {
    const record = RUN();
    expect(record.verdict.startsWith('title-open')).toBe(true);
    expect(record.verdict).toContain('R-336 8/2, R-337 8/4, R-348 9/5');
    expect(record.verdict).toContain('one fresh paid folded draw');
  });

  it('names the stopword list in words-of-four-and-more that a title carries evidence with', () => {
    expect(titleWordsOf('Anonymous: Add configurable device limit')).toEqual([
      'anonymous',
      'configurable',
      'device',
      'limit',
    ]);
    expect(titleWordsOf('FEATURE: Can edit category/host relationships')).toEqual([
      'category',
      'edit',
      'feature',
      'host',
      'relationships',
    ]);
    expect(titleWordsOf('a an to the and with from this that')).toEqual([]);
    expect(titleWordsOf('')).toEqual([]);
    expect(titleWordsOf('Use device device DEVICE')).toEqual(['device']);
  });

  it('matches a word as a whole token, case-insensitively', () => {
    expect(namesWord('The device limit check', 'limit')).toBe(true);
    expect(namesWord('The DEVICE limit check', 'device')).toBe(true);
    expect(namesWord('unlimited', 'limit')).toBe(false);
    expect(namesWord('limits', 'limit')).toBe(false);
    expect(namesWord('anything', '')).toBe(false);
  });

  it('reads the golden corpus titles and notes, and the changed-line names lower-cased', () => {
    const golden = goldenTextOf(CORPUS);
    expect(Object.keys(golden).length).toBe(50);
    expect(Object.values(golden).reduce((sum, page) => sum + page.notes.length, 0)).toBe(173);
    const changed = changedNamesOf(read(CHANGED_PATH));
    expect(Object.keys(changed).length).toBe(50);
    expect(changed['https://github.com/calcom/cal.com/pull/8087']?.has('calendar')).toBe(true);
    expect(changedNamesOf({}).constructor).toBe(Object);
  });

  it('refuses a draw with no matrix, no pull requests, or a pull request the corpus does not hold', () => {
    const base = inputs();
    expect(() => titleCurve({ ...base, matrices: {} })).toThrow(/no matrix was supplied/);
    expect(() =>
      titleCurve({ ...base, matrices: { ...base.matrices, 'R-336': { prs: {} } } }),
    ).toThrow(/emitted no rows/);
    expect(() =>
      titleCurve({
        ...base,
        matrices: {
          ...base.matrices,
          'R-336': {
            prs: {
              'https://example.test/x/pull/1': {
                tools: { 'agentix-e': { rows: [{ emitted: true, matches: [] }] } },
              },
            },
          },
        },
      }),
    ).toThrow(/which the golden corpus does not hold/);
  });

  it('accepts the committed record and names its own arithmetic in the green line', () => {
    const green = assertTitle(RUN());
    expect(green).toContain('title green: 3 draws');
    expect(green).toContain('baseline 0.3675 / 0.3702');
    expect(green).toContain('spread 0.0211 / 0.0345');
    expect(green).toContain('title-only R-336 8/2, R-337 8/4, R-348 9/5');
    expect(green).toContain('opens=true');
  });
});

interface TamperRecord {
  [key: string]: any;
  version: string;
  source: any;
  baseline: any;
  draws: any[];
  verdict: string;
}

describe('a tampered title record is refused rather than printed', () => {
  const record = (): TamperRecord => clone(RUN()) as TamperRecord;

  it.each<[string, (value: TamperRecord) => void, RegExp]>([
    ['unknown version', (r) => (r.version = 'v2'), /unknown title version/u],
    [
      'missing source draws',
      (r) => (r.source.draws = []),
      /does not hold the three committed budget-7 draws/u,
    ],
    [
      'draw key swapped',
      (r) => (r.source.draws[1].key = 'R-999'),
      /is not the committed draw R-337/u,
    ],
    ['draw run swapped', (r) => (r.source.draws[0].run = '1'), /is not the committed draw R-336/u],
    [
      'draw matrix swapped',
      (r) => (r.source.draws[2].matrix = 'x.json'),
      /is not the committed draw R-348/u,
    ],
    ['rows zero', (r) => (r.source.draws[0].rows = 0), /does not name its row count/u],
    [
      'goldens changed',
      (r) => (r.source.goldens = 171),
      /does not name the 173 \/ 158 golden denominators/u,
    ],
    ['core goldens changed', (r) => (r.source.coreGoldens = 150), /does not name the 173 \/ 158/u],
    [
      'pull requests changed',
      (r) => (r.source.pullRequests = 49),
      /does not name its 50 pull requests/u,
    ],
    [
      'baseline reads shortened',
      (r) => (r.baseline.reads = r.baseline.reads.slice(0, 2)),
      /baseline does not read every draw/u,
    ],
    [
      'baseline order swapped',
      (r) => r.baseline.reads.reverse(),
      /baseline reads its draws in a different order/u,
    ],
    [
      'baseline TP tampered',
      (r) => (r.baseline.reads[0].truePositives = 64),
      /is not its pinned reading/u,
    ],
    ['baseline F1 broken', (r) => (r.baseline.reads[0].f1 = 0.5), /is not its pinned reading/u],
    [
      'baseline mean tampered',
      (r) => (r.baseline.meanAll = 0.4),
      /not the three emitted draws' mean and spread/u,
    ],
    [
      'baseline spread tampered',
      (r) => (r.baseline.spreadCore = 0.1),
      /not the three emitted draws' mean and spread/u,
    ],
    ['draws shortened', (r) => (r.draws = r.draws.slice(0, 2)), /does not read every draw/u],
    ['draw order swapped', (r) => r.draws.reverse(), /not in the committed order/u],
    [
      'draw comments tampered',
      (r) => (r.draws[0].comments = 159),
      /is not its pinned emitted reading/u,
    ],
    ['draw f1 wrong', (r) => (r.draws[0].f1 = 0.5), /F1 is not its own two counts/u],
    ['draw coreF1 wrong', (r) => (r.draws[0].coreF1 = 0.5), /Core F1 is not its own two counts/u],
    [
      'draw missed too large',
      (r) => (r.draws[0].missed = 120),
      /misses more goldens than its positives leave/u,
    ],
    [
      'anchored over missed',
      (r) => (r.draws[0].titleAnchored = 111),
      /anchors more than it misses/u,
    ],
    [
      'titleOnly over anchored',
      (r) => (r.draws[0].titleOnly = 47),
      /more title-only than title-anchored/u,
    ],
    [
      'coreTitleOnly over titleOnly',
      (r) => (r.draws[0].coreTitleOnly = 9),
      /more Core title-only than title-only/u,
    ],
    [
      'all ceiling wrong',
      (r) => (r.draws[0].ceilings.all = 0.9),
      /all ceiling is not its own counts/u,
    ],
    [
      'core ceiling wrong',
      (r) => (r.draws[0].ceilings.core = 0.9),
      /Core ceiling is not its own counts/u,
    ],
    [
      'needed tampered',
      (r) => (r.draws[0].needed.credits = 3),
      /needed credits are not its floors' own arithmetic/u,
    ],
    [
      'opens tampered',
      (r) => (r.draws[0].opens = false),
      /open claim is not its title-only count/u,
    ],
    [
      'verdict claims open when denied',
      (r) => (r.verdict = 'title-closed: x'),
      /verdict claims an opening its own draws deny/u,
    ],
  ])('refuses %s', (_name, tamper, expected) => {
    const tampered = record();
    tamper(tampered);
    expect(() => assertTitle(tampered as never)).toThrow(expected);
  });

  it('pins every baseline draw against its own numbers', () => {
    for (const [key, pin] of Object.entries(BASELINE_PINS)) {
      expect(pin.comments).toBeGreaterThan(0);
      expect(pin.f1).toBeGreaterThan(0);
      expect(key.length).toBe(5);
    }
  });

  it('rejects a record that is not the version it names or has no draws at all', () => {
    expect(() => assertTitle(null as never)).toThrow(/unknown title version/u);
    expect(() => assertTitle({ version: TITLE_VERSION } as never)).toThrow(
      /does not hold the three committed budget-7 draws/u,
    );
  });

  it('writes the record to a scratch path exactly as the committed bytes', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'title-')), 'record.json');
    writeFileSync(path, renderTitle(RUN()), 'utf8');
    expect(readFileSync(path, 'utf8')).toBe(
      readFileSync(join(ROOT, 'benchmarks', 'martian-agent-title.json'), 'utf8'),
    );
  });
});
