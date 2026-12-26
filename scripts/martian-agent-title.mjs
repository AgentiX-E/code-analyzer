#!/usr/bin/env node
// @code-analyzer — The pull request title's evidence priced at $0: can a reading prompt that is shown the title reach
// the goldens every committed budget-7 draw misses, before a paid draw is bought to confirm it?
//
// **The question §419 left.** The candidate pool closed at $0: unioning the draws or keeping cross-draw consensus
// does not clear the floors, while the perfect-selector ceiling (0.7138 / 0.7309 and 0.7372 / 0.7559) says the pool
// already holds enough positives — so the gap is a deployable selection signal and the next challenger must change
// what the reading pass is given. The reading agent (`packages/intelligence/src/review/agent/review-agent.ts`) reads
// the diff of each changed file through its tools; **its prompt carries neither the pull request's title nor a
// description** — the title is a field every real review surface has (the GitHub App receives it) and the committed
// golden corpus keeps it (`pr_title`), so showing it is a prompt-content device, not a corpus change.
//
// **What this file prices, without a model call.** A golden the draw misses is **title-anchored** when its sentence
// shares at least one word with the pull request's title (a lower-cased alphanumeric token of four or more characters
// that is not an English stopword), and **title-only** when none of those shared words is an identifier the pull
// request's own added lines write (`benchmarks/martian/changed-lines.json`, §169) — the words the diff already shows.
// A title-only golden is evidence the prompt has never carried. For each draw the floor asks a number of credits at
// that draw's own comment count (`conversionsNeeded`: the same comments becoming credited, no comment added); when the
// title-only goldens meet that number on **every** committed budget-7 draw, the class can clear both floors and one
// fresh paid folded draw with the title shown is worth buying -> `title-open`. Otherwise -> `title-closed`.
//
//     node scripts/martian-agent-title.mjs --out benchmarks/martian-agent-title.json
//     node scripts/martian-agent-title.mjs --check benchmarks/martian-agent-title.json
//     node scripts/martian-agent-title.mjs --assert benchmarks/martian-agent-title.json

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { conversionsNeeded } from './lib/symbol-anatomy.mjs';
import { CAP_BUDGET, DRAWS, FLOORS } from './martian-agent-order.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';
import { readingAt } from './martian-agent-floor.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const TITLE_VERSION = 'martian-agent-title-v1';

/** The three committed budget-7 folded draws, in the order §416–§419 read them. */
export const TITLE_DRAWS = Object.freeze(DRAWS.filter((draw) => draw.budget === CAP_BUDGET));

export const CHANGED_PATH = 'benchmarks/martian/changed-lines.json';

/** English function words that carry no evidence about the change; a title word is any other token of four or more. */
export const TITLE_STOPWORDS = Object.freeze([
  'about',
  'after',
  'again',
  'against',
  'all',
  'also',
  'and',
  'any',
  'are',
  'been',
  'before',
  'being',
  'both',
  'but',
  'can',
  'could',
  'did',
  'does',
  'done',
  'each',
  'few',
  'for',
  'from',
  'further',
  'had',
  'has',
  'have',
  'here',
  'how',
  'into',
  'its',
  'just',
  'many',
  'more',
  'most',
  'much',
  'not',
  'now',
  'off',
  'once',
  'only',
  'other',
  'our',
  'out',
  'over',
  'own',
  'same',
  'she',
  'should',
  'some',
  'such',
  'than',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'through',
  'too',
  'under',
  'until',
  'very',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
]);

/** The two decisions the record can publish. */
export const TITLE_DECISIONS = Object.freeze({
  closed: 'title-closed',
  open: 'title-open',
});

/** The baseline anchors the record is pinned at (identical to §416–§419). */
export const BASELINE_PINS = Object.freeze({
  'R-336': { comments: 160, truePositives: 63, f1: 0.3784, coreTruePositives: 62, coreF1: 0.3899 },
  'R-337': { comments: 165, truePositives: 62, f1: 0.3669, coreTruePositives: 59, coreF1: 0.3653 },
  'R-348': { comments: 174, truePositives: 62, f1: 0.3573, coreTruePositives: 59, coreF1: 0.3554 },
});

const rate = (value) => Math.round(value * 10_000) / 10_000;

