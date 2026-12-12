// **A confirmation cannot be bought on rows that are already read, and nobody had counted the rows.**
//
// §273.6 wrote the next dispatch as "a hundred rows" and priced it at a dollar. The premise - that a hundred rows of this
// corpus remained unread - was checked for the first time in R-253, and it is false: the pool is the union of `skip 0 / max
// 100` and `skip 100 / max 96`, which is **196 rows against a 196-row corpus**. Every confirmation this project can buy on
// AACR-Bench is an **emission-level** held-out, and the difference between that and a row-level one is the difference
// between a stronger instrument and the one we have.
//
// **This file asserts the arithmetic and the refusals, not the verdict.** A test that asserted "the device works" would fail
// when the corpus changed its mind, which is the one thing a measurement is allowed to do. What is fixed here is what the
// instrument may say: the union must rebuild the corpus, a dispatch that replays the pool must be refused, and the
// consequence sentence must agree with the number beside it.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CORPUS_PATH,
  EXHAUSTION_VERSION,
  HELD_OUT_PATHS,
  POOL_PATH,
  assertCorpusExhaustion,
  corpusExhaustion,
} from '../../../scripts/aacr-corpus-exhaustion.mjs';

import type { ExhaustionReading } from '../../../scripts/aacr-corpus-exhaustion.d.mts';

const ARTIFACT = 'benchmarks/aacr-corpus-exhaustion.json';
const committed = (): ExhaustionReading =>
  JSON.parse(readFileSync(ARTIFACT, 'utf8')) as ExhaustionReading;

/** A scratch directory holding the three artifacts, so a doctored one can be read through the real code path. */
function scratch(): string {
  return mkdtempSync(join(tmpdir(), 'aacr-exhaustion-'));
}

function copyTo(
  directory: string,
  source: string,
  name: string,
  edit?: (json: any) => void,
): string {
  const json = JSON.parse(readFileSync(source, 'utf8'));
  edit?.(json);
  const path = join(directory, name);
  writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);
  return path;
}

