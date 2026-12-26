/**
 * **As a researcher, a device is priced from the fields the two committed artifacts declare — the reconciled bug TP
 * and the top-level F1 — and a pair that differs in more than the device key is refused rather than priced.**
 * (R-348, §182 — registered as #64)
 *
 * `scripts/lib/device-price.mjs` prices one configuration switch against a banked arm on the rows both arms covered.
 * This case runs its command line over the two committed Martian artifacts that differ only in `laneSet`
 * (`martian-reviewer-bench.json` against `martian-wide-bench.json`): the verdict's paired coverage, McNemar p, bug TP,
 * F1 delta and cross-dispatch caveat are read from the two files; a same-dispatch call drops the caveat; an artifact
 * pair that differs in ten keys, a non-dispatch-entailed `--ignore`, and a device key the pair does not switch are all
 * refused; and missing or malformed arguments exit 2 with the usage line.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CLI = resolve(ROOT, 'scripts', 'lib', 'device-price.mjs');
const REVIEWER = 'benchmarks/martian-reviewer-bench.json';
const WIDE = 'benchmarks/martian-wide-bench.json';
const MARTIAN = 'benchmarks/martian-bench.json';

function price(args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      status: failure.status ?? 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
    };
  }
}

describe('a device is priced on the rows both committed artifacts declare', () => {
  it('prices the wide lane set against the banked reviewer artifact from the two files alone', () => {
    const run = price(['--base', REVIEWER, '--device', WIDE]);
    expect(run.status).toBe(0);
    const verdict = JSON.parse(run.stdout) as {
      base: string;
      device: string;
      varied: string[];
      ignoredDispatchEntailed: string[];
      pullRequests: number;
      coverage: { base: number; device: number; both: number };
      pValue: number;
      codeDefect: { base: number; device: number; delta: number };
      f1: { base: number; device: number; delta: number };
      pairing: string;
      driftCaveat: string | null;
    };
    expect(verdict.base).toBe(REVIEWER);
    expect(verdict.device).toBe(WIDE);
    expect(verdict.varied).toEqual(['laneSet']);
    expect(verdict.ignoredDispatchEntailed).toEqual([]);
    expect(verdict.pullRequests).toBe(50);
    expect(verdict.coverage).toEqual({ base: 82, device: 80, both: 66 });
    expect(verdict.pValue).toBeCloseTo(0.8555, 4);
    expect(verdict.codeDefect).toEqual({ base: 59, device: 56, delta: -3 });
    expect(verdict.f1.base).toBe(0.2794);
    expect(verdict.f1.device).toBe(0.2783);
    expect(verdict.f1.delta).toBeCloseTo(-0.0011, 6);
    expect(verdict.pairing).toBe('cross-dispatch');
    // **A cross-day delta is never printed as a paired result**: the caveat names the measured drift it is read against.
    expect(verdict.driftCaveat).toContain('measured 0.07 F1 same-configuration day-to-day drift');
    expect(verdict.driftCaveat).toContain('not the within-run McNemar');
  });

  it('labels the same pairing as within-dispatch and drops the cross-dispatch caveat', () => {
    const run = price(['--base', REVIEWER, '--device', WIDE, '--dispatch', 'same']);
    expect(run.status).toBe(0);
    const verdict = JSON.parse(run.stdout) as { pairing: string; driftCaveat: string | null };
    expect(verdict.pairing).toBe('within-dispatch');
    expect(verdict.driftCaveat).toBeNull();
  });

  it('refuses a pair that differs in more than the device key, an undeclared ignore, and a key it does not switch', () => {
    const more = price(['--base', REVIEWER, '--device', MARTIAN]);
    expect(more.status).toBe(1);
    expect(more.stderr).toContain('must differ from its banked arm only in laneSet; received [');
    expect(more.stdout).toBe('');

    const ignored = price(['--base', REVIEWER, '--device', WIDE, '--ignore', 'profile']);
    expect(ignored.status).toBe(1);
    expect(ignored.stderr).toContain('only dispatch-entailed keys may be ignored');

    const otherKey = price(['--base', REVIEWER, '--device', WIDE, '--device-key', 'synthesis']);
    expect(otherKey.status).toBe(1);
    expect(otherKey.stderr).toContain(
      'must differ from its banked arm only in synthesis; received ["laneSet"]',
    );
  });

  it('exits 2 with the usage line for missing arguments and refuses a malformed dispatch or ignore flag', () => {
    const bare = price([]);
    expect(bare.status).toBe(2);
    expect(bare.stderr).toContain('usage: node scripts/lib/device-price.mjs --base');
    const dispatch = price(['--base', REVIEWER, '--device', WIDE, '--dispatch', 'sideways']);
    expect(dispatch.status).toBe(2);
    expect(dispatch.stderr).toContain('--dispatch must be same or cross, not "sideways"');
    const ignore = price(['--base', REVIEWER, '--device', WIDE, '--ignore']);
    expect(ignore.status).toBe(2);
    expect(ignore.stderr).toContain('--ignore needs a configuration key');
  });
});
