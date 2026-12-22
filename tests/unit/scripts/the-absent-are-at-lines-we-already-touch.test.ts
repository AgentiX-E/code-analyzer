// **The absent reference comments have a shape, and the shape is not what the campaign assumed.**
//
// Every device this repository has built to raise recall - the fold, the unfold, the remarks lane, the reach lane, the
// budget sweep - emits or keeps more comments. This suite guards the join that says **where** the absent goldens sit
// relative to what the run wrote, and it guards the one reading in the artifact:
//
// 1. **The identity.** `credited + absent = goldens`. A join that lost a comment would move every share in the file and
//    leave every headline intact, which is the class of defect §265.2 and §265.8 were both found by.
// 2. **The placements sum.** `at-line + elsewhere-on-file + no-finding-on-file = absent`, and the ordering is the
//    finding: the bucket that needs more comments is the smallest one.
// 3. **The reading covers the sample exactly.** Forty rows, stratified 14/14/12, drawn by the sha256 of the golden key.
//    A label set that misses a row or names a family the file does not read is refused rather than averaged in.
//
// **And the interval is asserted, because one in forty is not 2.5 %.** The Wilson bounds are the difference between
// *one of the forty makes the same claim* and a rate the sample cannot support.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  absentAnatomy,
  assertAnatomy,
  FAMILIES,
  languageOf,
  OTHER_LANGUAGE,
  PRIORITY_LANGUAGES,
  REACH,
  SAMPLE_STRATA,
  wilson,
} from '../../../scripts/aacr-absent-anatomy.mjs';
import type { AbsentAnatomy } from '../../../scripts/aacr-absent-anatomy.mjs';

const POOL = 'benchmarks/aacr-pool-196.json';
const BASELINE = 'benchmarks/aacr/competitor-baseline.json';
const CORPUS = 'benchmarks/aacr/corpus-index.json';
const LABELS = 'benchmarks/aacr/absent-sample-labels.json';
const READING = 'benchmarks/aacr-absent-anatomy.json';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

/** The committed reading, typed, so a test that indexes into it is checked against the shape the artifact has. */
const anatomy = () => read(READING) as AbsentAnatomy;

const inputs = () => ({
  pool: read(POOL),
  baseline: read(BASELINE),
  corpus: read(CORPUS),
  labels: read(LABELS),
});

describe('the absent reference comments are placed against what the run wrote', () => {
  it('recomputes the committed anatomy from the four committed files', () => {
    expect(absentAnatomy(inputs())).toEqual(read(READING));
  });

  it('keeps the identity: every golden is either credited or absent', () => {
    const reading = anatomy();
    expect(reading.rowSet.credited + reading.rowSet.absent).toBe(reading.rowSet.goldens);
    // **And the credited count is the operating point's own claimed count**, which is the cross-file check that keeps the
    // two instruments from describing two different runs.
    expect(reading.rowSet.credited).toBe(
      read('benchmarks/aacr-pool-operating-point.json').shipped.claimedBeforeCut,
    );
  });

  it('places every absent golden in exactly one bucket, and the largest bucket is at a line we already comment on', () => {
    const reading = anatomy();
    const total = reading.byReach.reduce((sum, entry) => sum + entry.count, 0);
    expect(total).toBe(reading.rowSet.absent);

    const byName = new Map(reading.byReach.map((entry) => [entry.name, entry.count]));
    expect([...byName.keys()].sort()).toEqual([REACH.atLine, REACH.elsewhere, REACH.none].sort());
    expect(byName.get(REACH.atLine)!).toBeGreaterThan(byName.get(REACH.elsewhere)!);
    expect(byName.get(REACH.elsewhere)!).toBeGreaterThan(byName.get(REACH.none)!);

    // **The reading this artifact exists to publish**: two thirds of the loss is where a comment already is, and under a
    // tenth of it is on a file the run never touched.
    expect(byName.get(REACH.atLine)! / reading.rowSet.absent).toBeGreaterThan(0.6);
    expect(byName.get(REACH.none)! / reading.rowSet.absent).toBeLessThan(0.1);
  });

  it('crosses the placements with both axes, and each cross sums to the same total', () => {
    const reading = anatomy();
    for (const cross of [reading.byReachAndContext, reading.byReachAndCategory]) {
      expect(cross.reduce((sum, entry) => sum + entry.count, 0)).toBe(reading.rowSet.absent);
    }
    // Every context level the corpus states is accounted for, so a level the corpus added would appear here rather than
    // quietly folding into a residual.
    const contexts = new Set(
      reading.byReachAndContext.map((entry: { axis: string }) => entry.axis),
    );
    expect([...contexts].sort()).toEqual(['Diff Level', 'File Level', 'Repo Level']);
  });
});

