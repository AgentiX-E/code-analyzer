// The page a promotion gets cannot outlive the promotion.
//
// **Three ways a page can lie, and one guard for each.** It can draw a `hold` as if a champion had won; it can print a
// delta that is not the difference of the two scores beside it; and it can keep describing a configuration the tree no
// longer carries after somebody reverted the promotion. The last one is the one that matters: **a page is a claim about
// what the product does now**, and a claim that outlives the change it describes is the §124 defect with a stylesheet.
//
// These cases run the generator against a real directory tree, because the generator's guards are about files it reads
// from the working directory - and a case that mocked those reads would be asserting about the mock.

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'aacr-promotion-page.mjs');
const RECORD_NAME = 'aacr-promotion-48661820314.json';

interface Fixture {
  readonly cwd: string;
  readonly record: Record<string, unknown>;
  readonly defaults: { knobs: Record<string, unknown> };
}

/** A tree in which the generator's own paths exist: the record, the rule, the shipped defaults and somewhere to write. */
function fixture(): Fixture {
  const cwd = mkdtempSync(join(tmpdir(), 'promotion-page-'));
  mkdirSync(join(cwd, 'benchmarks'), { recursive: true });
  mkdirSync(join(cwd, 'docs'), { recursive: true });
  mkdirSync(join(cwd, 'packages/intelligence/config'), { recursive: true });
  cpSync(
    join(ROOT, 'packages/intelligence/config/promotion-rule.json'),
    join(cwd, 'packages/intelligence/config/promotion-rule.json'),
  );
  cpSync(
    join(ROOT, 'packages/intelligence/config/review-defaults.json'),
    join(cwd, 'packages/intelligence/config/review-defaults.json'),
  );
  const record = JSON.parse(readFileSync(join(ROOT, 'benchmarks', RECORD_NAME), 'utf-8')) as Record<
    string,
    unknown
  >;
  const defaults = JSON.parse(
    readFileSync(join(ROOT, 'packages/intelligence/config/review-defaults.json'), 'utf-8'),
  ) as { knobs: Record<string, unknown> };
  const write = (next: Record<string, unknown>) =>
    writeFileSync(join(cwd, 'benchmarks', RECORD_NAME), `${JSON.stringify(next, null, 2)}\n`);
  write(record);
  return { cwd, record, defaults };
}

/** Run the generator in the fixture and answer its exit code and stderr rather than throwing. */
function render(cwd: string, record?: Record<string, unknown>): { code: number; err: string } {
  if (record !== undefined) {
    writeFileSync(join(cwd, 'benchmarks', RECORD_NAME), `${JSON.stringify(record, null, 2)}\n`);
  }
  try {
    execFileSync(process.execPath, [SCRIPT], { cwd, stdio: 'pipe' });
    return { code: 0, err: '' };
  } catch (error) {
    const failed = error as { status?: number; stderr?: Buffer };
    return { code: failed.status ?? -1, err: String(failed.stderr ?? '') };
  }
}

describe('a promotion page is drawn only from a promotion the tree still carries', () => {
  it('renders the committed record', () => {
    const { cwd } = fixture();
    expect(render(cwd)).toEqual({ code: 0, err: '' });
    const html = readFileSync(join(cwd, 'docs', 'aacr-promotion.html'), 'utf-8');
    // The two arms, the delta and the run are on the page - the three things a reader checks first.
    expect(html).toContain('48661820314');
    expect(html).toContain('28.50');
    expect(html).toContain('21.19');
  });

  it('refuses a record whose champion is not the configuration that ships', () => {
    // **The revert case.** The record stays in the tree, the defaults move back, and the page must refuse rather than
    // describe a product that no longer exists.
    const { cwd, record } = fixture();
    const champion = record['champion'] as { knobs: Record<string, unknown> };
    const next = {
      ...record,
      champion: { ...champion, knobs: { ...champion.knobs, sameSiteConcerns: 1 } },
      // ...and a delta that still reconciles, so the refusal cannot be the arithmetic guard by accident.
      delta: (champion as unknown as { score: number }).score - 0.2119,
    };
    const { code, err } = render(cwd, next);
    expect(code).toBe(2);
    expect(err).toContain('no longer carries');
  });

  it('still renders when a later promotion adds a knob the record does not name', () => {
    // **R-267 promoted `defectShapes` after this record was written.** The page names the knobs the record describes;
    // a knob added later must neither invalidate the history nor weaken the check on the knobs the record does name.
    const { cwd } = fixture();
    const defaultsPath = join(cwd, 'packages/intelligence/config/review-defaults.json');
    const defaults = JSON.parse(readFileSync(defaultsPath, 'utf-8')) as {
      knobs: Record<string, unknown>;
    };
    writeFileSync(
      defaultsPath,
      `${JSON.stringify({ ...defaults, knobs: { ...defaults.knobs, laterPromotionKnob: true } }, null, 2)}\n`,
    );
    expect(render(cwd)).toEqual({ code: 0, err: '' });
  });

  it('refuses a record whose delta is not its champion minus its baseline', () => {
    const { cwd, record } = fixture();
    const { code, err } = render(cwd, { ...record, delta: 0.5 });
    expect(code).toBe(2);
    expect(err).toContain('is not its champion minus its baseline');
  });

  it('refuses a hold, because a hold has no champion to draw', () => {
    const { cwd, record } = fixture();
    const { code, err } = render(cwd, { ...record, outcome: 'hold' });
    expect(code).toBe(2);
    expect(err).toContain('not promote');
  });

  it('refuses a pairing that is not a win at 0.05', () => {
    const { cwd, record } = fixture();
    const paired = record['paired'] as Record<string, unknown>;
    const { code, err } = render(cwd, { ...record, paired: { ...paired, pValue: 0.31 } });
    expect(code).toBe(2);
    expect(err).toContain('no verdict to draw');
  });

  it('refuses two arms the record cannot tell apart', () => {
    const { cwd, record } = fixture();
    const arms = record['arms'] as string[];
    const { code, err } = render(cwd, { ...record, arms: [arms[0], arms[0]] });
    expect(code).toBe(2);
    expect(err).toContain('two distinct arms');
  });
});
