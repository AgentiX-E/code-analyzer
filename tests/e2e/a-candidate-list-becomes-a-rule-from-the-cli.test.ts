// @code-analyzer/cli E2E — R-302 user story: a reviewer lists invariant candidates proposed by a
// test file, accepts exactly one of them by id, gets the grounded counterexample, and watches the
// same rule hold after the source is repaired.
//
// The test writes real files into a temporary directory and drives the real `formal discover`
// action. No mocks: the source, the test file, the spec and the decision table are files on disk.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { executeFormalDiscover } from '../../packages/cli/src/commands/formal-discover.js';

import type { FormalCommandIo } from '../../packages/cli/src/commands/formal.js';

const ROOT = resolve(__dirname, '../..');
const SOURCE = readFileSync(
  resolve(ROOT, 'benchmarks/formal-fixtures/payment-double-charge.ts'),
  'utf8',
);
const TEST = readFileSync(resolve(ROOT, 'benchmarks/spec-fixtures/forbids-done.test.ts'), 'utf8');

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function run(
  specPath: string,
  options: { decisions?: string; format?: string },
): { out: string; err: string; code: number | undefined } {
  let out = '';
  let err = '';
  let code: number | undefined;
  const io: FormalCommandIo = {
    exists: (path) => {
      try {
        readFileSync(path);
        return true;
      } catch {
        return false;
      }
    },
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, bytes) => writeFileSync(path, bytes, 'utf8'),
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    exit: (value) => {
      code = value;
    },
  };
  executeFormalDiscover(specPath, options, io);
  return { out, err, code };
}

describe('a test assertion becomes a verified rule only through an accepted candidate id', () => {
  it('lists, verifies accepted rules, flips to holds after repair and refuses bad decisions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ca-discover-'));
    dirs.push(dir);
    const sourcePath = join(dir, 'payment.ts');
    const testPath = join(dir, 'payment.test.ts');
    const specPath = join(dir, 'spec.json');
    const decisionsPath = join(dir, 'decisions.json');

    writeFileSync(sourcePath, SOURCE, 'utf8');
    writeFileSync(testPath, TEST, 'utf8');
    writeFileSync(
      specPath,
      JSON.stringify({
        schema: 'code-analyzer/formal-spec/1',
        machine: 'payment-flow',
        file: 'payment.ts',
        sourcePath,
        testPath,
        language: 'typescript',
        initial: 'idle',
        invariants: [],
        invariantSentences: {},
        toolName: 'code-analyzer',
        toolVersion: '1.0.0',
      }),
      'utf8',
    );

    // 1. Listing only: one candidate, three states of the machine, no verdict yet.
    const listed = run(specPath, { format: 'json' });
    expect(listed.err).toBe('');
    expect(listed.code).toBe(0);
    const listing = JSON.parse(listed.out) as {
      schema: string;
      ok: boolean;
      exitCode: number;
      candidates: { id: string; line: number; forbidden: string[]; testFile: string }[];
      accepted: string[];
      undecided: string[];
      verdictKind?: string;
    };
    expect(listing.schema).toBe('code-analyzer/formal-discover/1');
    expect(listing.ok).toBe(true);
    expect(listing.exitCode).toBe(0);
    expect(listing.candidates).toHaveLength(1);
    expect(listing.candidates[0]).toMatchObject({
      testFile: testPath,
      line: 5,
      forbidden: ['done'],
    });
    expect(listing.accepted).toEqual([]);
    expect(listing.undecided).toEqual([listing.candidates[0]!.id]);
    expect(listing.verdictKind).toBeUndefined();

    // 2. Accepting the candidate by id produces the grounded counterexample.
    writeFileSync(
      decisionsPath,
      JSON.stringify({ decisions: { [listing.candidates[0]!.id]: 'accepted' } }),
      'utf8',
    );
    const accepted = run(specPath, { decisions: decisionsPath, format: 'json' });
    expect(accepted.code).toBe(2);
    const decided = JSON.parse(accepted.out) as {
      accepted: string[];
      verdictKind: string;
      verdict: { violations: { counterexample: string[] }[] };
    };
    expect(decided.accepted).toEqual([listing.candidates[0]!.id]);
    expect(decided.verdictKind).toBe('confirmed-finding');
    expect(decided.verdict.violations[0]?.counterexample).toEqual(['idle', 'paying', 'done']);

    // 3. Repairing the source so `done` is unreachable flips the same accepted rule to holds.
    const repaired = SOURCE.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'paying'; break;",
    );
    expect(repaired).not.toBe(SOURCE);
    writeFileSync(sourcePath, repaired, 'utf8');
    const held = run(specPath, { decisions: decisionsPath, format: 'json' });
    expect(held.code).toBe(0);
    expect(JSON.parse(held.out)).toMatchObject({ ok: true, verdictKind: 'holds' });

    // 4. A decision table that names an unknown id is refused, not ignored.
    writeFileSync(decisionsPath, JSON.stringify({ unknown: 'accepted' }), 'utf8');
    const refused = run(specPath, { decisions: decisionsPath, format: 'text' });
    expect(refused.code).toBe(1);
    expect(refused.out).toContain('ERROR: decisions:');
    expect(refused.out).toContain('unknown candidate');
  });
});
