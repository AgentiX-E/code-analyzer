#!/usr/bin/env node
// @code-analyzer — the golden teaching corpus: three pinned repositories, 100 citation questions, 8 quiz questions
//
// **A citation question is only a question if the answer is real.** The teach-and-draw plan (S13) asks for a corpus
// whose repositories are pinned by commit and whose questions carry a gold `file:line`; a gold line that nobody
// re-reads is a number someone wrote down, which is the defect the corpus-provenance gate already recorded for
// benchmark figures. This instrument makes the claim checkable:
//
//   1. **Structure** (`validateCorpus`): exactly three repositories, each with a 40-hex commit, a 40-hex tree and a
//      positive file count; 100 citation questions and 8 quiz questions with contiguous ids, each naming a pinned
//      repository, each ending in a question mark, each with a relative POSIX path, a positive line and an anchor of
//      at least four characters; no two questions sharing a gold line; no question naming its own gold file; at
//      least 30 citation questions and one quiz question per repository.
//   2. **Checkout** (`ensureCheckout`, `verifyRepository`): the repository is fetched at the pinned commit into a
//      cache directory, never at a branch tip, and HEAD, `HEAD^{tree}` and `git ls-files` must equal the pin.
//   3. **Gold lines** (`verifyQuestions`): the gold file exists in that checkout, the gold line is in range and the
//      line contains the anchor literally. A question whose anchor no longer sits on its line fails by id.
//
// What it writes is a deterministic record (`benchmarks/learn-golden-corpus.json`): the corpus digest and byte count,
// each repository's verified commit / tree / file count, and the number of questions and anchors checked. No clock,
// no environment and no model reaches the record, so `--check` re-derives it on any machine and fails on drift.
//
// Usage:
//   node scripts/learn-golden-corpus.mjs [--corpus <path>] [--cache <dir>] [--out <record>] [--json]
//   node scripts/learn-golden-corpus.mjs --check <record> [--corpus <path>] [--cache <dir>]
//
// Exit: 0 every pin and every gold line verified (and the record matched, with --check); 1 otherwise.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The corpus fixture this instrument reads, relative to the repository root. */
export const DEFAULT_CORPUS_PATH = 'tests/fixtures/learn-golden/corpus.json';

/** The record `--out` writes and `--check` re-derives. */
export const RECORD_VERSION = 'learn-golden-corpus-v1';

/** The shape a pinned corpus must satisfy. */
export const CORPUS_REQUIREMENTS = {
  repositories: 3,
  citationQuestions: 100,
  quizQuestions: 8,
  minCitationPerRepository: 30,
  minQuizPerRepository: 1,
  minAnchorLength: 4,
};

const HEX40 = /^[0-9a-f]{40}$/u;
const REPO_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** SHA-256 of the bytes this instrument read, as lowercase hex. */
function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Is this a relative POSIX path with no empty, `.` or `..` segment? */
function isRelativePosixPath(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.startsWith('/') || value.includes('\\') || value.includes('\0')) return false;
  if (posix.normalize(value) !== value) return false;
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** Read a citation-style record: a relative path, a positive integer line and a literal anchor. */
function recordProblems(record, label, minAnchorLength) {
  const problems = [];
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    return [`${label} must be an object`];
  }
  if (record.filePath === undefined || typeof record.filePath !== 'string') {
    problems.push(`${label}.filePath must be a string`);
  } else if (!isRelativePosixPath(record.filePath)) {
    problems.push(`${label}.filePath must be a relative POSIX path without . or .. segments`);
  }
  if (typeof record.line !== 'number' || !Number.isInteger(record.line) || record.line < 1) {
    problems.push(`${label}.line must be a positive integer`);
  }
  if (typeof record.anchor !== 'string' || record.anchor.length < minAnchorLength) {
    problems.push(
      `${label}.anchor must be a string of at least ${String(minAnchorLength)} characters`,
    );
  } else if (record.anchor.trim() !== record.anchor) {
    problems.push(`${label}.anchor must be trimmed`);
  }
  return problems;
}

/**
 * Structural problems of a corpus, as a list of sentences. Empty means the shape is satisfiable; whether the pins
 * and the gold lines are true is what the checkout and the line checks answer.
 */