/**
 * **The words a title carries evidence with**: lower-cased alphanumeric tokens of four or more characters that are not
 * English stopwords, unique and sorted so the reading does not depend on word order.
 */
export function titleWordsOf(title) {
  const stop = new Set(TITLE_STOPWORDS);
  const words = String(title ?? '')
    .toLowerCase()
    .match(/[a-z][a-z0-9]{3,}/gu);
  return [...new Set(words ?? [])].filter((word) => !stop.has(word)).sort();
}

/** Whether a golden sentence names a word as a whole token. */
export function namesWord(text, word) {
  if (word.length === 0) return false;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'iu').test(String(text ?? ''));
}

/** The title and the golden sentences of every pull request in the committed golden corpus. */
export function goldenTextOf(directory) {
  const pages = {};
  for (const file of readdirSync(directory)) {
    if (!file.endsWith('.json')) continue;
    for (const row of JSON.parse(readFileSync(join(directory, file), 'utf8'))) {
      if (typeof row?.url !== 'string') continue;
      pages[row.url] = {
        title: String(row.pr_title ?? ''),
        notes: (row.comments ?? []).map((comment) => String(comment?.comment ?? '')),
      };
    }
  }
  return pages;
}

/** The identifiers each pull request's added lines write, lower-cased for word comparison. */
export function changedNamesOf(changed) {
  const out = {};
  for (const [url, pull] of Object.entries(changed?.pulls ?? {})) {
    out[url] = new Set((pull?.names ?? []).map((name) => String(name).toLowerCase()));
  }
  return out;
}

/** The emitted rows of one pull request, in arrival order. */
const emittedRowsOf = (pr) =>
  (pr?.tools?.['agentix-e']?.rows ?? []).filter((row) => row?.emitted !== false);

/** One draw read against the title evidence: what it emits, what it misses, and how the misses anchor. */
function readDraw({ draw, matrix, categories, golden, names }) {
  const urls = Object.keys(matrix?.prs ?? {});
  if (urls.length === 0) throw new Error(`the draw ${draw.key} holds no pull requests`);
  const reading = readingAt({ matrix, categories, budget: null });
  let missed = 0;
  let titleAnchored = 0;
  let titleOnly = 0;
  let coreTitleOnly = 0;
  for (const url of urls) {
    const page = golden[url];
    if (page === undefined)
      throw new Error(`the draw names ${url}, which the golden corpus does not hold`);
    const cats = categories[url];
    if (!Array.isArray(cats))
      throw new Error(`the draw names ${url}, which the golden corpus does not hold`);
    const core = profileIndex(cats, 'core');
    const rows = emittedRowsOf(matrix.prs[url]);
    const owners = matchingOf(
      rows.map((row) => ({ matches: [...new Set(row?.matches ?? [])] })),
    ).owners;
    const words = titleWordsOf(page.title);
    const written = names[url] ?? new Set();
    page.notes.forEach((note, goldenAt) => {
      if (owners.has(goldenAt)) return;
      missed += 1;
      const shared = words.filter((word) => namesWord(note, word));
      if (shared.length === 0) return;
      titleAnchored += 1;
      if (!shared.some((word) => written.has(word))) {
        titleOnly += 1;
        if (core.has(goldenAt)) coreTitleOnly += 1;
      }
    });
  }
  const needAll = conversionsNeeded({
    truePositives: reading.truePositives,
    emitted: reading.comments,
    goldens: reading.goldens,
    target: FLOORS.all,
  });
  const needCore = conversionsNeeded({
    truePositives: reading.coreTruePositives,
    emitted: reading.comments,
    goldens: reading.coreGoldens,
    target: FLOORS.core,
  });
  const credits = Math.max(needAll.replacement, needCore.replacement);
  return {
    key: draw.key,
    comments: reading.comments,
    truePositives: reading.truePositives,
    f1: reading.f1,
    coreTruePositives: reading.coreTruePositives,
    coreF1: reading.coreF1,
    missed,
    titleAnchored,
    titleOnly,
    coreTitleOnly,
    needed: { all: needAll.replacement, core: needCore.replacement, credits },
    // **The ceiling**: every title-only golden credited at the draw's own comment count, no comment added.
    ceilings: {
      all: rate((2 * (reading.truePositives + titleOnly)) / (reading.comments + reading.goldens)),
      core: rate(
        (2 * (reading.coreTruePositives + coreTitleOnly)) /
          (reading.comments + reading.coreGoldens),
      ),
    },
    opens: titleOnly >= credits,
  };
}