describe('the forty reference comments read by hand', () => {
  it('covers the stratified sample exactly, and nothing else', () => {
    const reading = anatomy();
    const labels = read(LABELS);
    expect(reading.sample.rows).toHaveLength(
      SAMPLE_STRATA.reduce((sum, stratum) => sum + stratum.size, 0),
    );
    expect(new Set(reading.sample.rows.map((row: { key: string }) => row.key)).size).toBe(
      reading.sample.rows.length,
    );
    expect(new Set(labels.labels.map((label: { key: string }) => label.key))).toEqual(
      new Set(reading.sample.rows.map((row: { key: string }) => row.key)),
    );

    // **The stratification is checked rather than trusted**: fourteen Diff Level, fourteen File Level, twelve Repo
    // Level, which is what makes the sample able to say anything about the third of the loss that lives outside the diff.
    const byContext = new Map<string, number>();
    for (const row of reading.sample.rows) {
      byContext.set(row.context, (byContext.get(row.context) ?? 0) + 1);
    }
    for (const stratum of SAMPLE_STRATA) {
      expect(byContext.get(stratum.context)).toBe(stratum.size);
    }
  });

  it('reads the relation the campaign had never measured, and one of forty makes the same claim', () => {
    const reading = anatomy();
    expect(
      reading.sample.relation.reduce(
        (sum: number, entry: { count: number }) => sum + entry.count,
        0,
      ),
    ).toBe(reading.sample.size);
    expect(
      reading.sample.family.reduce((sum: number, entry: { count: number }) => sum + entry.count, 0),
    ).toBe(reading.sample.size);
    // **The finding, as an assertion**: fewer than one in ten of the reference comments at a line we already comment on
    // are ones we made the same claim about. If a later sample moved this above a tenth, the next device would be a
    // prompt rather than a producer and this figure is where that would show first.
    expect(reading.sample.sameRelation.count / reading.sample.size).toBeLessThan(0.1);
    for (const entry of reading.sample.family) expect(FAMILIES).toContain(entry.name);
  });

  it('publishes the interval rather than the point, because one in forty is not a rate', () => {
    const reading = anatomy();
    const { count, of, low, high } = reading.sample.sameRelation;
    const computed = wilson(count, of);
    expect(low).toBeCloseTo(computed.low, 6);
    expect(high).toBeCloseTo(computed.high, 6);
    // The lower bound is above zero and the upper bound is far above the point estimate: the sample says *rare*, not
    // *2.5 %*.
    expect(low).toBeGreaterThan(0);
    expect(high).toBeGreaterThan(0.1);
  });

  it('refuses a label set that misses a sampled row, rather than averaging over the rows somebody got to', () => {
    const input = inputs();
    const labels = { ...input.labels, labels: input.labels.labels.slice(1) };
    expect(() => absentAnatomy({ ...input, labels })).toThrow(
      /cover 39 keys and the sample holds 40/,
    );
  });

  it('refuses a family the file does not read, and a relation it cannot tally', () => {
    const input = inputs();
    const renamed = {
      ...input.labels,
      labels: input.labels.labels.map((label: { family: string }, at: number) =>
        at === 0 ? { ...label, family: 'nitpick' } : label,
      ),
    };
    expect(() => absentAnatomy({ ...input, labels: renamed })).toThrow(/not one of/);

    const wrongRelation = {
      ...input.labels,
      labels: input.labels.labels.map((label: { relation: string }, at: number) =>
        at === 0 ? { ...label, relation: 'adjacent' } : label,
      ),
    };
    expect(() => absentAnatomy({ ...input, labels: wrongRelation })).toThrow(
      /not a relation this file reads/,
    );
  });
});