export function validateCorpus(corpus) {
  const problems = [];
  if (corpus === null || typeof corpus !== 'object' || Array.isArray(corpus)) {
    return ['corpus must be an object'];
  }
  if (corpus.version !== 1) problems.push('corpus.version must be 1');
  if (corpus.provenance === null || typeof corpus.provenance !== 'object') {
    problems.push('corpus.provenance must be an object');
  } else {
    for (const field of ['description', 'method', 'curatedAt', 'licenses']) {
      if (
        typeof corpus.provenance[field] !== 'string' ||
        corpus.provenance[field].trim().length === 0
      ) {
        problems.push(`corpus.provenance.${field} must be a non-empty string`);
      }
    }
  }

  const repositories = Array.isArray(corpus.repositories) ? corpus.repositories : [];
  if (repositories.length !== CORPUS_REQUIREMENTS.repositories) {
    problems.push(
      `corpus.repositories must hold ${String(CORPUS_REQUIREMENTS.repositories)} repositories, found ${String(repositories.length)}`,
    );
  }
  const ids = new Set();
  for (const [index, repository] of repositories.entries()) {
    const label = `repositories[${String(index)}]`;
    if (repository === null || typeof repository !== 'object' || Array.isArray(repository)) {
      problems.push(`${label} must be an object`);
      continue;
    }
    if (typeof repository.id !== 'string' || !REPO_ID.test(repository.id)) {
      problems.push(`${label}.id must be a lowercase slug`);
    } else if (ids.has(repository.id)) {
      problems.push(`${label}.id ${repository.id} is declared twice`);
    } else {
      ids.add(repository.id);
    }
    if (typeof repository.url !== 'string' || !repository.url.startsWith('https://github.com/')) {
      problems.push(`${label}.url must be an https GitHub URL`);
    }
    if (typeof repository.commit !== 'string' || !HEX40.test(repository.commit)) {
      problems.push(`${label}.commit must be a 40-character lowercase hex SHA`);
    }
    if (typeof repository.tree !== 'string' || !HEX40.test(repository.tree)) {
      problems.push(`${label}.tree must be a 40-character lowercase hex SHA`);
    }
    if (typeof repository.license !== 'string' || repository.license.trim().length === 0) {
      problems.push(`${label}.license must be a non-empty string`);
    }
    if (
      typeof repository.files !== 'number' ||
      !Number.isInteger(repository.files) ||
      repository.files < 1
    ) {
      problems.push(`${label}.files must be a positive integer`);
    }
  }

  const citations = Array.isArray(corpus.citationQuestions) ? corpus.citationQuestions : [];
  const quizzes = Array.isArray(corpus.quizQuestions) ? corpus.quizQuestions : [];
  if (citations.length !== CORPUS_REQUIREMENTS.citationQuestions) {
    problems.push(
      `corpus.citationQuestions must hold ${String(CORPUS_REQUIREMENTS.citationQuestions)} questions, found ${String(citations.length)}`,
    );
  }
  if (quizzes.length !== CORPUS_REQUIREMENTS.quizQuestions) {
    problems.push(
      `corpus.quizQuestions must hold ${String(CORPUS_REQUIREMENTS.quizQuestions)} questions, found ${String(quizzes.length)}`,
    );
  }

  const goldLines = new Set();
  const citationCounts = new Map([...ids].map((id) => [id, 0]));
  for (const [index, question] of citations.entries()) {
    const label = `citationQuestions[${String(index)}]`;
    const expectedId = `cq-${String(index + 1).padStart(3, '0')}`;
    if (question === null || typeof question !== 'object' || Array.isArray(question)) {
      problems.push(`${label} must be an object`);
      continue;
    }
    if (question.id !== expectedId) problems.push(`${label}.id must be ${expectedId}`);
    if (typeof question.repository !== 'string' || !ids.has(question.repository)) {
      problems.push(`${label}.repository must name a pinned repository`);
    } else {
      citationCounts.set(question.repository, (citationCounts.get(question.repository) ?? 0) + 1);
    }
    if (typeof question.question !== 'string' || !question.question.trimEnd().endsWith('?')) {
      problems.push(`${label}.question must be a question ending in ?`);
    } else if (
      typeof question.gold?.filePath === 'string' &&
      (question.question.includes(question.gold.filePath) ||
        question.question.includes(posix.basename(question.gold.filePath)))
    ) {
      problems.push(`${label}.question must not name its own gold file`);
    }
    const goldProblems = recordProblems(
      question.gold,
      `${label}.gold`,
      CORPUS_REQUIREMENTS.minAnchorLength,
    );
    problems.push(...goldProblems);
    if (goldProblems.length === 0) {
      const key = `${question.repository}|${question.gold.filePath}|${String(question.gold.line)}`;
      if (goldLines.has(key)) {
        problems.push(`${label}.gold duplicates the gold line of an earlier question (${key})`);
      }
      goldLines.add(key);
    }
  }

  const quizCounts = new Map([...ids].map((id) => [id, 0]));
  for (const [index, question] of quizzes.entries()) {
    const label = `quizQuestions[${String(index)}]`;
    const expectedId = `qz-${String(index + 1).padStart(3, '0')}`;
    if (question === null || typeof question !== 'object' || Array.isArray(question)) {
      problems.push(`${label} must be an object`);
      continue;
    }
    if (question.id !== expectedId) problems.push(`${label}.id must be ${expectedId}`);
    if (typeof question.repository !== 'string' || !ids.has(question.repository)) {
      problems.push(`${label}.repository must name a pinned repository`);
    } else {
      quizCounts.set(question.repository, (quizCounts.get(question.repository) ?? 0) + 1);
    }
    if (typeof question.question !== 'string' || !question.question.trimEnd().endsWith('?')) {
      problems.push(`${label}.question must be a question ending in ?`);
    }
    if (typeof question.answer !== 'string' || question.answer.trim().length === 0) {
      problems.push(`${label}.answer must be a non-empty string`);
    }
    if (
      typeof question.question === 'string' &&
      typeof question.evidence?.filePath === 'string' &&
      (question.question.includes(question.evidence.filePath) ||
        question.question.includes(posix.basename(question.evidence.filePath)))
    ) {
      problems.push(`${label}.question must not name its own evidence file`);
    }
    problems.push(
      ...recordProblems(
        question.evidence,
        `${label}.evidence`,
        CORPUS_REQUIREMENTS.minAnchorLength,
      ),
    );
  }

  for (const id of ids) {
    const citationsForRepo = citationCounts.get(id) ?? 0;
    if (citationsForRepo < CORPUS_REQUIREMENTS.minCitationPerRepository) {
      problems.push(
        `repository ${id} carries ${String(citationsForRepo)} citation questions; at least ${String(CORPUS_REQUIREMENTS.minCitationPerRepository)} are required`,
      );
    }
    const quizzesForRepo = quizCounts.get(id) ?? 0;
    if (quizzesForRepo < CORPUS_REQUIREMENTS.minQuizPerRepository) {
      problems.push(
        `repository ${id} carries ${String(quizzesForRepo)} quiz questions; at least ${String(CORPUS_REQUIREMENTS.minQuizPerRepository)} are required`,
      );
    }
  }

  if (corpus.citationCounts !== undefined) {
    const declared = corpus.citationCounts;
    if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) {
      problems.push('corpus.citationCounts must be an object when present');
    } else {
      const keys = Object.keys(declared).sort();
      const expected = [...ids].sort();
      if (keys.length !== expected.length || keys.some((key, at) => key !== expected[at])) {
        problems.push('corpus.citationCounts must name exactly the pinned repositories');
      }
      for (const id of expected) {
        if (declared[id] !== citationCounts.get(id)) {
          problems.push(`corpus.citationCounts.${id} must equal the questions it counts`);
        }
      }
    }
  }

  return problems;
}