/**
 * **The title evidence priced over the three committed budget-7 folded draws**: the baseline is the emitted mean
 * (0.3675 / 0.3702), and the rule opens one fresh paid folded draw with the title shown only when the title-only
 * missed goldens cover the credits the floors ask on every draw.
 */
export function titleCurve({ matrices, categories, golden, changed }) {
  for (const draw of TITLE_DRAWS) {
    if (matrices[draw.key] === undefined)
      throw new Error(`no matrix was supplied for draw ${draw.key}`);
  }
  const names = changedNamesOf(changed);
  const reads = TITLE_DRAWS.map((draw) => {
    const matrix = matrices[draw.key];
    const urls = Object.keys(matrix?.prs ?? {});
    const rows = urls.reduce((sum, url) => sum + emittedRowsOf(matrix.prs[url]).length, 0);
    if (rows === 0) throw new Error(`the draw ${draw.key} emitted no rows`);
    return {
      source: { key: draw.key, run: draw.run, matrix: draw.matrix, rows },
      read: readDraw({ draw, matrix, categories, golden, names }),
    };
  });
  const baselineReads = reads.map(({ read }) => ({
    key: read.key,
    comments: read.comments,
    truePositives: read.truePositives,
    f1: read.f1,
    coreTruePositives: read.coreTruePositives,
    coreF1: read.coreF1,
  }));
  const mean = (pick) =>
    rate(baselineReads.reduce((sum, read) => sum + pick(read), 0) / baselineReads.length);
  const spread = (pick) =>
    rate(Math.max(...baselineReads.map(pick)) - Math.min(...baselineReads.map(pick)));
  const baseline = {
    reads: baselineReads,
    meanAll: mean((read) => read.f1),
    meanCore: mean((read) => read.coreF1),
    spreadAll: spread((read) => read.f1),
    spreadCore: spread((read) => read.coreF1),
  };
  const draws = reads.map(({ read }) => read);
  const open = draws.every((draw) => draw.opens);
  return {
    version: TITLE_VERSION,
    source: {
      corpus: 'benchmarks/martian/golden_comments',
      changed: CHANGED_PATH,
      pullRequests: Object.keys(matrices[TITLE_DRAWS[0].key]?.prs ?? {}).length,
      goldens: 173,
      coreGoldens: 158,
      draws: reads.map(({ source }) => source),
    },
    floors: { ...FLOORS },
    budget: CAP_BUDGET,
    rule:
      'A golden a draw misses is title-anchored when its sentence shares a title word (a lower-cased alphanumeric ' +
      'token of four or more characters that is not an English stopword) and title-only when none of the shared ' +
      "words is an identifier the pull request's added lines write. A title device opens one fresh paid folded draw " +
      'at budget 7 with the title shown in the reading prompt only when on every committed budget-7 draw the ' +
      "title-only missed goldens are at least the credits both floors ask at that draw's own comment count " +
      '(conversionsNeeded replacement). Otherwise the device closes; no pair is bought for a closed device.',
    baseline,
    draws,
    verdict: open
      ? `title-open: title-only missed goldens cover the credits both floors ask on all ${String(draws.length)} ` +
        `committed budget-7 draws (${draws.map((d) => `${d.key} ${String(d.titleOnly)}/${String(d.needed.credits)}`).join(', ')}); ` +
        'one fresh paid folded draw at budget 7 with the title shown in the reading prompt is the next challenger'
      : `title-closed: title-only missed goldens do not cover the credits both floors ask on every committed ` +
        `budget-7 draw (${draws.map((d) => `${d.key} ${String(d.titleOnly)}/${String(d.needed.credits)}`).join(', ')})`,
  };
}

const badCount = (value) => !Number.isInteger(value) || value < 0;

