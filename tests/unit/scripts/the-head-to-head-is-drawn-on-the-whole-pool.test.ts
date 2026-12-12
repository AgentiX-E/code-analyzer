// **The head-to-head has to be a figure CI can redraw, or it is a sentence with a number in it.**
//
// Two files in this repository decide the comparison - the pool of our own ranked findings
// (`benchmarks/aacr-pool-196.json`) and the record of what the competitor said (`benchmarks/aacr/competitor-baseline.json`)
// - and both are committed. So the reading is a function of the tree rather than of a terminal: this suite recomputes it,
// compares it to `benchmarks/aacr-head-to-head-pool.json`, and fails when either file moved without the reading moving
// with it.
//
// **Why the pool and not the fifty-pull-request slice the report quotes.** A figure over 47 pull requests is a figure
// whose interval is most of its gap: the 2026-12-12 record-mode runs grew the record from 47 to 161 of the pool's 196
// pull requests, and the reading this file guards is over the 161 both arms hold rows for - **including the one this
// arm read and left silent**, which is the row whose absence made the page's own guard refuse the merged record (§265.8). **A number this repository has
// paid for over three times the rows should not be quoted from the smallest of them.**
//
// **And what this suite does not assert is that the gap is large.** It asserts that the arithmetic is the arithmetic, that
// the gap is the difference of the two sides, and that the volume verdict follows from the two figures it names - the
// direction of the result is the artifact's business, not this test's.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { poolHeadToHead } from '../../../scripts/aacr-head-to-head-pool.mjs';

const POOL = 'benchmarks/aacr-pool-196.json';
const BASELINE = 'benchmarks/aacr/competitor-baseline.json';
const READING = 'benchmarks/aacr-head-to-head-pool.json';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

describe('the head-to-head is drawn on the whole pool, and the drawing is reproducible', () => {
  it('recomputes the committed reading from the two committed files', () => {
    const computed = poolHeadToHead({ pool: read(POOL), baseline: read(BASELINE) });
    expect(computed).toEqual(read(READING));
  });

  it('prints a reading that reproduces the committed file byte for byte', () => {
    // **The check a reviewer can run** rather than a property only the suite knows, and the one that fails when someone
    // edits the record without re-deriving the figure it supports.
    const out = execFileSync(
      'node',
      [
        'scripts/aacr-head-to-head-pool.mjs',
        '--pool',
        POOL,
        '--baseline',
        BASELINE,
        '--check',
        READING,
      ],
      { encoding: 'utf8' },
    );
    expect(out).toContain('byte for byte');
  });

  it('states the gap as the difference of the two sides it publishes', () => {
    const reading = read(READING) as { sides: { f1: number }[]; gapF1: number };
    expect(reading.gapF1).toBe(Number((reading.sides[0]!.f1 - reading.sides[1]!.f1).toFixed(4)));
  });

  it('draws the figure over more pull requests than the fifty-pull-request slice it replaced', () => {
    const reading = read(READING) as { pullRequests: number; goldens: number };
    // The slice was 47; the pool record reaches 161 shared rows. **The assertion is the direction**, because the exact
    // count is the record's business and will grow again.
    expect(reading.pullRequests).toBeGreaterThan(47);
    expect(reading.goldens).toBeGreaterThan(436);
  });

  it('rows every pool pull request the record holds, including the ones this arm left silent', () => {
    // **The row set is the intersection of what was read and what was recorded, not of what was written.** Keyed on
    // findings alone this came to 160 against the record's 161 and the page guard refused the merge; the assertion is
    // computed from the two files so it fails the same way the guard did if the membership test regresses.
    const pool = read(POOL) as { goldensByPull: Record<string, number> };
    const baseline = read(BASELINE) as { pulls: Record<string, { goldens?: number }> };
    const read_ = Object.keys(pool.goldensByPull).filter((key) => key in baseline.pulls);
    const reading = read(READING) as { pullRequests: number; goldens: number };

    expect(reading.pullRequests).toBe(read_.length);
    expect(reading.goldens).toBe(
      read_.reduce((total, key) => total + Number(baseline.pulls[key]?.goldens ?? 0), 0),
    );
  });

  it('names the judge and the competitor, so the figure cannot be quoted as a different comparison', () => {
    const reading = read(READING) as Record<string, unknown>;
    expect(reading['judge']).toBe('deepseek-chat');
    expect(reading['competitor']).toBe('open-code-review');
  });

  it('refuses to draw a volume verdict that its own figures do not support', () => {
    const reading = read(READING) as {
      sides: { f1: number }[];
      atTheCompetitorsVolume: { f1: number; verdict: string };
    };
    const leads = reading.atTheCompetitorsVolume.f1 > reading.sides[1]!.f1;
    expect(reading.atTheCompetitorsVolume.verdict).toBe(
      leads
        ? 'this repository still leads at the competitor’s own volume'
        : 'this repository does not lead at the competitor’s own volume, so part of the gap is emission volume',
    );
  });
});
