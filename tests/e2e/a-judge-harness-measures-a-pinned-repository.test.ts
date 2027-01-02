// The user story: a maintainer who changed the teaching template runs the shipped judge harness over a pinned
// repository and reads a measurement that is (1) real - every persona tour was planned, rendered and judged against
// the checkout's own lines - and (2) reproducible - a second run produces the same bytes, so a published record can
// be re-derived on a cold runner. The maintainer also expects the harness to refuse an unknown repository without
// writing a part, and to leave the checkout it measured untouched.
//
// **This is an end-to-end case, not a library test.** It spawns `scripts/learn-judge.ts` as a process over the real
// corpus and the real pinned SeeCode checkout, then reads stdout, stderr, the exit status and the part file the
// process wrote. Git itself confirms the checkout is still the pin and still clean after the measurement.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'learn-judge.ts');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const CORPUS = join(ROOT, 'tests', 'fixtures', 'learn-golden', 'corpus.json');
const scratch = mkdtempSync(join(tmpdir(), 'learn-judge-e2e-'));
const cache = join(scratch, 'cache');

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

interface CorpusShape {
  repositories: { id: string; commit: string }[];
  citationQuestions: { id: string; repository: string }[];
  quizQuestions: { id: string; repository: string }[];
}

interface PartShape {
  id: string;
  commit: string;
  nodes: number;
  retrieval: { total: number; fileAt1: number; fileAt3: number; spanAt3: number; lineAt3: number };
  tours: Record<
    string,
    { steps: number; facts: number; quizzes: number; shape: boolean; deterministic: boolean }
  >;
  quiz: { total: number; covered: number; items: { id: string; fileCited: boolean }[] };
  judge: {
    stepsJudged: number;
    repeatRange: number;
    checksPassed: number;
    checksTotal: number;
    failures: { step: string; check: string }[];
  };
  faithfulness: { citations: number; resolved: number };
  persona: { pairs: number; wins: number; losses: number; ties: number };
}

function run(args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(TSX, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 240_000,
    env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function gitOutput(args: readonly string[]): string {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout;
}

describe('the judge harness measures a pinned repository through its CLI', () => {
  const corpus = JSON.parse(readFileSync(CORPUS, 'utf8')) as CorpusShape;
  const pinned = corpus.repositories.find((repository) => repository.id === 'seecode')!;
  const citationQuestions = corpus.citationQuestions.filter(
    (question) => question.repository === 'seecode',
  ).length;
  const quizQuestions = corpus.quizQuestions.filter(
    (question) => question.repository === 'seecode',
  ).length;

  let firstPart = '';
  const partPath = join(scratch, 'seecode-a.json');

  it('measures seecode into a part whose tours, judge and pairs are real and deterministic', () => {
    const first = run(['--repo', 'seecode', '--cache', cache, '--part', partPath, '--json']);
    expect(first.status).toBe(0);
    expect(existsSync(partPath)).toBe(true);
    firstPart = readFileSync(partPath, 'utf8');
    // **One part, two readers**: the process prints the same JSON it wrote, so a caller can pipe it.
    expect(first.stdout).toBe(firstPart);
    const part = JSON.parse(firstPart) as PartShape;

    // The part names the pin it measured, and git confirms the cache holds that commit.
    expect(part.id).toBe('seecode');
    expect(part.commit).toBe(pinned.commit);
    expect(gitOutput(['-C', join(cache, 'seecode'), 'rev-parse', 'HEAD']).trim()).toBe(
      pinned.commit,
    );

    // **The measurement is over the repository, not over an empty graph or an empty question list.**
    expect(part.nodes).toBeGreaterThan(0);
    expect(part.retrieval.total).toBe(citationQuestions);
    expect(part.retrieval.fileAt1).toBeLessThanOrEqual(part.retrieval.fileAt3);
    expect(part.retrieval.spanAt3).toBeLessThanOrEqual(part.retrieval.fileAt3);
    expect(part.retrieval.fileAt3).toBeLessThanOrEqual(part.retrieval.total);

    // Every persona planned a well-shaped tour twice and got the same plan both times.
    expect(Object.keys(part.tours).sort()).toEqual(['agent', 'junior', 'lead', 'pm']);
    for (const tour of Object.values(part.tours)) {
      expect(tour.steps).toBeGreaterThanOrEqual(5);
      expect(tour.steps).toBeLessThanOrEqual(15);
      expect(tour.facts).toBeGreaterThanOrEqual(tour.steps);
      expect(tour.shape).toBe(true);
      expect(tour.deterministic).toBe(true);
    }

    // The judge ran over every step of every persona and found every mechanical check true.
    const steps = Object.values(part.tours).reduce((total, tour) => total + tour.steps, 0);
    expect(part.judge.stepsJudged).toBe(steps);
    expect(part.judge.repeatRange).toBe(0);
    expect(part.judge.checksTotal).toBe(steps * 25);
    expect(part.judge.checksPassed).toBe(part.judge.checksTotal);
    expect(part.judge.failures).toEqual([]);
    expect(part.faithfulness.citations).toBeGreaterThan(0);
    expect(part.faithfulness.resolved).toBe(part.faithfulness.citations);

    // The quiz list is the corpus's own list, and the pairs are four personas by five positions.
    expect(part.quiz.total).toBe(quizQuestions);
    expect(part.quiz.items).toHaveLength(quizQuestions);
    expect(part.persona.pairs).toBe(20);
    expect(part.persona.wins + part.persona.losses + part.persona.ties).toBe(20);

    // **Measuring left nothing behind**: the checkout is still the pin and has no modified tracked file.
    expect(gitOutput(['-C', join(cache, 'seecode'), 'status', '--porcelain'])).toBe('');
  }, 240_000);

  it('writes the same bytes on a second run so a record re-derives at temperature zero', () => {
    const secondPath = join(scratch, 'seecode-b.json');
    const second = run(['--repo', 'seecode', '--cache', cache, '--part', secondPath]);
    expect(second.status).toBe(0);
    expect(readFileSync(secondPath, 'utf8')).toBe(firstPart);
  }, 240_000);

  it('refuses an unknown repository without writing a part', () => {
    const missing = join(scratch, 'unknown.json');
    const result = run(['--repo', 'not-a-repository', '--cache', cache, '--part', missing]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('No repository "not-a-repository" in');
    expect(existsSync(missing)).toBe(false);
  });

  it('prints the usage block and exits zero on --help', () => {
    const result = run(['--help']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage:');
    expect(result.stdout).toContain('--require-gates');
  });
});
