// The user story: a maintainer who wants the teaching corpus to stay true runs the shipped verifier over the
// committed corpus. The tool fetches each repository at its pinned commit (never a branch tip), re-checks every
// gold line and anchor, re-derives the record byte for byte, accepts that record, refuses one whose numbers moved,
// refuses a corpus whose anchor no longer sits on its line, and refuses malformed input before touching the network.
//
// **This is an end-to-end case, not a library test.** It spawns `scripts/learn-golden-corpus.mjs` as a process over
// the real fixture and the real pinned GitHub repositories, then reads stdout, stderr, the exit status and the
// record the process re-derived. The checkout directory is then inspected with git itself, so a fetch that reported
// success without checking out the pin cannot pass.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'learn-golden-corpus.mjs');
const RECORD = join(ROOT, 'benchmarks', 'learn-golden-corpus.json');
const CORPUS = join(ROOT, 'tests', 'fixtures', 'learn-golden', 'corpus.json');
const scratch = mkdtempSync(join(tmpdir(), 'learn-golden-e2e-'));
const cache = join(scratch, 'cache');

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

interface ReportedRecord {
  version: string;
  corpus: {
    path: string;
    bytes: number;
    sha256: string;
    questions: { citation: number; quiz: number };
  };
  repositories: { id: string; commit: string; tree: string; files: number }[];
  checks: { citation: number; quiz: number; anchors: number };
}

function run(args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function gitOutput(args: readonly string[]): string {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

describe('the golden teaching corpus is verified through the CLI', () => {
  it('fetches the three pinned commits, checks 108 gold lines and re-derives the committed record', () => {
    const committed = JSON.parse(readFileSync(RECORD, 'utf8')) as ReportedRecord;
    const result = run(['--cache', cache, '--json']);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout.endsWith('\n')).toBe(true);
    const reported = JSON.parse(result.stdout) as ReportedRecord;
    expect(reported).toEqual(committed);
    expect(reported.version).toBe('learn-golden-corpus-v1');
    expect(reported.checks).toEqual({ citation: 100, quiz: 8, anchors: 108 });
    expect(reported.corpus.questions).toEqual({ citation: 100, quiz: 8 });

    // **The checkout is the pin, read with git rather than trusted from the JSON**: each cache directory is a real
    // checkout whose HEAD and tree equal the committed record.
    for (const repository of reported.repositories) {
      const directory = join(cache, repository.id);
      expect(existsSync(directory)).toBe(true);
      expect(gitOutput(['-C', directory, 'rev-parse', 'HEAD'])).toBe(repository.commit);
      expect(gitOutput(['-C', directory, 'rev-parse', 'HEAD^{tree}'])).toBe(repository.tree);
      expect(
        gitOutput(['-C', directory, 'ls-files'])
          .split('\n')
          .filter((line) => line.length > 0),
      ).toHaveLength(repository.files);
    }
    // **A gold line the record names is on disk at the pinned commit**: the first citation question of each
    // repository opens to its anchor.
    const corpus = JSON.parse(readFileSync(CORPUS, 'utf8')) as {
      citationQuestions: {
        repository: string;
        gold: { filePath: string; line: number; anchor: string };
      }[];
    };
    for (const repository of reported.repositories) {
      const question = corpus.citationQuestions.find(
        (candidate) => candidate.repository === repository.id,
      );
      expect(question).toBeDefined();
      const lines = readFileSync(join(cache, repository.id, question!.gold.filePath), 'utf8').split(
        '\n',
      );
      expect(lines[question!.gold.line - 1]).toContain(question!.gold.anchor);
    }
  }, 120_000);

  it('accepts the committed record and refuses a tampered record or a moved anchor', () => {
    const accepted = run(['--cache', cache, '--check', RECORD]);
    expect(accepted.status).toBe(0);
    expect(accepted.stderr).toBe('');
    expect(accepted.stdout).toContain(
      'benchmarks/learn-golden-corpus.json matches the corpus and the pins byte for byte',
    );

    const tampered = join(scratch, 'tampered-record.json');
    writeFileSync(
      tampered,
      readFileSync(RECORD, 'utf8').replace('"anchors": 108', '"anchors": 107'),
      'utf8',
    );
    const drifted = run(['--cache', cache, '--check', tampered]);
    expect(drifted.status).toBe(1);
    expect(drifted.stderr).toContain('differs from the corpus and the pins re-derive');

    const absentRecord = run(['--cache', cache, '--check', join(scratch, 'no-such-record.json')]);
    expect(absentRecord.status).toBe(1);
    expect(absentRecord.stderr).toContain('does not exist');

    // **A moved anchor is a failed gold line, named by question id**, which is the acceptance rule of S13.
    const movedCorpus = join(scratch, 'moved-corpus.json');
    writeFileSync(
      movedCorpus,
      readFileSync(CORPUS, 'utf8').replace(
        'export function planTour',
        'export function planTourRenamed',
      ),
      'utf8',
    );
    const moved = run(['--corpus', movedCorpus, '--cache', cache]);
    expect(moved.status).toBe(1);
    expect(moved.stderr).toContain('1 failure(s)');
    expect(moved.stderr).toContain('cq-001 (code-analyzer): line 412');
    expect(moved.stderr).toContain('does not contain "export function planTourRenamed"');
  }, 60_000);

  it('refuses malformed input before touching the network', () => {
    const unknown = run(['--nope']);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('unknown option "--nope"');

    for (const flag of ['--corpus', '--cache', '--out', '--check']) {
      const missing = run([flag]);
      expect(missing.status).toBe(1);
      expect(missing.stderr).toContain(`${flag} needs a path`);
    }

    const absentCorpus = run(['--corpus', join(scratch, 'absent-corpus.json'), '--cache', cache]);
    expect(absentCorpus.status).toBe(1);
    expect(absentCorpus.stderr).toContain('ENOENT');

    const invalid = join(scratch, 'invalid-corpus.json');
    writeFileSync(invalid, '{"version": 2}', 'utf8');
    const wrongShape = run(['--corpus', invalid, '--cache', cache]);
    expect(wrongShape.status).toBe(1);
    expect(wrongShape.stderr).toContain('failed its own shape');
    expect(wrongShape.stderr).toContain('corpus.version must be 1');
  }, 60_000);
});