describe('the corpus is fully read, and the instrument says so in arithmetic rather than in prose', () => {
  it('is the committed reading, re-derived from the artifacts', () => {
    // **The artifact is a function of three files**, so a figure quoted in a document has a command behind it.
    expect(corpusExhaustion()).toEqual(committed());
  });

  it('finds no unread row: the pool covers the corpus entry for entry', () => {
    const reading = committed();
    expect(reading.corpusIndex.rows).toBe(196);
    expect(reading.pool.rows).toBe(196);
    expect(reading.pool.inCorpus).toBe(196);
    expect(reading.pool.missing).toEqual([]);
    expect(reading.union.unreadRows).toBe(0);
    expect(reading.union.rows).toBe(reading.corpusIndex.rows);
    // **This is the sentence §273.6 needed and did not have.** A row-level held-out is not merely expensive here; it does
    // not exist, and the consequence field is the place that says so.
    expect(reading.consequence.rowLevelHeldOutAvailable).toBe(false);
    expect(reading.consequence.statement).toMatch(
      /No row-level held-out is available on this corpus/u,
    );
  });

  it('places every held-out row inside the pool, which is what makes the confirmation emission-level', () => {
    const [dispatch] = committed().dispatches;
    expect(dispatch).toBeDefined();
    expect(dispatch?.rows).toBe(46);
    expect(dispatch?.withinPool).toBe(46);
    expect(dispatch?.newToPool).toBe(0);
    expect(dispatch?.inCorpus).toBe(46);
    // The slice is named, so a reader can check that it is the one §273 bought rather than a neighbouring one.
    expect(dispatch?.slice).toEqual({ skip: 150, requested: 50 });
  });

  it('shows the emission is neither a replay nor a cached answer', () => {
    const [dispatch] = committed().dispatches;
    const emission = dispatch?.emission;
    expect(emission?.identicalPulls).toBe(0);
    expect(emission?.pullsCompared).toBeGreaterThan(0);
    // **A jaccard of 1 would mean every comment sits where the pool put one**, which would make the dispatch a re-cut
    // under a new run id. The gap is the sampling variance on rows the pool already priced, and it is published.
    expect(emission?.meanPositionJaccard).not.toBeNull();
    expect(emission?.meanPositionJaccard as number).toBeGreaterThan(0);
    expect(emission?.meanPositionJaccard as number).toBeLessThan(1);
    expect(emission?.meanTextOverlap as number).toBeLessThan(1);
  });

  it('names the rows it could not place, and there are none', () => {
    // A run that reviewed a row the index does not name changes the denominator without changing the index; this is the
    // list that catches it, and an empty list is the assertion.
    expect(committed().union.outsideCorpus).toEqual([]);
    expect(committed().union.unread).toEqual([]);
  });

  it('refuses a pool row that the corpus does not name', () => {
    const directory = scratch();
    const pool = copyTo(directory, POOL_PATH, 'pool.json', (json) => {
      json.goldensByPull['https://github.com/elsewhere/repo/pull/1'] = 2;
    });
    expect(() => corpusExhaustion({ corpus: CORPUS_PATH, pool, heldOut: HELD_OUT_PATHS })).toThrow(
      /pool rows are not corpus rows/u,
    );
  });

  it('refuses a dispatch that reviewed a row outside the corpus', () => {
    const directory = scratch();
    const heldOut = copyTo(directory, HELD_OUT_PATHS[0] as string, 'held.json', (json) => {
      json.coverage.byPullRequest.push({
        pr: 'https://github.com/elsewhere/repo/pull/2',
        goldens: 1,
      });
    });
    expect(() =>
      corpusExhaustion({ corpus: CORPUS_PATH, pool: POOL_PATH, heldOut: [heldOut] }),
    ).toThrow(/reviewed 1 rows outside the corpus/u);
  });

  it('refuses a dispatch whose emission replays the pool byte for byte', () => {
    // **The failure a run id cannot see.** A cached run would carry a new id, a new date and the pool's own comments; only
    // the text comparison distinguishes it from a fresh draw, which is why the assertion is here and not in a comment.
    const directory = scratch();
    const pool = JSON.parse(readFileSync(POOL_PATH, 'utf8'));
    const first = (pool as any).rankedFindings[0];
    const pr = String(first.pr);
    const heldOut = copyTo(directory, HELD_OUT_PATHS[0] as string, 'held.json', (json) => {
      json.rankedFindings = (pool as any).rankedFindings.filter(
        (finding: any) => finding.pr === pr,
      );
      json.coverage.byPullRequest = [{ pr, goldens: 1, covered: [0] }];
    });
    expect(() =>
      corpusExhaustion({ corpus: CORPUS_PATH, pool: POOL_PATH, heldOut: [heldOut] }),
    ).toThrow(/repeats 1 pull requests byte for byte/u);
  });

  it('refuses a reading whose consequence disagrees with its own arithmetic', () => {
    const doctored = structuredClone(committed()) as any;
    doctored.consequence.rowLevelHeldOutAvailable = true;
    doctored.consequence.statement =
      'A row-level held-out is still available: 4 corpus rows are in no artifact.';
    expect(() => assertCorpusExhaustion(doctored)).toThrow(
      /consequence sentence disagrees with the arithmetic/u,
    );
  });

  it('refuses a union that does not rebuild the corpus', () => {
    const doctored = structuredClone(committed()) as any;
    doctored.union.rows = 195;
    expect(() => assertCorpusExhaustion(doctored)).toThrow(/the union says 195 rows/u);
  });

  it('refuses a row reviewed outside the corpus, even when the arithmetic above it is consistent', () => {
    const doctored = structuredClone(committed()) as any;
    doctored.union.outsideCorpus = ['https://github.com/elsewhere/repo/pull/3'];
    expect(() => assertCorpusExhaustion(doctored)).toThrow(
      /rows were reviewed that the corpus does not name/u,
    );
  });

  it('refuses a reading from another version', () => {
    const doctored = structuredClone(committed()) as any;
    doctored.version = 'aacr-corpus-exhaustion-v0';
    expect(() => assertCorpusExhaustion(doctored)).toThrow(/not this file's version/u);
  });

  it('refuses a corpus with no rows, because it prices nothing', () => {
    const doctored = structuredClone(committed()) as any;
    doctored.corpusIndex.rows = 0;
    expect(() => assertCorpusExhaustion(doctored)).toThrow(/a corpus with no rows prices nothing/u);
  });

  it('refuses a dispatch that holds nothing out at all', () => {
    const doctored = structuredClone(committed()) as any;
    doctored.dispatches[0].emission.meanPositionJaccard = 1;
    expect(() => assertCorpusExhaustion(doctored)).toThrow(/holds nothing out/u);
  });

  it('is byte-stable under its own CLI, so the gate can check it', () => {
    const directory = scratch();
    const out = join(directory, 'reading.json');
    execFileSync('node', ['scripts/aacr-corpus-exhaustion.mjs', '--out', out], {
      encoding: 'utf8',
    });
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(ARTIFACT, 'utf8'));
    // And the assertion passes on the file it just wrote, which is what the workflow step runs.
    const printed = execFileSync('node', ['scripts/aacr-corpus-exhaustion.mjs', '--assert', out], {
      encoding: 'utf8',
    });
    expect(printed.trim()).toBe('196 corpus rows, 196 in the pool, 0 unread');
  });
});

describe('the version this file was written against', () => {
  it('is named, so a reader of the artifact knows which instrument produced it', () => {
    expect(committed().version).toBe(EXHAUSTION_VERSION);
  });
});