describe('the loss has a language, and the language is not the one the roadmap is keyed on', () => {
  it('partitions every golden by language, on both axes', () => {
    const reading = anatomy();
    expect(reading.byLanguage.reduce((sum, entry) => sum + entry.goldens, 0)).toBe(
      reading.rowSet.goldens,
    );
    expect(reading.byLanguage.reduce((sum, entry) => sum + entry.absent, 0)).toBe(
      reading.rowSet.absent,
    );
    for (const entry of reading.byLanguage) {
      expect(entry.credited + entry.absent).toBe(entry.goldens);
      expect(entry.atLine + entry.elsewhere + entry.none).toBe(entry.absent);
      expect(entry.creditRate).toBeCloseTo(entry.credited / entry.goldens, 4);
    }
    expect(reading.byReachAndLanguage.reduce((sum, entry) => sum + entry.count, 0)).toBe(
      reading.rowSet.absent,
    );
  });

  it('names the two languages that hold half the loss, and one of them is not on the roadmap', () => {
    const reading = anatomy();
    const [worst, second] = [reading.byLanguage[0]!, reading.byLanguage[1]!];
    // **The finding**: two languages hold most of the absent goldens between them, and one of them is not on the
    // eleven languages the product promises first. A roadmap keyed on the priority list is aimed at half the loss.
    expect(worst.name).toBe('typescript');
    expect(second.name).toBe('cpp');
    expect(worst.absent + second.absent).toBeGreaterThan(reading.rowSet.absent * 0.45);
    expect(PRIORITY_LANGUAGES).toContain(worst.name);
    expect(PRIORITY_LANGUAGES).not.toContain(second.name);
  });

  it('says which promised languages the corpus cannot test at all', () => {
    const reading = anatomy();
    const promised = new Set(reading.byLanguage.map((entry) => entry.name));
    expect(reading.priority.unrepresented).toEqual(
      PRIORITY_LANGUAGES.filter((language) => !promised.has(language)),
    );
    // Four of eleven: a promise this corpus cannot support or refute, named rather than averaged into the whole.
    expect(reading.priority.unrepresented).toEqual(['groovy', 'kotlin', 'swift', 'arkts']);
    expect(reading.priority.absent).toBe(
      reading.byLanguage
        .filter((entry) => entry.prioritised)
        .reduce((sum, entry) => sum + entry.absent, 0),
    );
  });

  it('carries the language of every sampled row, so the reading can be read per language', () => {
    const reading = anatomy();
    for (const row of reading.sample.rows) {
      const entry = reading.byLanguage.find((candidate) => candidate.name === row.language);
      expect(entry).toBeDefined();
      expect(PRIORITY_LANGUAGES.includes(row.language)).toBe(entry?.prioritised);
    }
  });
});

describe('a header carries no language of its own, and this instrument will not invent one', () => {
  it('places a header through its pull request, on both sides of the C/C++ line', () => {
    expect(languageOf('src/Mod/Part/App/Feature.h', new Set(['.h', '.cpp']))).toBe('cpp');
    expect(languageOf('src/video/SDL_surface.h', new Set(['.h', '.c']))).toBe('c');
    // A header in a pull request that also carries a `.hpp` is C++ even without a `.cpp`, because `.hpp` is C++ only.
    expect(languageOf('include/x.h', new Set(['.h', '.hpp']))).toBe('cpp');
  });

  it('refuses a header whose pull request names no C-family language, rather than guessing one', () => {
    // **A default here would put the file somewhere and call the placement a measurement**, which is the whole reason
    // the resolver takes the pull request's extensions as an argument.
    expect(() => languageOf('include/x.h', new Set(['.h', '.ts']))).toThrow(/will not guess one/);
  });

  it('reads a language from an extension for everything that has one, and only falls back for what does not', () => {
    expect(languageOf('a/b/c.ts', new Set())).toBe('typescript');
    expect(languageOf('a/b/c.ets', new Set())).toBe('arkts');
    expect(languageOf('a/b/c.gradle', new Set())).toBe('groovy');
    expect(languageOf('a/b/c.yaml', new Set())).toBe('yaml');
    // An extension no table can name is a class the tally shows rather than hides.
    expect(languageOf('a/b/CMakeLists.unknownext', new Set())).toBe(OTHER_LANGUAGE);
    expect(languageOf('a/b/LICENSE', new Set())).toBe(OTHER_LANGUAGE);
  });
});

