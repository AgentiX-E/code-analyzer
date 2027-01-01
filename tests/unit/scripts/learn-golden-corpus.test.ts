// **The golden teaching corpus is pinned, structural and checkable line by line.**
//
// S13 of the teach-and-draw plan asks for three real repositories pinned by commit, 100 citation questions whose
// answer is a gold `file:line`, and 8 canonical quiz questions. This suite holds the committed corpus to that shape
// and exercises every rule of `scripts/learn-golden-corpus.mjs`: the structural validator refuses one malformed
// corpus at a time, the checkout routine fetches by commit SHA and reuses only a directory already at the pin, the
// gold-line check names the question whose anchor moved, and the record re-derives byte for byte from the corpus and
// the pins. The network fetch itself is driven as a process in `a-teaching-corpus-is-pinned-and-cited.test.ts`.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  buildRecord,
  checkoutState,
  CORPUS_REQUIREMENTS,
  DEFAULT_CORPUS_PATH,
  defaultCacheRoot,
  defaultRun,
  ensureCheckout,
  loadCorpus,
  RECORD_VERSION,
  validateCorpus,
  verifyGoldenCorpus,
  verifyQuestions,
  verifyRepository,
} from '../../../scripts/learn-golden-corpus.mjs';
import type {
  CommandRunner,
  GoldenCorpus,
  GoldenRecord,
  GoldenRepository,
} from '../../../scripts/learn-golden-corpus.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const CORPUS_FILE = join(ROOT, DEFAULT_CORPUS_PATH);
const RECORD_FILE = join(ROOT, 'benchmarks', 'learn-golden-corpus.json');
const scratch = mkdtempSync(join(tmpdir(), 'learn-golden-corpus-test-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const committed = (): GoldenCorpus => loadCorpus(CORPUS_FILE).corpus;
const committedRecord = (): GoldenRecord =>
  JSON.parse(readFileSync(RECORD_FILE, 'utf8')) as GoldenRecord;
const mutated = (mutate: (corpus: GoldenCorpus) => void): GoldenCorpus => {
  const corpus = structuredClone(committed());
  mutate(corpus);
  return corpus;
};
const hasProblem = (problems: readonly string[], fragment: string): boolean =>
  problems.some((problem) => problem.includes(fragment));

/** A real temp directory under this file's scratch root. */
function scratchDir(name: string): string {
  const directory = join(scratch, name);
  mkdirSync(directory, { recursive: true });
  return directory;
}

/** A runner that answers from a table and records every call. */
function stubRun(answers: (args: readonly string[], cwd: string | undefined) => string): {
  calls: { args: readonly string[]; cwd: string | undefined }[];
  run: CommandRunner;
} {
  const calls: { args: readonly string[]; cwd: string | undefined }[] = [];
  const run: CommandRunner = (_command, args, cwd) => {
    calls.push({ args: [...args], cwd });
    return answers(args, cwd);
  };
  return { calls, run };
}

/** Which pinned repository a cache directory inside this file's scratch root belongs to. */
function pinnedRepositoryAt(corpus: GoldenCorpus, directory: string): GoldenRepository | undefined {
  return corpus.repositories.find((repository) => directory.endsWith(`/${repository.id}`));
}

/** A readText that materialises every anchor of the committed corpus at its gold line. */
function materialisedReader(corpus: GoldenCorpus): (directory: string, filePath: string) => string {
  const files = new Map<string, Map<number, string>>();
  for (const question of [...corpus.citationQuestions, ...corpus.quizQuestions]) {
    const record = 'gold' in question ? question.gold : question.evidence;
    const key = `${question.repository}|${record.filePath}`;
    const lines = files.get(key) ?? new Map<number, string>();
    lines.set(record.line, record.anchor);
    files.set(key, lines);
  }
  return (_directory, filePath) => {
    const key = [...files.keys()].find((candidate) => candidate.endsWith(`|${filePath}`));
    const lines = key === undefined ? undefined : files.get(key);
    if (lines === undefined) return '';
    const length = Math.max(...lines.keys());
    const text = Array.from(
      { length },
      (_unused, index) => lines.get(index + 1) ?? `line ${String(index + 1)}`,
    );
    return text.join('\n');
  };
}

describe('the committed golden corpus', () => {
  it('pins three real repositories and asks 100 citation questions plus 8 quiz questions', () => {
    const corpus = committed();
    expect(validateCorpus(corpus)).toEqual([]);
    expect(corpus.repositories.map((repository) => repository.id)).toEqual([
      'code-analyzer',
      'understand-anything',
      'seecode',
    ]);
    for (const repository of corpus.repositories) {
      expect(repository.url).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/u);
      expect(repository.commit).toMatch(/^[0-9a-f]{40}$/u);
      expect(repository.tree).toMatch(/^[0-9a-f]{40}$/u);
      expect(repository.files).toBeGreaterThan(0);
      expect(repository.license).toBe('MIT');
    }
    expect(new Set(corpus.repositories.map((repository) => repository.commit)).size).toBe(3);
    expect(corpus.citationQuestions).toHaveLength(CORPUS_REQUIREMENTS.citationQuestions);
    expect(corpus.quizQuestions).toHaveLength(CORPUS_REQUIREMENTS.quizQuestions);
    expect(corpus.citationQuestions.map((question) => question.id)).toEqual(
      Array.from({ length: 100 }, (_unused, index) => `cq-${String(index + 1).padStart(3, '0')}`),
    );
    expect(corpus.quizQuestions.map((question) => question.id)).toEqual(
      Array.from({ length: 8 }, (_unused, index) => `qz-${String(index + 1).padStart(3, '0')}`),
    );
    const counts = { 'code-analyzer': 0, 'understand-anything': 0, seecode: 0 };
    for (const question of corpus.citationQuestions) {
      counts[question.repository as keyof typeof counts] += 1;
      expect(question.question.trimEnd().endsWith('?')).toBe(true);
      expect(question.question).not.toContain(question.gold.filePath);
      expect(question.gold.anchor.length).toBeGreaterThanOrEqual(
        CORPUS_REQUIREMENTS.minAnchorLength,
      );
    }
    expect(counts).toEqual(corpus.citationCounts);
    expect(counts).toEqual({ 'code-analyzer': 34, 'understand-anything': 33, seecode: 33 });
    const quizCounts = { 'code-analyzer': 0, 'understand-anything': 0, seecode: 0 };
    for (const question of corpus.quizQuestions) {
      quizCounts[question.repository as keyof typeof quizCounts] += 1;
      expect(question.answer.trim().length).toBeGreaterThan(0);
    }
    expect(quizCounts).toEqual({ 'code-analyzer': 3, 'understand-anything': 3, seecode: 2 });
    const goldKeys = new Set(
      corpus.citationQuestions.map(
        (question) =>
          `${question.repository}|${question.gold.filePath}|${String(question.gold.line)}`,
      ),
    );
    expect(goldKeys.size).toBe(100);
  });

  it('has a committed record that names the corpus digest, the pins and what was checked', () => {
    const bytes = readFileSync(CORPUS_FILE);
    const record = committedRecord();
    expect(record.version).toBe(RECORD_VERSION);
    expect(record.corpus.path).toBe(DEFAULT_CORPUS_PATH);
    expect(record.corpus.bytes).toBe(bytes.length);
    expect(record.corpus.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(record.corpus.questions).toEqual({ citation: 100, quiz: 8 });
    const corpus = committed();
    expect(record.repositories).toEqual(
      corpus.repositories.map((repository) => ({
        id: repository.id,
        commit: repository.commit,
        tree: repository.tree,
        files: repository.files,
        citationQuestions: corpus.citationQuestions.filter(
          (question) => question.repository === repository.id,
        ).length,
        quizQuestions: corpus.quizQuestions.filter(
          (question) => question.repository === repository.id,
        ).length,
      })),
    );
    expect(record.corpus.snapshot).toBe('live');
    expect(record.checks).toEqual({ citation: 100, quiz: 8, anchors: 108 });
  });
});

describe('validateCorpus refuses one malformed corpus at a time', () => {
  it('refuses a document that is not an object, a wrong version and missing provenance', () => {
    expect(validateCorpus(null)).toEqual(['corpus must be an object']);
    expect(validateCorpus([])).toEqual(['corpus must be an object']);
    expect(
      validateCorpus(mutated((corpus) => ((corpus as { version: number }).version = 2))),
    ).toEqual(['corpus.version must be 1']);
    const missingProvenance = mutated((corpus) => {
      delete (corpus as { provenance?: unknown }).provenance;
    });
    expect(
      hasProblem(validateCorpus(missingProvenance), 'corpus.provenance must be an object'),
    ).toBe(true);
    const blankDescription = mutated((corpus) => {
      (corpus.provenance as { description: string }).description = '  ';
    });
    expect(validateCorpus(blankDescription)).toEqual([
      'corpus.provenance.description must be a non-empty string',
    ]);
  });

  it('refuses a repository list with the wrong length or a malformed pin', () => {
    const short = mutated((corpus) => {
      (corpus.repositories as unknown[]).pop();
    });
    expect(hasProblem(validateCorpus(short), 'must hold 3 repositories, found 2')).toBe(true);

    const cases: [string, (repository: Record<string, unknown>) => void, string][] = [
      [
        'non-object',
        (repository) => {
          (repository as { id?: unknown }).id = 7;
        },
        'id must be a lowercase slug',
      ],
      [
        'bad id',
        (repository) => {
          repository['id'] = 'Bad_ID';
        },
        'id must be a lowercase slug',
      ],
      [
        'duplicate id',
        (repository) => {
          repository['id'] = 'seecode';
        },
        'is declared twice',
      ],
      [
        'url',
        (repository) => {
          repository['url'] = 'http://example.com/x.git';
        },
        'url must be an https GitHub URL',
      ],
      [
        'commit',
        (repository) => {
          repository['commit'] = 'abc123';
        },
        'commit must be a 40-character lowercase hex SHA',
      ],
      [
        'tree',
        (repository) => {
          repository['tree'] = 'xyz';
        },
        'tree must be a 40-character lowercase hex SHA',
      ],
      [
        'license',
        (repository) => {
          repository['license'] = '';
        },
        'license must be a non-empty string',
      ],
      [
        'files',
        (repository) => {
          repository['files'] = 0;
        },
        'files must be a positive integer',
      ],
    ];
    for (const [label, mutate, fragment] of cases) {
      const corpus = mutated((draft) =>
        mutate(draft.repositories[1] as unknown as Record<string, unknown>),
      );
      expect(hasProblem(validateCorpus(corpus), fragment), label).toBe(true);
    }
    const notObject = mutated((corpus) => {
      (corpus.repositories as unknown[])[0] = 'code-analyzer';
    });
    expect(hasProblem(validateCorpus(notObject), 'repositories[0] must be an object')).toBe(true);
  });

  it('refuses citation questions whose id, repository, wording or gold record is wrong', () => {
    const notObject = mutated((corpus) => {
      (corpus.citationQuestions as unknown[])[0] = null;
    });
    expect(hasProblem(validateCorpus(notObject), 'citationQuestions[0] must be an object')).toBe(
      true,
    );

    const wrongId = mutated((corpus) => {
      (corpus.citationQuestions[0] as { id: string }).id = 'cq-999';
    });
    expect(validateCorpus(wrongId)).toContain('citationQuestions[0].id must be cq-001');

    const unlisted = mutated((corpus) => {
      (corpus.citationQuestions[0] as { repository: string }).repository = 'somewhere-else';
    });
    expect(hasProblem(validateCorpus(unlisted), 'must name a pinned repository')).toBe(true);

    const statement = mutated((corpus) => {
      (corpus.citationQuestions[0] as { question: string }).question = 'Where is planTour defined';
    });
    expect(hasProblem(validateCorpus(statement), 'must be a question ending in ?')).toBe(true);

    const namesPath = mutated((corpus) => {
      const question = corpus.citationQuestions[0]!;
      (question as { question: string }).question = `Where is ${question.gold.filePath} defined?`;
    });
    expect(hasProblem(validateCorpus(namesPath), 'must not name its own gold file')).toBe(true);

    const namesBasename = mutated((corpus) => {
      const question = corpus.citationQuestions[0]!;
      (question as { question: string }).question = `Where is tour.ts?`;
    });
    expect(hasProblem(validateCorpus(namesBasename), 'must not name its own gold file')).toBe(true);

    const absolute = mutated((corpus) => {
      (corpus.citationQuestions[0]!.gold as { filePath: string }).filePath = '/etc/passwd';
    });
    expect(hasProblem(validateCorpus(absolute), 'relative POSIX path')).toBe(true);

    const parent = mutated((corpus) => {
      (corpus.citationQuestions[0]!.gold as { filePath: string }).filePath = '../outside.ts';
    });
    expect(hasProblem(validateCorpus(parent), 'relative POSIX path')).toBe(true);

    const backslash = mutated((corpus) => {
      (corpus.citationQuestions[0]!.gold as { filePath: string }).filePath = 'packages\\tour.ts';
    });
    expect(hasProblem(validateCorpus(backslash), 'relative POSIX path')).toBe(true);

    const zeroLine = mutated((corpus) => {
      (corpus.citationQuestions[0]!.gold as { line: number }).line = 0;
    });
    expect(validateCorpus(zeroLine)).toContain(
      'citationQuestions[0].gold.line must be a positive integer',
    );

    const fractionalLine = mutated((corpus) => {
      (corpus.citationQuestions[0]!.gold as { line: number }).line = 1.5;
    });
    expect(validateCorpus(fractionalLine)).toContain(
      'citationQuestions[0].gold.line must be a positive integer',
    );

    const shortAnchor = mutated((corpus) => {
      (corpus.citationQuestions[0]!.gold as { anchor: string }).anchor = 'abc';
    });
    expect(hasProblem(validateCorpus(shortAnchor), 'at least 4 characters')).toBe(true);

    const paddedAnchor = mutated((corpus) => {
      (corpus.citationQuestions[0]!.gold as { anchor: string }).anchor =
        ' export function planTour ';
    });
    expect(validateCorpus(paddedAnchor)).toContain(
      'citationQuestions[0].gold.anchor must be trimmed',
    );

    const missingGold = mutated((corpus) => {
      delete (corpus.citationQuestions[0] as { gold?: unknown }).gold;
    });
    expect(validateCorpus(missingGold)).toContain('citationQuestions[0].gold must be an object');

    const duplicateGold = mutated((corpus) => {
      const first = corpus.citationQuestions[0]!;
      (corpus.citationQuestions[1]!.gold as { filePath: string; line: number }).filePath =
        first.gold.filePath;
      (corpus.citationQuestions[1]!.gold as { line: number }).line = first.gold.line;
    });
    expect(hasProblem(validateCorpus(duplicateGold), 'duplicates the gold line')).toBe(true);
  });

  it('refuses quiz questions whose id, repository, wording, answer or evidence is wrong', () => {
    expect(
      validateCorpus(
        mutated((corpus) => {
          (corpus as unknown as { quizQuestions: unknown[] }).quizQuestions.pop();
        }),
      ),
    ).toContain('corpus.quizQuestions must hold 8 questions, found 7');
    expect(
      validateCorpus(
        mutated((corpus) => {
          (corpus as unknown as { citationQuestions: unknown[] }).citationQuestions.pop();
        }),
      ),
    ).toContain('corpus.citationQuestions must hold 100 questions, found 99');
    const notObject = mutated((corpus) => {
      (corpus.quizQuestions as unknown[])[0] = [];
    });
    expect(hasProblem(validateCorpus(notObject), 'quizQuestions[0] must be an object')).toBe(true);

    const wrongId = mutated((corpus) => {
      (corpus.quizQuestions[0] as { id: string }).id = 'qz-100';
    });
    expect(validateCorpus(wrongId)).toContain('quizQuestions[0].id must be qz-001');

    const unlisted = mutated((corpus) => {
      (corpus.quizQuestions[0] as { repository: string }).repository = 'somewhere-else';
    });
    expect(
      hasProblem(
        validateCorpus(unlisted),
        'quizQuestions[0].repository must name a pinned repository',
      ),
    ).toBe(true);

    const statement = mutated((corpus) => {
      (corpus.quizQuestions[0] as { question: string }).question = 'What format does it emit';
    });
    expect(validateCorpus(statement)).toContain(
      'quizQuestions[0].question must be a question ending in ?',
    );

    const blankAnswer = mutated((corpus) => {
      (corpus.quizQuestions[0] as { answer: string }).answer = '';
    });
    expect(validateCorpus(blankAnswer)).toContain(
      'quizQuestions[0].answer must be a non-empty string',
    );

    const namesPath = mutated((corpus) => {
      const question = corpus.quizQuestions[0]!;
      (question as { question: string }).question = `What does ${question.evidence.filePath} emit?`;
    });
    expect(hasProblem(validateCorpus(namesPath), 'must not name its own evidence file')).toBe(true);

    const missingEvidence = mutated((corpus) => {
      delete (corpus.quizQuestions[0] as { evidence?: unknown }).evidence;
    });
    expect(validateCorpus(missingEvidence)).toContain(
      'quizQuestions[0].evidence must be an object',
    );
  });

  it('refuses a repository without enough questions and a citation count that disagrees', () => {
    const unbalanced = mutated((corpus) => {
      for (const question of corpus.citationQuestions.slice(-5)) {
        (question as { repository: string }).repository = 'code-analyzer';
      }
    });
    const problems = validateCorpus(unbalanced);
    expect(
      problems.some((problem) =>
        problem.startsWith('repository seecode carries 28 citation questions; at least 30'),
      ),
    ).toBe(true);
    expect(
      hasProblem(problems, 'corpus.citationCounts.seecode must equal the questions it counts'),
    ).toBe(true);

    const noQuiz = mutated((corpus) => {
      for (const question of corpus.quizQuestions) {
        (question as { repository: string }).repository = 'code-analyzer';
      }
    });
    expect(validateCorpus(noQuiz)).toContain(
      'repository seecode carries 0 quiz questions; at least 1 are required',
    );

    const declared = mutated((corpus) => {
      (corpus.citationCounts as Record<string, number>)['understand-anything'] = 1;
    });
    expect(validateCorpus(declared)).toContain(
      'corpus.citationCounts.understand-anything must equal the questions it counts',
    );

    const wrongKeys = mutated((corpus) => {
      (corpus as unknown as { citationCounts: Record<string, number> }).citationCounts = {
        'code-analyzer': 34,
        'understand-anything': 33,
      };
    });
    expect(validateCorpus(wrongKeys)).toContain(
      'corpus.citationCounts must name exactly the pinned repositories',
    );

    const notObject = mutated((corpus) => {
      (corpus as { citationCounts: unknown }).citationCounts = [];
    });
    expect(validateCorpus(notObject)).toContain(
      'corpus.citationCounts must be an object when present',
    );

    const absent = mutated((corpus) => {
      delete (corpus as { citationCounts?: unknown }).citationCounts;
    });
    expect(validateCorpus(absent)).toEqual([]);
  });
});

describe('loadCorpus', () => {
  it('returns the parsed corpus and the exact bytes it read', () => {
    const loaded = loadCorpus(CORPUS_FILE);
    expect(loaded.bytes.equals(readFileSync(CORPUS_FILE))).toBe(true);
    expect(loaded.corpus.citationQuestions).toHaveLength(100);
  });

  it('refuses a file that is not JSON and a document that fails its own shape', () => {
    const notJson = join(scratch, 'not-json.json');
    writeFileSync(notJson, '{ not json', 'utf8');
    expect(() => loadCorpus(notJson)).toThrow(/is not valid JSON/u);

    const wrongShape = join(scratch, 'wrong-shape.json');
    writeFileSync(wrongShape, JSON.stringify({ version: 2 }), 'utf8');
    expect(() => loadCorpus(wrongShape)).toThrow(/failed its own shape/u);
  });
});

describe('checkout by pinned commit', () => {
  const repository: GoldenRepository = {
    id: 'sample-repo',
    url: 'https://github.com/example/sample-repo.git',
    commit: 'a'.repeat(40),
    tree: 'b'.repeat(40),
    license: 'MIT',
    files: 2,
  };

  it('fetches by commit SHA when the cache is empty', () => {
    const cacheRoot = scratchDir('empty-cache');
    const { calls, run } = stubRun(() => '');
    const directory = ensureCheckout(repository, { cacheRoot, run });
    expect(directory).toBe(join(cacheRoot, 'sample-repo'));
    expect(calls.map((call) => call.args)).toEqual([
      ['init', '--quiet', directory],
      ['remote', 'add', 'origin', repository.url],
      ['fetch', '--quiet', '--depth', '1', 'origin', repository.commit],
      ['checkout', '--quiet', 'FETCH_HEAD'],
    ]);
    expect(calls[0]?.cwd).toBe(cacheRoot);
    expect(calls[1]?.cwd).toBe(directory);
  });

  it('reuses a checkout already at the pin without fetching', () => {
    const cacheRoot = scratchDir('reuse-cache');
    mkdirSync(join(cacheRoot, 'sample-repo', '.git'), { recursive: true });
    const { calls, run } = stubRun(() => `${repository.commit}\n`);
    const directory = ensureCheckout(repository, { cacheRoot, run });
    expect(directory).toBe(join(cacheRoot, 'sample-repo'));
    expect(calls.map((call) => call.args)).toEqual([['rev-parse', 'HEAD']]);
  });

  it('discards a checkout whose HEAD moved and fetches the pin again', () => {
    const cacheRoot = scratchDir('moved-cache');
    const directory = join(cacheRoot, 'sample-repo');
    mkdirSync(join(directory, '.git'), { recursive: true });
    writeFileSync(join(directory, 'stale.txt'), 'stale', 'utf8');
    const { calls, run } = stubRun((args) =>
      args[0] === 'rev-parse' ? `${'c'.repeat(40)}\n` : '',
    );
    expect(ensureCheckout(repository, { cacheRoot, run })).toBe(directory);
    expect(calls.some((call) => call.args[0] === 'fetch')).toBe(true);
    expect(calls.some((call) => call.args[0] === 'init')).toBe(true);
  });

  it('treats a directory whose rev-parse throws as not a checkout', () => {
    const cacheRoot = scratchDir('broken-cache');
    mkdirSync(join(cacheRoot, 'sample-repo', '.git'), { recursive: true });
    const { calls, run } = stubRun((args) => {
      if (args[0] === 'rev-parse') throw new Error('fatal: not a git repository');
      return '';
    });
    expect(ensureCheckout(repository, { cacheRoot, run })).toBe(join(cacheRoot, 'sample-repo'));
    expect(calls[0]?.args).toEqual(['rev-parse', 'HEAD']);
    expect(calls.some((call) => call.args[0] === 'fetch')).toBe(true);
  });

  it('reports commit, tree and tracked file count, and names any pin mismatch', () => {
    const section = scratchDir('state-section');
    const stateRun = stubRun((args) => {
      if (args[1] === 'HEAD') return `${repository.commit}\n`;
      if (args[1] === 'HEAD^{tree}') return `${repository.tree}\n`;
      return 'a.ts\nb.ts\n';
    }).run;
    expect(checkoutState(section, stateRun)).toEqual({
      commit: repository.commit,
      tree: repository.tree,
      files: 2,
    });
    expect(checkoutState(section, stubRun(() => 'a.ts\n').run).files).toBe(1);

    const verified = verifyRepository(
      repository,
      section,
      stubRun((args) => {
        if (args[1] === 'HEAD') return `${repository.commit}\n`;
        if (args[1] === 'HEAD^{tree}') return `${repository.tree}\n`;
        return 'a.ts\nb.ts\n';
      }).run,
    );
    expect(verified.failures).toEqual([]);
    expect(verified.state.files).toBe(2);

    const mismatched = verifyRepository(repository, section, stubRun(() => 'd\n').run);
    expect(mismatched.failures).toEqual([
      `sample-repo: commit d does not match pinned ${repository.commit}`,
      `sample-repo: tree d does not match pinned ${repository.tree}`,
      'sample-repo: 1 tracked files do not match pinned 2',
    ]);
  });
});

describe('gold lines are checked against their checkout', () => {
  const mini = (): GoldenCorpus => ({
    version: 1,
    provenance: { description: 'd', method: 'm', curatedAt: '2027-01-01', licenses: 'MIT' },
    repositories: [],
    citationQuestions: [
      {
        id: 'cq-001',
        repository: 'r1',
        question: 'Where is hello declared?',
        gold: { filePath: 'src/a.ts', line: 2, anchor: 'export function hello' },
      },
      {
        id: 'cq-002',
        repository: 'r1',
        question: 'Where is the missing file?',
        gold: { filePath: 'src/missing.ts', line: 1, anchor: 'whatever' },
      },
    ],
    quizQuestions: [
      {
        id: 'qz-001',
        repository: 'r1',
        question: 'What is on line one?',
        answer: 'line one',
        evidence: { filePath: 'src/a.ts', line: 1, anchor: 'line one' },
      },
    ],
  });

  it('reads real files through the default reader and counts each match', () => {
    const root = join(scratchDir('gold-real'), 'r1');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.ts'), 'line one\nexport function hello() {\n}\n', 'utf8');
    const result = verifyQuestions(mini(), new Map([['r1', root]]));
    expect(result.citationChecked).toBe(1);
    expect(result.quizChecked).toBe(1);
    expect(result.failures).toEqual([
      'cq-002 (r1): gold file src/missing.ts is not in the checkout',
    ]);
  });

  it('names the question whose repository, file, line or anchor fails', () => {
    const roots = new Map([['r1', '/does/not/matter']]);
    const noCheckout = verifyQuestions(mini(), new Map(), () => '');
    expect(noCheckout.citationChecked).toBe(0);
    expect(noCheckout.quizChecked).toBe(0);
    expect(noCheckout.failures[0]).toBe('cq-001 (r1): repository has no checkout');

    const throws = verifyQuestions(mini(), roots, () => {
      throw new Error('EACCES');
    });
    expect(throws.failures[0]).toBe('cq-001 (r1): cannot read src/a.ts: EACCES');

    const absent = verifyQuestions(mini(), roots, () => null);
    expect(absent.failures.every((line) => line.includes('is not in the checkout'))).toBe(true);

    const short = verifyQuestions(mini(), roots, () => 'only one line');
    expect(short.failures).toContain('cq-001 (r1): line 2 is beyond the 1 lines of src/a.ts');

    const moved = verifyQuestions(mini(), roots, (_directory, filePath) =>
      filePath === 'src/missing.ts'
        ? 'whatever\n'
        : 'line one\n// moved away\nexport function hello\n',
    );
    expect(moved.failures).toEqual([
      'cq-001 (r1): line 2 of src/a.ts does not contain "export function hello"',
    ]);
    expect(moved.citationChecked).toBe(1);
    expect(moved.quizChecked).toBe(1);
  });
});

describe('the deterministic record', () => {
  it('re-derives the committed record from the corpus and the pins', () => {
    const corpus = committed();
    const bytes = readFileSync(CORPUS_FILE);
    const states = corpus.repositories.map((repository) => ({
      id: repository.id,
      commit: repository.commit,
      tree: repository.tree,
      files: repository.files,
    }));
    const record = buildRecord(corpus, bytes, states);
    expect(record).toEqual(committedRecord());
    expect(buildRecord(corpus, bytes, states)).toEqual(record);
  });

  it('wires the checkout, the pin and every gold line through verifyGoldenCorpus', () => {
    const corpus = committed();
    const cacheRoot = scratchDir('wired-cache');
    const { calls, run } = stubRun((args, cwd) => {
      const repository = pinnedRepositoryAt(corpus, cwd ?? '');
      if (repository === undefined) return '';
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') return `${repository.commit}\n`;
      if (args[0] === 'rev-parse' && args[1] === 'HEAD^{tree}') return `${repository.tree}\n`;
      if (args[0] === 'ls-files') {
        return Array.from(
          { length: repository.files },
          (_unused, index) => `file-${String(index)}`,
        ).join('\n');
      }
      return '';
    });
    const result = verifyGoldenCorpus({
      corpusPath: CORPUS_FILE,
      cacheRoot,
      run,
      readText: materialisedReader(corpus),
    });
    expect(result.failures).toEqual([]);
    expect(result.citations).toBe(100);
    expect(result.quiz).toBe(8);
    expect(result.record).toEqual(committedRecord());
    expect(calls.filter((call) => call.args[0] === 'fetch')).toHaveLength(3);
    expect(calls.filter((call) => call.args[0] === 'fetch').map((call) => call.args[5])).toEqual(
      corpus.repositories.map((repository) => repository.commit),
    );

    const wrongPin = verifyGoldenCorpus({
      corpusPath: CORPUS_FILE,
      cacheRoot: scratchDir('wrong-pin-cache'),
      run: () => `${'f'.repeat(40)}\n`,
      readText: materialisedReader(corpus),
    });
    expect(wrongPin.failures[0]).toBe(
      `code-analyzer: commit ${'f'.repeat(40)} does not match pinned ${'5a4e5ae3f5249eadf29f801ca6b2d68d7c68b58e'}`,
    );
  });

  it('runs a real command through defaultRun and throws when it fails', () => {
    expect(defaultRun('git', ['--version'], tmpdir())).toContain('git version');
    expect(() =>
      defaultRun('git', ['rev-parse', '--verify', 'refs/heads/definitely-not-a-branch'], tmpdir()),
    ).toThrow();
    expect(defaultCacheRoot().endsWith('learn-golden-corpus')).toBe(true);
  });
});
