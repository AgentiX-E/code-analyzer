// @code-analyzer — the at-line covering comment and the blind-pass price are read from committed files through the CLI

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/aacr-atline-cover.mjs';
const READING = 'benchmarks/aacr-atline-cover.json';
const INPUTS = [
  '--pool',
  'benchmarks/aacr-pool-196.json',
  '--record',
  'benchmarks/aacr/competitor-baseline.json',
  '--corpus',
  'benchmarks/aacr/corpus-index.json',
  '--labels',
  'benchmarks/aacr/absent-sample-labels.json',
  '--price',
  'benchmarks/aacr-credit-price.json',
];

function run(args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('the at-line cover CLI', () => {
  it('recomputes the committed reading byte for byte and prints the bucket', () => {
    const checked = run([...INPUTS, '--check', READING]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('byte for byte');
    expect(checked.stdout).toContain(
      'AACR-ATLINE-COVER 434 at-line absent goldens on 1806 comments (185 pull requests)',
    );
    expect(checked.stdout).toContain('top lane architecture 267');
    expect(checked.stdout).toContain('blind folded-site pass 1249 comments -> 307 credits');
  });

  it('asserts the committed identities and names the unreachable class', () => {
    const asserted = run([...INPUTS, '--assert', READING]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('at-line cover green: 434 seats on 40 labelled seats');
    expect(asserted.stdout).toContain(
      'one-comment-per-architecture-led-site 1089 sites -> 272 credits',
    );
  });

  it('refuses a tampered reading and a missing mode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'atline-cover-'));
    const tampered = join(dir, 'tampered.json');
    const reading = JSON.parse(readFileSync(READING, 'utf8'));
    reading.price.devices[0].creditsRequired = 1;
    writeFileSync(tampered, JSON.stringify(reading));
    const refused = run([...INPUTS, '--assert', tampered]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('failed its own arithmetic');
    const missing = run([]);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('usage: node scripts/aacr-atline-cover.mjs');
  });

  it('writes the reading to --out and refuses a check against a moved input', () => {
    const dir = mkdtempSync(join(tmpdir(), 'atline-cover-'));
    const out = join(dir, 'out.json');
    const written = run([...INPUTS, '--out', out]);
    expect(written.status).toBe(0);
    expect(written.stdout).toContain(`AACR-ATLINE-COVER ${out} written`);
    expect(JSON.parse(readFileSync(out, 'utf8')).rowSet.atLine).toBe(434);
    const price = JSON.parse(readFileSync('benchmarks/aacr-credit-price.json', 'utf8'));
    price.target = 0.44;
    const moved = join(dir, 'price.json');
    writeFileSync(moved, JSON.stringify(price));
    const inputs = INPUTS.map((value) =>
      value === 'benchmarks/aacr-credit-price.json' ? moved : value,
    );
    const stale = run([...inputs, '--check', READING]);
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain('is not the recomputation');
  });
});