describe('the anatomy is a function of four files, and says which corpus it read', () => {
  it('records the source corpus and its digest, so the counts are checkable against the file they are about', () => {
    const reading = anatomy();
    expect(reading.corpus.file).toBe('dataset/v1/positive_samples.json');
    expect(reading.corpus.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(reading.corpus.rows).toBe(196);
  });

  it('moves when the pool moves, so a stale reading cannot survive a new run', () => {
    const input = inputs();
    const reading = anatomy();
    // **One pull request's findings removed, chosen from outside the sampled strata**, so the count moves while the
    // forty-row reading stays the forty rows it is. A test that shrank the whole pool would only prove the sampler
    // refuses a sample that no longer exists.
    const sampled = new Set(
      reading.sample.rows.map((row) => row.key.slice(0, row.key.lastIndexOf('#'))),
    );
    const victim = (input.pool.rankedFindings as { pr: string }[]).find(
      (finding) => !sampled.has(finding.pr),
    );
    const pool = {
      ...input.pool,
      rankedFindings: (input.pool.rankedFindings as { pr: string }[]).filter(
        (finding) => finding.pr !== victim?.pr,
      ),
    };
    const moved = absentAnatomy({ ...input, pool });
    expect(victim).toBeDefined();
    expect(moved.rowSet.credited).toBeLessThan(reading.rowSet.credited);
    expect(moved.rowSet.absent).toBeGreaterThan(reading.rowSet.absent);
    expect(moved.rowSet.credited + moved.rowSet.absent).toBe(moved.rowSet.goldens);
    // The denominator does not move: removing findings cannot change how many reference comments exist.
    expect(moved.rowSet.goldens).toBe(reading.rowSet.goldens);
  });

  it('is byte-identical when the CLI recomputes it, which is what CI asserts', () => {
    const directory = mkdtempSync(join(tmpdir(), 'absent-anatomy-'));
    const out = join(directory, 'reading.json');
    execFileSync(
      process.execPath,
      [
        'scripts/aacr-absent-anatomy.mjs',
        '--pool',
        POOL,
        '--baseline',
        BASELINE,
        '--corpus',
        CORPUS,
        '--labels',
        LABELS,
        '--out',
        out,
        '--check',
        READING,
      ],
      { encoding: 'utf8' },
    );
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(READING, 'utf8'));

    // And a tampered copy is refused rather than printed over.
    const tampered = join(directory, 'tampered.json');
    const bytes = readFileSync(READING, 'utf8');
    const absent = (JSON.parse(bytes) as { rowSet: { absent: number } }).rowSet.absent;
    writeFileSync(tampered, bytes.replace(`"absent": ${absent}`, `"absent": ${absent - 1}`));
    expect(() =>
      execFileSync(
        process.execPath,
        [
          'scripts/aacr-absent-anatomy.mjs',
          '--pool',
          POOL,
          '--baseline',
          BASELINE,
          '--corpus',
          CORPUS,
          '--labels',
          LABELS,
          '--check',
          tampered,
        ],
        { encoding: 'utf8', stdio: 'pipe' },
      ),
    ).toThrow();
  });
});

describe('the assertions are a function, because a heredoc has a typo for a failure mode', () => {
  it('passes the committed reading and names the three placements', () => {
    const reading = anatomy();
    const verdict = assertAnatomy(reading);
    expect(verdict).toContain('green');
    const atLine = reading.byReach.find((entry) => entry.name === 'at-line');
    expect(atLine).toBeDefined();
    expect(verdict).toContain(`at-line ${String(atLine?.count)}`);
    expect(verdict).toContain('1 of 40 read make the same claim');
  });

  it('refuses a reading whose counts no longer add up', () => {
    const reading = anatomy();
    const broken = { ...reading, rowSet: { ...reading.rowSet, absent: reading.rowSet.absent + 1 } };
    expect(() => assertAnatomy(broken)).toThrow(/identity does not close/);
  });

  it('refuses an interval that does not contain its own count', () => {
    const reading = anatomy();
    const broken = {
      ...reading,
      sample: { ...reading.sample, sameRelation: { ...reading.sample.sameRelation, low: 0.5 } },
    };
    expect(() => assertAnatomy(broken)).toThrow(/bounds are decoration/);
  });
});