/** **The record's own arithmetic, checked.** A record that disagrees with itself is refused rather than printed. */
export function assertTitle(record) {
  if (record?.version !== TITLE_VERSION)
    throw new Error(`unknown title version ${JSON.stringify(record?.version)}`);
  if (!Array.isArray(record.source?.draws) || record.source.draws.length !== TITLE_DRAWS.length)
    throw new Error('the record does not hold the three committed budget-7 draws');
  for (const [at, draw] of record.source.draws.entries()) {
    const known = TITLE_DRAWS[at];
    if (draw.key !== known.key || draw.run !== known.run || draw.matrix !== known.matrix)
      throw new Error(`draw ${String(draw.key)} is not the committed draw ${known.key}`);
    if (badCount(draw.rows) || draw.rows === 0)
      throw new Error(`draw ${String(draw.key)} does not name its row count`);
  }
  if (record.source.goldens !== 173 || record.source.coreGoldens !== 158)
    throw new Error('the record does not name the 173 / 158 golden denominators');
  if (!Number.isInteger(record.source.pullRequests) || record.source.pullRequests !== 50)
    throw new Error('the record does not name its 50 pull requests');
  if (!Array.isArray(record.baseline?.reads) || record.baseline.reads.length !== TITLE_DRAWS.length)
    throw new Error('the baseline does not read every draw');
  for (const [at, read] of record.baseline.reads.entries()) {
    const pin = BASELINE_PINS[TITLE_DRAWS[at].key];
    if (read.key !== TITLE_DRAWS[at].key)
      throw new Error('the baseline reads its draws in a different order');
    if (
      read.comments !== pin.comments ||
      read.truePositives !== pin.truePositives ||
      read.f1 !== pin.f1 ||
      read.coreTruePositives !== pin.coreTruePositives ||
      read.coreF1 !== pin.coreF1
    )
      throw new Error(`baseline draw ${String(read.key)} is not its pinned reading`);
    if (read.f1 !== rate((2 * read.truePositives) / (read.comments + 173)))
      throw new Error(`baseline draw ${String(read.key)} F1 is not its own two counts`);
    if (read.coreF1 !== rate((2 * read.coreTruePositives) / (read.comments + 158)))
      throw new Error(`baseline draw ${String(read.key)} Core F1 is not its own two counts`);
  }
  const meanAll = rate(
    record.baseline.reads.reduce((sum, read) => sum + read.f1, 0) / record.baseline.reads.length,
  );
  const meanCore = rate(
    record.baseline.reads.reduce((sum, read) => sum + read.coreF1, 0) /
      record.baseline.reads.length,
  );
  const spreadAll = rate(
    Math.max(...record.baseline.reads.map((read) => read.f1)) -
      Math.min(...record.baseline.reads.map((read) => read.f1)),
  );
  const spreadCore = rate(
    Math.max(...record.baseline.reads.map((read) => read.coreF1)) -
      Math.min(...record.baseline.reads.map((read) => read.coreF1)),
  );
  if (
    record.baseline.meanAll !== meanAll ||
    record.baseline.meanCore !== meanCore ||
    record.baseline.spreadAll !== spreadAll ||
    record.baseline.spreadCore !== spreadCore
  )
    throw new Error("the baseline block is not the three emitted draws' mean and spread");
  if (!Array.isArray(record.draws) || record.draws.length !== TITLE_DRAWS.length)
    throw new Error('the record does not read every draw');
  for (const [at, draw] of record.draws.entries()) {
    const pin = BASELINE_PINS[TITLE_DRAWS[at].key];
    if (draw.key !== TITLE_DRAWS[at].key)
      throw new Error('the draws are not in the committed order');
    for (const field of [
      'comments',
      'truePositives',
      'coreTruePositives',
      'missed',
      'titleAnchored',
      'titleOnly',
      'coreTitleOnly',
    ])
      if (badCount(draw[field]))
        throw new Error(`draw ${String(draw.key)} has a non-integer ${field}`);
    if (draw.comments !== pin.comments || draw.truePositives !== pin.truePositives)
      throw new Error(`draw ${String(draw.key)} is not its pinned emitted reading`);
    if (draw.f1 !== rate((2 * draw.truePositives) / (draw.comments + 173)))
      throw new Error(`draw ${String(draw.key)} F1 is not its own two counts`);
    if (draw.coreF1 !== rate((2 * draw.coreTruePositives) / (draw.comments + 158)))
      throw new Error(`draw ${String(draw.key)} Core F1 is not its own two counts`);
    if (draw.missed > 173 - draw.truePositives)
      throw new Error(`draw ${String(draw.key)} misses more goldens than its positives leave`);
    if (draw.titleAnchored > draw.missed)
      throw new Error(`draw ${String(draw.key)} anchors more than it misses`);
    if (draw.titleOnly > draw.titleAnchored)
      throw new Error(
        `draw ${String(draw.key)} counts more title-only than title-anchored goldens`,
      );
    if (draw.coreTitleOnly > draw.titleOnly)
      throw new Error(
        `draw ${String(draw.key)} counts more Core title-only than title-only goldens`,
      );
    if (
      draw.ceilings?.all !==
      rate((2 * (draw.truePositives + draw.titleOnly)) / (draw.comments + 173))
    )
      throw new Error(`draw ${String(draw.key)} all ceiling is not its own counts`);
    if (
      draw.ceilings?.core !==
      rate((2 * (draw.coreTruePositives + draw.coreTitleOnly)) / (draw.comments + 158))
    )
      throw new Error(`draw ${String(draw.key)} Core ceiling is not its own counts`);
    const expected = conversionsNeeded({
      truePositives: draw.truePositives,
      emitted: draw.comments,
      goldens: 173,
      target: record.floors.all,
    }).replacement;
    const expectedCore = conversionsNeeded({
      truePositives: draw.coreTruePositives,
      emitted: draw.comments,
      goldens: 158,
      target: record.floors.core,
    }).replacement;
    const credits = Math.max(expected, expectedCore);
    if (
      draw.needed?.all !== expected ||
      draw.needed?.core !== expectedCore ||
      draw.needed?.credits !== credits
    )
      throw new Error(`draw ${String(draw.key)} needed credits are not its floors' own arithmetic`);
    if (draw.opens !== draw.titleOnly >= credits)
      throw new Error(
        `draw ${String(draw.key)} open claim is not its title-only count against its credits`,
      );
  }
  const open = record.draws.every((draw) => draw.opens);
  if (open !== record.verdict.startsWith(TITLE_DECISIONS.open))
    throw new Error('the verdict claims an opening its own draws deny');
  return (
    `title green: ${String(record.draws.length)} draws, baseline ${record.baseline.meanAll.toFixed(4)} / ` +
    `${record.baseline.meanCore.toFixed(4)} (spread ${record.baseline.spreadAll.toFixed(4)} / ` +
    `${record.baseline.spreadCore.toFixed(4)}), title-only ${record.draws
      .map((draw) => `${draw.key} ${String(draw.titleOnly)}/${String(draw.needed.credits)}`)
      .join(', ')}, opens=${String(open)}`
  );
}