/** Read and validate the corpus file; returns the parsed corpus and the exact bytes read. */
export function loadCorpus(corpusPath = DEFAULT_CORPUS_PATH) {
  const bytes = readFileSync(resolve(corpusPath));
  let corpus;
  try {
    corpus = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Error(`${corpusPath} is not valid JSON: ${String(error?.message ?? error)}`);
  }
  const problems = validateCorpus(corpus);
  if (problems.length > 0) {
    throw new Error(`${corpusPath} failed its own shape:\n  - ${problems.join('\n  - ')}`);
  }
  return { corpus, bytes };
}

/** The `git` runner used when none is injected. */
export function defaultRun(command, args, cwd) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** Where a fresh cache lives when `--cache` is not passed. */
export function defaultCacheRoot() {
  return join(tmpdir(), 'learn-golden-corpus');
}

/** HEAD of a checkout directory, or null when the directory is not a git checkout. */
function headOf(directory, run) {
  if (!existsSync(join(directory, '.git'))) return null;
  try {
    return run('git', ['rev-parse', 'HEAD'], directory).trim();
  } catch {
    return null;
  }
}

/**
 * Make `<cacheRoot>/<id>` a checkout of the repository at its pinned commit, fetching by commit SHA — never by branch
 * name, because a branch is a moving target. A directory already at the pin is reused without a fetch.
 */
