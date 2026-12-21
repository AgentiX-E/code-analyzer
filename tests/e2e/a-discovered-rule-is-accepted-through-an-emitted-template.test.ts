// @code-analyzer/cli E2E — R-303 user story: a reviewer lists candidates from a real Spock
// `where:` table, emits a decisions template, feeds the untouched template back (no rule, no
// verdict), then edits one entry to `accepted` and gets the grounded counterexample from the real
// CLI gate. Source, spec, test and template are files in a temporary directory; no mocks.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { executeFormalDiscover } from '../../packages/cli/src/commands/formal-discover.js';

import type { FormalCommandIo } from '../../packages/cli/src/commands/formal.js';

const ROOT = resolve(__dirname, '../..');
const SOURCE = readFileSync(
  resolve(ROOT, 'benchmarks/formal-fixtures/payment-double-charge.groovy'),
  'utf8',
);
const SPOCK_TEST = [
  'class PaymentSpec extends Specification {',
  '    def "never reaches a forbidden state"() {',
  '        when:',
  '        payment.transition("event")',
  '',
  '        then:',
  '        payment.state != forbidden',
  '',
  '        where:',
  '        forbidden | note',
  '        "DONE"    | "terminal"',
  '        "PAYING"  | "active"',
  '    }',
  '}',
  '',
].join('\n');

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function run(
  specPath: string,
  options: { decisions?: string; emitTemplate?: string; format?: string },
): { out: string; err: string; code: number | undefined } {
  let out = '';
  let err = '';
  let code: number | undefined;
  const io: FormalCommandIo = {
    exists: (path) => existsSync(path),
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

interface DiscoverJson {
  schema: string;
  ok: boolean;
  exitCode: number;
  candidates: { id: string; line: number; forbidden: string[]; anchor: string }[];
  accepted: string[];
  rejected: string[];
  undecided: string[];
  verdictKind?: string;
  verdict?: {
    kind: string;
    violations: { invariantId: string; counterexample: string[] }[];
  };
}

describe('a Spock table candidate is accepted through an emitted decisions template', () => {
  it('lists, emits, re-feeds untouched, then grounds the accepted rule', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ca-template-'));
    dirs.push(dir);
    const sourcePath = join(dir, 'payment.groovy');
    const testPath = join(dir, 'PaymentSpec.groovy');
    const specPath = join(dir, 'spec.json');
    const templatePath = join(dir, 'decisions.template.json');
    writeFileSync(sourcePath, SOURCE, 'utf8');
    writeFileSync(testPath, SPOCK_TEST, 'utf8');
    writeFileSync(
      specPath,
      JSON.stringify({
        schema: 'code-analyzer/formal-spec/1',
        machine: 'payment-flow',
        file: 'payment.groovy',
        sourcePath,
        testPath,
        language: 'groovy',
        initial: 'IDLE',
        invariants: [],
        invariantSentences: {},
        toolName: 'code-analyzer',
        toolVersion: '1.0.0',
      }),
      'utf8',
    );

    // 1. Listing: the where table binds two forbidden states on the assertion line.
    const listed = run(specPath, { format: 'json' });
    expect(listed.err).toBe('');
    expect(listed.code).toBe(0);
    const listing = JSON.parse(listed.out) as DiscoverJson;
    expect(listing.schema).toBe('code-analyzer/formal-discover/1');
    expect(listing.candidates).toHaveLength(2);
    expect(listing.candidates.map((candidate) => candidate.line)).toEqual([7, 7]);
    expect(listing.candidates.map((candidate) => candidate.forbidden[0]).sort()).toEqual([
      'DONE',
      'PAYING',
    ]);
    expect(listing.undecided).toHaveLength(2);
    expect(listing.verdictKind).toBeUndefined();
    const doneId = listing.candidates.find((candidate) => candidate.forbidden[0] === 'DONE')!.id;
    const payingId = listing.candidates.find(
      (candidate) => candidate.forbidden[0] === 'PAYING',
    )!.id;

    // 2. Emit the template, then feed it back untouched: every entry is recorded but undecided.
    const emitted = run(specPath, { emitTemplate: templatePath, format: 'json' });
    expect(emitted.code).toBe(0);
    expect(existsSync(templatePath)).toBe(true);
    const template = JSON.parse(readFileSync(templatePath, 'utf8')) as {
      schema: string;
      decisions: Record<string, string>;
      candidates: { id: string }[];
    };
    expect(template.schema).toBe('code-analyzer/formal-decisions/1');
    expect(template.candidates).toHaveLength(2);
    expect(template.decisions).toEqual({ [doneId]: 'undecided', [payingId]: 'undecided' });

    const untouched = run(specPath, { decisions: templatePath, format: 'json' });
    expect(untouched.code).toBe(0);
    const untouchedJson = JSON.parse(untouched.out) as DiscoverJson;
    expect(untouchedJson.accepted).toEqual([]);
    expect(untouchedJson.undecided).toEqual(expect.arrayContaining([doneId, payingId]));
    expect(untouchedJson.verdictKind).toBeUndefined();

    // 3. Accept DONE and reject PAYING: the counterexample is replayed against the source bytes.
    template.decisions = { [doneId]: 'accepted', [payingId]: 'rejected' };
    writeFileSync(templatePath, JSON.stringify(template, null, 2), 'utf8');
    const accepted = run(specPath, { decisions: templatePath, format: 'json' });
    expect(accepted.code).toBe(2);
    const acceptedJson = JSON.parse(accepted.out) as DiscoverJson;
    expect(acceptedJson.accepted).toEqual([doneId]);
    expect(acceptedJson.rejected).toEqual([payingId]);
    expect(acceptedJson.verdictKind).toBe('confirmed-finding');
    const violation = acceptedJson.verdict?.violations.find(
      (item) => item.invariantId === `Inv-${doneId.slice(0, 12)}`,
    );
    expect(violation?.counterexample[0]).toBe('IDLE');
    expect(violation?.counterexample.at(-1)).toBe('DONE');

    // 4. Emitting again preserves the recorded decisions instead of resetting them.
    const secondTemplatePath = join(dir, 'decisions.second.json');
    const reEmitted = run(specPath, {
      decisions: templatePath,
      emitTemplate: secondTemplatePath,
      format: 'json',
    });
    expect(reEmitted.code).toBe(2);
    const reEmittedTemplate = JSON.parse(readFileSync(secondTemplatePath, 'utf8')) as {
      decisions: Record<string, string>;
    };
    expect(reEmittedTemplate.decisions).toEqual({ [doneId]: 'accepted', [payingId]: 'rejected' });

    // 5. Reject both: no rule and no verdict, exit 0.
    template.decisions = { [doneId]: 'rejected', [payingId]: 'rejected' };
    writeFileSync(templatePath, JSON.stringify(template), 'utf8');
    const rejected = run(specPath, { decisions: templatePath, format: 'json' });
    expect(rejected.code).toBe(0);
    expect(JSON.parse(rejected.out)).toMatchObject({
      ok: true,
      exitCode: 0,
      accepted: [],
      rejected: expect.arrayContaining([doneId, payingId]) as string[],
    });
    expect(JSON.parse(rejected.out)).not.toHaveProperty('verdictKind');
  });
});