/** The record's canonical bytes: the JSON the CLI writes is already the repository's style. */
export function renderTitle(reading) {
  return `${JSON.stringify(reading, null, 2)}\n`;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

const ROOTED = (path) => (path.startsWith('/') ? path : join(ROOT, path));

function argumentsOf(argv) {
  const options = { corpus: 'benchmarks/martian/golden_comments', out: '', check: '', assert: '' };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--corpus') options.corpus = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else continue;
    at += 1;
  }
  return options;
}

function readInputs(corpus) {
  const matrices = {};
  for (const draw of TITLE_DRAWS)
    matrices[draw.key] = JSON.parse(readFileSync(ROOTED(draw.matrix), 'utf8'));
  return {
    matrices,
    categories: goldenCategoriesOf(ROOTED(corpus)),
    golden: goldenTextOf(ROOTED(corpus)),
    changed: JSON.parse(readFileSync(ROOTED(CHANGED_PATH), 'utf8')),
  };
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-agent-title.mjs [--corpus <dir>] [--out <file.json>] ' +
        '[--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }
  const reading = titleCurve(readInputs(options.corpus));
  const rendered = renderTitle(reading);
  if (options.out !== '') {
    writeFileSync(ROOTED(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-TITLE ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(ROOTED(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed matrices, golden corpus and changed lines of this title reading differ\n`,
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertTitle(JSON.parse(readFileSync(ROOTED(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-TITLE ${reading.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