export function ensureCheckout(repository, options = {}) {
  const cacheRoot = options.cacheRoot ?? defaultCacheRoot();
  const run = options.run ?? defaultRun;
  const directory = join(cacheRoot, repository.id);
  if (headOf(directory, run) !== repository.commit) {
    if (existsSync(directory)) rmSync(directory, { recursive: true, force: true });
    mkdirSync(cacheRoot, { recursive: true });
    run('git', ['init', '--quiet', directory], cacheRoot);
    run('git', ['remote', 'add', 'origin', repository.url], directory);
    run('git', ['fetch', '--quiet', '--depth', '1', 'origin', repository.commit], directory);
    run('git', ['checkout', '--quiet', 'FETCH_HEAD'], directory);
  }
  return directory;
}

/** What a checkout directory actually is: commit, tree and tracked file count. */
export function checkoutState(directory, run = defaultRun) {
  const commit = run('git', ['rev-parse', 'HEAD'], directory).trim();
  const tree = run('git', ['rev-parse', 'HEAD^{tree}'], directory).trim();
  const listing = run('git', ['ls-files'], directory);
  const files = listing.split('\n').filter((line) => line.length > 0).length;
  return { commit, tree, files };
}

/** Compare a checkout's state with the pin; returns the state and the mismatches. */
export function verifyRepository(repository, directory, run = defaultRun) {
  const state = checkoutState(directory, run);
  const failures = [];
  if (state.commit !== repository.commit) {
    failures.push(
      `${repository.id}: commit ${state.commit} does not match pinned ${repository.commit}`,
    );
  }
  if (state.tree !== repository.tree) {
    failures.push(`${repository.id}: tree ${state.tree} does not match pinned ${repository.tree}`);
  }
  if (state.files !== repository.files) {
    failures.push(
      `${repository.id}: ${String(state.files)} tracked files do not match pinned ${String(repository.files)}`,
    );
  }
  return { state, failures };
}

/**
 * Check every question against its checkout: the gold file exists, the line is in range and the anchor sits on it.
 * `readText(directory, filePath)` is injectable so the rules can be exercised without a checkout on disk.
 */
export function verifyQuestions(corpus, roots, readText) {
  const read =
    readText ??
    ((directory, filePath) => {
      const absolute = join(directory, filePath);
      return existsSync(absolute) ? readFileSync(absolute, 'utf8') : null;
    });
  const failures = [];
  let citationChecked = 0;
  let quizChecked = 0;
  const entries = [
    ...corpus.citationQuestions.map((question) => ({
      kind: 'citation',
      question,
      record: question.gold,
    })),
    ...corpus.quizQuestions.map((question) => ({
      kind: 'quiz',
      question,
      record: question.evidence,
    })),
  ];
  for (const { kind, question, record } of entries) {
    const directory = roots.get(question.repository);
    const fail = (reason) => failures.push(`${question.id} (${question.repository}): ${reason}`);
    if (directory === undefined) {
      fail('repository has no checkout');
      continue;
    }
    let text;
    try {
      text = read(directory, record.filePath);
    } catch (error) {
      fail(`cannot read ${record.filePath}: ${String(error?.message ?? error)}`);
      continue;
    }
    if (text === null) {
      fail(`gold file ${record.filePath} is not in the checkout`);
      continue;
    }
    const lines = text.split('\n');
    if (record.line > lines.length) {
      fail(
        `line ${String(record.line)} is beyond the ${String(lines.length)} lines of ${record.filePath}`,
      );
      continue;
    }
    const line = lines[record.line - 1] ?? '';
    if (!line.includes(record.anchor)) {
      fail(
        `line ${String(record.line)} of ${record.filePath} does not contain ${JSON.stringify(record.anchor)}`,
      );
      continue;
    }
    if (kind === 'citation') citationChecked += 1;
    else quizChecked += 1;
  }
  return { citationChecked, quizChecked, failures };
}

/** The deterministic record this instrument publishes. */
export function buildRecord(corpus, bytes, states) {
  const stateById = new Map(states.map((state) => [state.id, state]));
  const countIn = (questions, id) =>
    questions.filter((question) => question.repository === id).length;
  return {
    version: RECORD_VERSION,
    corpus: {
      path: DEFAULT_CORPUS_PATH,
      snapshot: 'live',
      bytes: bytes.length,
      sha256: sha256(bytes),
      questions: {
        citation: corpus.citationQuestions.length,
        quiz: corpus.quizQuestions.length,
      },
    },
    repositories: corpus.repositories.map((repository) => {
      const state = stateById.get(repository.id);
      return {
        id: repository.id,
        commit: state.commit,
        tree: state.tree,
        files: state.files,
        citationQuestions: countIn(corpus.citationQuestions, repository.id),
        quizQuestions: countIn(corpus.quizQuestions, repository.id),
      };
    }),
    checks: {
      citation: corpus.citationQuestions.length,
      quiz: corpus.quizQuestions.length,
      anchors: corpus.citationQuestions.length + corpus.quizQuestions.length,
    },
  };
}

/** Fetch, verify and check every gold line; returns the record and every failure. */
export function verifyGoldenCorpus(options = {}) {
  const { corpus, bytes } = loadCorpus(options.corpusPath ?? DEFAULT_CORPUS_PATH);
  const run = options.run ?? defaultRun;
  const cacheRoot = options.cacheRoot ?? defaultCacheRoot();
  const failures = [];
  const states = [];
  const roots = new Map();
  for (const repository of corpus.repositories) {
    const directory = ensureCheckout(repository, { cacheRoot, run });
    roots.set(repository.id, directory);
    const verified = verifyRepository(repository, directory, run);
    failures.push(...verified.failures);
    states.push({ id: repository.id, ...verified.state });
  }
  const checked = verifyQuestions(corpus, roots, options.readText);
  failures.push(...checked.failures);
  const record = buildRecord(corpus, bytes, states);
  return {
    corpus,
    record,
    citations: checked.citationChecked,
    quiz: checked.quizChecked,
    failures,
  };
}

function parseArguments(argv) {
  const options = {
    corpusPath: DEFAULT_CORPUS_PATH,
    cacheRoot: defaultCacheRoot(),
    out: '',
    check: '',
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    switch (flag) {
      case '--corpus':
        options.corpusPath = argv[index + 1] ?? '';
        index += 1;
        break;
      case '--cache':
        options.cacheRoot = argv[index + 1] ?? '';
        index += 1;
        break;
      case '--out':
        options.out = argv[index + 1] ?? '';
        index += 1;
        break;
      case '--check':
        options.check = argv[index + 1] ?? '';
        index += 1;
        break;
      case '--json':
        options.json = true;
        break;
      default:
        throw new Error(`unknown option ${JSON.stringify(flag)}`);
    }
  }
  for (const [name, value] of [
    ['--corpus', options.corpusPath],
    ['--cache', options.cacheRoot],
  ]) {
    if (value === '') throw new Error(`${name} needs a path`);
  }
  if (argv.includes('--out') && options.out === '') throw new Error('--out needs a path');
  if (argv.includes('--check') && options.check === '') throw new Error('--check needs a path');
  return options;
}

export function main(argv) {
  const options = parseArguments(argv);
  const result = verifyGoldenCorpus({
    corpusPath: options.corpusPath,
    cacheRoot: options.cacheRoot,
  });
  if (result.failures.length > 0) {
    process.stderr.write(
      `learn-golden-corpus: ${String(result.failures.length)} failure(s)\n${result.failures.map((line) => `  - ${line}`).join('\n')}\n`,
    );
    process.exit(1);
  }
  const serialized = `${JSON.stringify(result.record, null, 2)}\n`;
  if (options.out !== '') writeFileSync(resolve(options.out), serialized, 'utf8');
  if (options.check !== '') {
    const expectedPath = resolve(options.check);
    const expected = existsSync(expectedPath) ? readFileSync(expectedPath, 'utf8') : null;
    if (expected === null) {
      process.stderr.write(
        `${options.check} does not exist; run this instrument with --out ${options.check} first\n`,
      );
      process.exit(1);
    }
    if (expected !== serialized) {
      process.stderr.write(
        `${options.check} differs from the corpus and the pins re-derive; regenerate it with --out ${options.check}\n`,
      );
      process.exit(1);
    }
  }
  if (options.json) {
    process.stdout.write(serialized);
  } else {
    const repositories = result.record.repositories
      .map(
        (repository) =>
          `${repository.id}@${repository.commit.slice(0, 8)} (${String(repository.files)} files)`,
      )
      .join(', ');
    process.stdout.write(
      `LEARN-GOLDEN-CORPUS ${String(result.citations)} citation + ${String(result.quiz)} quiz verified across ${String(result.record.repositories.length)} pinned repositories: ${repositories}\n`,
    );
    if (options.check !== '') {
      process.stdout.write(`${options.check} matches the corpus and the pins byte for byte\n`);
    }
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`learn-golden-corpus: ${String(error?.message ?? error)}\n`);
    process.exit(1);
  }
}
